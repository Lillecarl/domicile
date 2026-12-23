// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/brokered_frame_sink.h"

#include <memory>
#include <optional>
#include <ostream>
#include <utility>

#include "base/check_op.h"
#include "base/functional/bind.h"
#include "base/logging.h"
#include "base/time/time.h"
#include "components/domicile/common/window_frame.h"
#include "components/viz/common/quads/compositor_frame.h"
#include "components/viz/common/quads/compositor_render_pass.h"
#include "components/viz/common/quads/texture_draw_quad.h"
#include "components/viz/common/surfaces/surface_info.h"
#include "components/viz/host/host_frame_sink_manager.h"
#include "gpu/command_buffer/client/client_shared_image.h"
#include "gpu/command_buffer/client/shared_image_interface.h"
#include "gpu/command_buffer/common/shared_image_usage.h"
#include "gpu/command_buffer/common/sync_token.h"
#include "third_party/skia/include/core/SkAlphaType.h"
#include "third_party/skia/include/gpu/ganesh/GrTypes.h"
#include "ui/gfx/color_space.h"
#include "ui/gfx/geometry/transform.h"

namespace domicile {
namespace {

// Window buffers are only sampled by the display compositor.
//
// Not SCANOUT: a SharedImage may claim it only if the buffer was allocated for
// scanout, and gbm on a render node without KMS refuses that (seen on crux's
// NVIDIA backend). A SharedImage that claims it anyway is never drawn.
constexpr gpu::SharedImageUsageSet kWindowUsage =
    gpu::SHARED_IMAGE_USAGE_DISPLAY_READ;

// A viz format and the alpha its pixels carry.
struct ImportFormat {
  viz::SharedImageFormat format;
  SkAlphaType alpha;
};

// Maps a DRM fourcc to the matching viz format.
//
// A mismatch does not fail; it draws the window with permuted channels. DRM
// names channels from the most significant bit and viz in memory order, so
// ARGB8888 is BGRA_8888. Viz has no 10-bit or half-float format without
// alpha, and its twin with alpha, even marked opaque, draws the padding bits
// as alpha: a window of zeroed padding comes out transparent. Those formats
// are refused; the compositor copies a wl_shm frame in one into its twin.
std::optional<ImportFormat> FormatFromFourcc(uint32_t fourcc) {
  switch (fourcc) {
    case 0x34325241:  // DRM_FORMAT_ARGB8888
      return ImportFormat{viz::SinglePlaneFormat::kBGRA_8888,
                          kPremul_SkAlphaType};
    case 0x34325258:  // DRM_FORMAT_XRGB8888
      return ImportFormat{viz::SinglePlaneFormat::kBGRX_8888,
                          kOpaque_SkAlphaType};
    case 0x34324241:  // DRM_FORMAT_ABGR8888
      return ImportFormat{viz::SinglePlaneFormat::kRGBA_8888,
                          kPremul_SkAlphaType};
    case 0x34324258:  // DRM_FORMAT_XBGR8888
      return ImportFormat{viz::SinglePlaneFormat::kRGBX_8888,
                          kOpaque_SkAlphaType};
    case 0x30335241:  // DRM_FORMAT_ARGB2101010
      return ImportFormat{viz::SinglePlaneFormat::kBGRA_1010102,
                          kPremul_SkAlphaType};
    case 0x30334241:  // DRM_FORMAT_ABGR2101010
      return ImportFormat{viz::SinglePlaneFormat::kRGBA_1010102,
                          kPremul_SkAlphaType};
    case 0x48344241:  // DRM_FORMAT_ABGR16161616F
      return ImportFormat{viz::SinglePlaneFormat::kRGBA_F16,
                          kPremul_SkAlphaType};
    default:
      return std::nullopt;
  }
}

// How many file descriptors `handle` holds.
size_t FdsOf(const gfx::GpuMemoryBufferHandle& handle) {
  return handle.type == gfx::NATIVE_PIXMAP
             ? handle.native_pixmap_handle().planes.size()
             : 1;
}

}  // namespace

bool KeptFds::Take(size_t fds) {
  if (fds > kMost - kept_) {
    return false;
  }
  kept_ += fds;
  return true;
}

void KeptFds::GiveBack(size_t fds) {
  CHECK_LE(fds, kept_);
  kept_ -= fds;
}

BrokeredFrameSink::ImportedBuffer::ImportedBuffer() = default;
BrokeredFrameSink::ImportedBuffer::ImportedBuffer(ImportedBuffer&&) = default;
BrokeredFrameSink::ImportedBuffer&
BrokeredFrameSink::ImportedBuffer::operator=(ImportedBuffer&&) = default;
BrokeredFrameSink::ImportedBuffer::~ImportedBuffer() = default;

BrokeredFrameSink::BrokeredFrameSink(
    viz::HostFrameSinkManager* host_frame_sink_manager,
    const viz::FrameSinkId& frame_sink_id,
    mojo::PendingRemote<mojom::SurfaceObserver> observer,
    mojo::ReceiverId owner,
    const std::string& app_id,
    SharedImageInterfaceGetter get_shared_image_interface,
    SharedImageInterfaceGetter get_software_shared_image_interface,
    KeptFds& kept_fds)
    : host_frame_sink_manager_(host_frame_sink_manager),
      frame_sink_id_(frame_sink_id),
      app_id_(app_id),
      observer_(std::move(observer)),
      owner_(owner),
      get_shared_image_interface_(std::move(get_shared_image_interface)),
      get_software_shared_image_interface_(
          std::move(get_software_shared_image_interface)),
      kept_fds_(kept_fds) {
  host_frame_sink_manager_->RegisterFrameSinkId(
      frame_sink_id_, this, viz::ReportFirstSurfaceActivation::kNo);
  // Names the app in viz traces.
  host_frame_sink_manager_->SetFrameSinkDebugLabel(
      frame_sink_id_, app_id_.empty() ? "BrokeredFrameSink" : app_id_);
}

BrokeredFrameSink::~BrokeredFrameSink() {
  kept_fds_->GiveBack(fds_);
  if (parent_frame_sink_id_.is_valid()) {
    host_frame_sink_manager_->UnregisterFrameSinkHierarchy(
        parent_frame_sink_id_, frame_sink_id_);
  }
  host_frame_sink_manager_->InvalidateFrameSinkId(frame_sink_id_, this, {});
}

void BrokeredFrameSink::CreateCompositorFrameSink(
    mojo::PendingRemote<viz::mojom::CompositorFrameSinkClient> client,
    mojo::PendingReceiver<viz::mojom::CompositorFrameSink> receiver) {
  // The producer submits its own frames; the browser is not in the path.
  if (client && receiver) {
    host_frame_sink_manager_->CreateCompositorFrameSink(
        frame_sink_id_, std::move(receiver), std::move(client));
    return;
  }

  // Otherwise the browser builds the frames, so it is the client.
  host_frame_sink_manager_->CreateCompositorFrameSink(
      frame_sink_id_, sink_.BindNewPipeAndPassReceiver(),
      client_receiver_.BindNewPipeAndPassRemote());
}

void BrokeredFrameSink::Embed(const viz::FrameSinkId& parent_frame_sink_id,
                              const viz::LocalSurfaceId& local_surface_id,
                              const gfx::Size& size,
                              double scale,
                              double zoom) {
  // Drop a late, older id. Several <app> elements for one window share an
  // allocator but use separate pipes, so ids can arrive out of order. Viz
  // closes a sink that submits to an older id, freezing the window.
  if (local_surface_id_.is_valid() &&
      local_surface_id_.IsNewerThan(local_surface_id)) {
    return;
  }

  // A navigation or reload re-embeds under a new parent, so drop the old edge.
  if (parent_frame_sink_id_.is_valid()) {
    host_frame_sink_manager_->UnregisterFrameSinkHierarchy(
        parent_frame_sink_id_, frame_sink_id_);
  }
  // Refused for a parent that already went, or one embedded under this sink:
  // unregistering an edge that was never made is fatal.
  parent_frame_sink_id_ =
      host_frame_sink_manager_->RegisterFrameSinkHierarchy(
          parent_frame_sink_id, frame_sink_id_)
          ? parent_frame_sink_id
          : viz::FrameSinkId();

  local_surface_id_ = local_surface_id;
  size_ = size;
  scale_ = scale > 0 ? static_cast<float>(scale) : 1.f;

  if (observer_) {
    observer_->OnSurfaceEmbedded(local_surface_id, size, scale, zoom);
  }
}

void BrokeredFrameSink::SetShown(bool shown) {
  if (shown == shown_) {
    return;
  }
  shown_ = shown;
  VLOG(1) << "domicile: app " << app_id_ << " ("
          << frame_sink_id_.ToString() << ") is "
          << (shown ? "shown again" : "shown by no element");
  if (observer_) {
    observer_->OnSurfaceShown(shown);
  }
}

uint64_t BrokeredFrameSink::ImportBuffer(
    gfx::GpuMemoryBufferHandle handle,
    const gfx::Size& size,
    uint32_t fourcc,
    const gfx::ColorSpace& color_space,
    std::optional<gpu::ExportedSharedImage>* exported) {
  ImportedBuffer buffer;
  buffer.on_gpu = handle.type != gfx::SHARED_MEMORY_BUFFER;
  buffer.handle = std::move(handle);
  buffer.size = size;
  buffer.fourcc = fourcc;
  buffer.color_space = color_space;
  buffer.resource.id = next_resource_id_;
  if (!MakeImage(next_buffer_id_, buffer)) {
    return 0;
  }
  next_resource_id_ = viz::ResourceId(next_resource_id_.GetUnsafeValue() + 1);

  // Exported unconditionally; it costs only a mailbox and a sync token. See
  // ENGINE-FORK.md#buffer-import.
  *exported = buffer.shared_image->Export();

  const uint64_t buffer_id = next_buffer_id_++;
  resource_to_buffer_[buffer.resource.id] = buffer_id;
  KeepHandle(buffer_id, buffer);
  buffers_[buffer_id] = std::move(buffer);
  return buffer_id;
}

std::optional<gpu::ExportedSharedImage> BrokeredFrameSink::ReimportBuffer(
    uint64_t buffer_id) {
  auto iter = buffers_.find(buffer_id);
  if (iter == buffers_.end() || iter->second.handle.is_null() ||
      !MakeImage(buffer_id, iter->second)) {
    return std::nullopt;
  }
  return iter->second.shared_image->Export();
}

void BrokeredFrameSink::KeepHandle(uint64_t buffer_id, ImportedBuffer& buffer) {
  const size_t fds = FdsOf(buffer.handle);
  if (fds > KeptFds::kMostOfASink - fds_ || !kept_fds_->Take(fds)) {
    VLOG(1) << "domicile: app " << app_id_ << " has too many buffers to keep "
            << "buffer " << buffer_id << "'s handle. The window shows it, but "
            << "not after the GPU process restarts.";
    buffer.handle = gfx::GpuMemoryBufferHandle();
    return;
  }
  buffer.fds = fds;
  fds_ += fds;
}

bool BrokeredFrameSink::MakeImage(uint64_t buffer_id, ImportedBuffer& buffer) {
  const std::optional<ImportFormat> format = FormatFromFourcc(buffer.fourcc);
  if (!format) {
    LOG(ERROR) << "domicile: no SharedImageFormat for DRM fourcc 0x" << std::hex
               << buffer.fourcc
               << ". The window would be drawn with its channels permuted, so "
                  "it is refused instead.";
    return false;
  }

  scoped_refptr<gpu::ClientSharedImage> shared_image;
  gpu::SharedImageInterface* sii = nullptr;
  if (!buffer.on_gpu) {
    sii = get_software_shared_image_interface_.Run();
    if (!sii) {
      LOG(ERROR) << "domicile: a window in shared memory, but the browser "
                    "composites on the GPU, where viz draws no software "
                    "image. The producer imports a dmabuf here.";
      return false;
    }
    // Viz reads the producer's memory itself: no copy on either side.
    shared_image = sii->DomicileCreateSharedImageForSoftwareCompositor(
        {format->format, buffer.size, buffer.color_space,
         kTopLeft_GrSurfaceOrigin, format->alpha,
         gpu::SHARED_IMAGE_USAGE_CPU_WRITE_ONLY, "DomicileWindow"},
        buffer.handle.Clone().region(), buffer.handle.stride);
    if (!shared_image) {
      return false;
    }
  } else {
    sii = get_shared_image_interface_.Run();
    if (!sii) {
      LOG(ERROR) << "domicile: no GPU to import a buffer into. The ozone "
                    "platform must be one that implements "
                    "CreateNativePixmapFromHandle — headless does not.";
      return false;
    }
    // The part of exo::Buffer this needs. Its caching, fences, protected
    // content and YUV handling are viz's job or not yet supported.
    shared_image = sii->CreateSharedImage(
        {format->format, buffer.size, buffer.color_space,
         kTopLeft_GrSurfaceOrigin, format->alpha, kWindowUsage,
         "DomicileWindow"},
        buffer.handle.Clone());
    if (!shared_image) {
      LOG(ERROR) << "domicile: the GPU refused the dmabuf";
      return false;
    }
  }

  const viz::ResourceId resource_id = buffer.resource.id;
  buffer.resource = viz::TransferableResource::Make(
      shared_image, viz::TransferableResource::ResourceSource::kUI,
      sii->GenVerifiedSyncToken());
  buffer.resource.id = resource_id;
  buffer.shared_image = std::move(shared_image);
  // Names the image the GPU process logs making ("made image") and viz may
  // log missing ("viz found no image"), so a blank window can be traced.
  VLOG(1) << "domicile: buffer " << buffer_id << " of app " << app_id_
          << " is image " << buffer.shared_image->mailbox().ToDebugString()
          << (buffer.on_gpu ? " on the GPU" : " in memory") << ", made by "
          << buffer.shared_image->creation_sync_token().ToDebugString();
  return true;
}

void BrokeredFrameSink::WhenMade(uint64_t buffer_id,
                                 base::OnceClosure made) const {
  auto iter = buffers_.find(buffer_id);
  if (iter == buffers_.end()) {
    return;
  }
  if (!iter->second.on_gpu) {
    std::move(made).Run();
    return;
  }
  gpu::SharedImageInterface* sii = get_shared_image_interface_.Run();
  if (!sii) {
    return;
  }
  const gpu::ClientSharedImage& image = *iter->second.shared_image;
  sii->DomicileSharedImageExists(
      image.creation_sync_token(), image.mailbox(),
      base::BindOnce(
          [](base::OnceClosure made, bool exists) {
            if (exists) {
              std::move(made).Run();
            }
          },
          std::move(made)));
}

bool BrokeredFrameSink::SubmitBuffer(uint64_t buffer_id,
                                     const gfx::Rect& damage) {
  auto iter = buffers_.find(buffer_id);
  if (iter == buffers_.end() || !sink_ || !local_surface_id_.is_valid()) {
    LOG(ERROR) << "domicile: nothing to submit — buffer "
               << (iter == buffers_.end() ? "unknown" : "known") << ", sink "
               << (sink_ ? "bound" : "unbound") << ", surface "
               << (local_surface_id_.is_valid() ? "embedded" : "not embedded");
    return false;
  }
  const ImportedBuffer& buffer = iter->second;
  const gfx::Rect rect(size_);

  auto pass = viz::CompositorRenderPass::Create();
  pass->SetNew(viz::CompositorRenderPassId{1}, rect,
               damage.IsEmpty() ? rect : damage, gfx::Transform());

  viz::SharedQuadState* quad_state = pass->CreateAndAppendSharedQuadState();
  quad_state->SetAll(gfx::Transform(),
                     /*layer_rect=*/rect,
                     /*visible_layer_rect=*/rect,
                     /*filter_info=*/gfx::MaskFilterInfo(),
                     /*clip=*/std::nullopt,
                     /*contents_opaque=*/true,
                     /*opacity_f=*/1.f,
                     /*blend=*/SkBlendMode::kSrcOver,
                     /*sorting_context=*/0,
                     /*layer_id=*/0u,
                     /*fast_rounded_corner=*/false);

  // The client's buffer as a texture, which viz can promote to an overlay
  // instead of copying.
  viz::TextureDrawQuad* quad =
      pass->CreateAndAppendDrawQuad<viz::TextureDrawQuad>();
  quad->SetNew(quad_state, rect, rect,
               /*needs_blending=*/false, buffer.resource.id,
               /*top_left=*/gfx::PointF(0.f, 0.f),
               /*bottom_right=*/gfx::PointF(1.f, 1.f),
               /*background_color=*/SkColors::kTransparent,
               /*nearest_neighbor=*/false,
               /*secure_output_only=*/false, gfx::ProtectedVideoType::kClear,
               /*is_tex_coords_normalized=*/true);

  viz::CompositorFrame frame;
  // `size_` is in device pixels at the page's scale.
  frame.metadata = WindowFrameMetadata(scale_, ++next_frame_token_);
  frame.resource_list.push_back(buffer.resource);
  frame.render_pass_list.push_back(std::move(pass));

  sink_->SubmitCompositorFrame(local_surface_id_, std::move(frame),
                               /*hit_test_region_list=*/std::nullopt);
  return true;
}

void BrokeredFrameSink::DestroyBuffer(
    uint64_t buffer_id,
    const std::vector<gpu::SyncToken>& read_done) {
  auto iter = buffers_.find(buffer_id);
  if (iter == buffers_.end()) {
    return;
  }
  // The GPU destroys the image once viz's reads of it land, as
  // exo::Buffer::Texture does for a released buffer.
  iter->second.shared_image->UpdateDestructionSyncToken(
      AfterEvery(read_done));
  resource_to_buffer_.erase(iter->second.resource.id);
  fds_ -= iter->second.fds;
  kept_fds_->GiveBack(iter->second.fds);
  buffers_.erase(iter);
}

gpu::SyncToken BrokeredFrameSink::AfterEvery(
    const std::vector<gpu::SyncToken>& tokens) {
  switch (tokens.size()) {
    case 0:
      return gpu::SyncToken();
    case 1:
      return tokens[0];
    default:
      break;
  }
  gpu::SharedImageInterface* sii = get_shared_image_interface_.Run();
  if (!sii) {
    // The browser fell back to software, and the image and its reads went with
    // the GPU.
    return gpu::SyncToken();
  }
  for (const gpu::SyncToken& token : tokens) {
    sii->WaitSyncToken(token);
  }
  // Unverified: it is waited on through this interface alone, by the image's
  // destruction.
  return sii->GenUnverifiedSyncToken();
}

void BrokeredFrameSink::ReleaseReturnedResources(
    const std::vector<viz::ReturnedResource>& resources) {
  if (!observer_) {
    return;
  }
  for (const viz::ReturnedResource& resource : resources) {
    auto iter = resource_to_buffer_.find(resource.id);
    if (iter == resource_to_buffer_.end()) {
      continue;
    }
    // wl_buffer.release: the producer may now reuse the dmabuf.
    observer_->OnBufferReleased(iter->second);
  }
}

void BrokeredFrameSink::DidReceiveCompositorFrameAck(
    std::vector<viz::ReturnedResource> resources) {
  ReleaseReturnedResources(resources);
}

void BrokeredFrameSink::OnBeginFrame(
    const viz::BeginFrameArgs& args,
    const viz::FrameTimingDetailsMap& timing_details,
    std::vector<viz::ReturnedResource> resources) {
  ReleaseReturnedResources(resources);
  // Frames follow the client's commits, so this sink never asks for
  // BeginFrames. Viz still sends one to deliver a frame's presentation timing.
  // Viz then expects damage from this surface (SurfaceDamageExpected), so an
  // unanswered one makes the display wait for this window until the deadline.
  sink_->DidNotProduceFrame(viz::BeginFrameAck(args, /*has_damage=*/false));
}

void BrokeredFrameSink::ReclaimResources(
    std::vector<viz::ReturnedResource> resources) {
  ReleaseReturnedResources(resources);
}

void BrokeredFrameSink::OnBeginFramePausedChanged(bool paused) {}

void BrokeredFrameSink::OnCompositorFrameTransitionDirectiveProcessed(
    uint32_t sequence_id) {}

void BrokeredFrameSink::OnSurfaceEvicted(
    const viz::LocalSurfaceId& local_surface_id) {}

// Unused: the embedder allocates the LocalSurfaceIds, and registration passes
// ReportFirstSurfaceActivation::kNo.
void BrokeredFrameSink::OnFirstSurfaceActivation(
    const viz::SurfaceInfo& surface_info) {}

void BrokeredFrameSink::OnFrameTokenChanged(uint32_t frame_token,
                                            base::TimeTicks activation_time) {}

}  // namespace domicile
