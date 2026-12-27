// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_electron_loader.h"

#include <cstddef>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <tuple>
#include <utility>
#include <variant>
#include <vector>

#include "base/byte_size.h"
#include "base/containers/span.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/memory/self_deleting.h"
#include "base/memory/weak_ptr.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/string_view_util.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/domicile/domicile_electron_page.h"
#include "chrome/browser/domicile/domicile_electron_socket.h"
#include "chrome/browser/domicile/domicile_electron_storage.h"
#include "chrome/browser/domicile/domicile_electron_web_request.h"
#include "components/domicile/browser/electron_app.h"
#include "components/domicile/browser/electron_protocol.h"
#include "components/domicile/browser/waiting_bytes.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/domicile/browser/web_view_partition.h"
#include "content/public/browser/file_url_loader.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/storage_partition_config.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "mojo/public/cpp/system/data_pipe.h"
#include "mojo/public/cpp/system/data_pipe_drainer.h"
#include "mojo/public/cpp/system/data_pipe_producer.h"
#include "mojo/public/cpp/system/string_data_source.h"
#include "net/base/filename_util.h"
#include "net/base/mime_util.h"
#include "net/base/net_errors.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_response_headers.h"
#include "net/http/http_util.h"
#include "net/http/http_version.h"
#include "services/network/public/cpp/data_element.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/resource_request_body.h"
#include "services/network/public/cpp/self_deleting_url_loader_factory.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/cpp/url_loader_factory_builder.h"
#include "services/network/public/mojom/data_pipe_getter.mojom.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "third_party/blink/public/common/web_preferences/web_preferences.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

// The most of a request's body the app is given. The browser holds it whole and
// sends it in base64 on one line, which the app's JavaScript reads as one
// string: V8's hold half a gigabyte.
constexpr size_t kMostRequestBody = 256 * 1024 * 1024;

// The most of a response's body that waits for the page to read it. The app
// sends pieces as fast as its handler makes them, and nothing in the protocol
// asks it to slow down, so a page that stops reading, as a paused video does,
// leaves the rest here.
constexpr size_t kMostUnreadResponse = 1024 * 1024 * 1024;

// A header value as a page's Headers reads it: bytes, each a character.
// Header values need not be UTF-8, and the app reads them as JavaScript
// strings, so each byte becomes the character with its code, as fetch does.
std::string AsCharacters(std::string_view value) {
  if (base::IsStringUTF8(value)) {
    return std::string(value);
  }
  std::u16string characters;
  for (char byte : value) {
    characters.push_back(static_cast<unsigned char>(byte));
  }
  return base::UTF16ToUTF8(characters);
}

ElectronHeaders RequestHeaders(const network::ResourceRequest& request) {
  ElectronHeaders headers;
  for (const net::HttpRequestHeaders::HeaderKeyValuePair& header :
       request.headers.GetHeaderVector()) {
    headers.emplace_back(base::ToLowerASCII(header.key),
                         AsCharacters(header.value));
  }
  if (request.referrer.is_valid()) {
    headers.emplace_back("referer", request.referrer.spec());
  }
  return headers;
}

// A page's request to a scheme its session handles, answered by the app.
// Owns itself: goes when the page stops listening, or once its answer is
// all sent.
class ElectronURLLoader final : public network::mojom::URLLoader,
                                public mojo::DataPipeDrainer::Client {
 public:
  static void Start(
      base::WeakPtr<ElectronSession> session,
      const network::ResourceRequest& request,
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client) {
    // Deletes itself.
    (new ElectronURLLoader(std::move(session), request, std::move(loader),
                           std::move(client)))
        ->ReadBody();
  }

  // Reads the request's body, then asks the app.
  void ReadBody();

  ElectronURLLoader(const ElectronURLLoader&) = delete;
  ElectronURLLoader& operator=(const ElectronURLLoader&) = delete;

  // network::mojom::URLLoader:
  void FollowRedirect(
      network::HttpRequestHeadersUpdateParams headers_update_params,
      const std::optional<GURL>& new_url) override {
    // It never redirects, so a page that asks to follow one is not ours.
    receiver_.ReportBadMessage("an Electron protocol load never redirects");
    delete this;
  }
  void SetPriority(net::RequestPriority priority,
                   int32_t intra_priority_value) override {}

  // The app's answer, while this loader is still wanted.
  void Respond(ElectronResponse response);
  void Fail(const std::string& why);
  void Data(std::string bytes);
  void End(const std::optional<std::string>& error);
  // The app's answer will never come: it went, or dropped the request.
  void Abandoned();

  base::WeakPtr<ElectronURLLoader> GetWeakPtr() {
    return weak_factory_.GetWeakPtr();
  }

 private:
  ElectronURLLoader(
      base::WeakPtr<ElectronSession> session,
      const network::ResourceRequest& request,
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client);
  ~ElectronURLLoader() override;

  void Ask();

  // Adds `bytes` to the request's body. False once that passes
  // kMostRequestBody, which fails the request and deletes this.
  [[nodiscard]] bool Append(std::string_view bytes);

  // mojo::DataPipeDrainer::Client, for a body in a data pipe:
  void OnDataAvailable(base::span<const uint8_t> data) override;
  void OnDataComplete() override;

  // Adds `bytes` to the response's body. False once more than
  // kMostUnreadResponse waits for the page, which fails the load and deletes
  // this.
  [[nodiscard]] bool Queue(std::string bytes);

  // Writes the next waiting piece of the body, or completes once it ended.
  void WriteNext();
  void Wrote(size_t bytes, MojoResult result);
  void Complete(int error);

  const base::WeakPtr<ElectronSession> session_;
  network::ResourceRequest request_;
  mojo::Receiver<network::mojom::URLLoader> receiver_;
  mojo::Remote<network::mojom::URLLoaderClient> client_;

  // The app's number for the request, from Ask until its answer is all here.
  std::optional<int> fetch_;

  // The request's body as read so far, and what is left to read of it.
  std::string body_;
  size_t next_element_ = 0;
  std::unique_ptr<mojo::DataPipeDrainer> drainer_;
  mojo::Remote<network::mojom::DataPipeGetter> body_getter_;

  // The response's body: pieces waiting to be written, the writer, and how
  // it ended once it has.
  WaitingBytes waiting_{kMostUnreadResponse};
  std::unique_ptr<mojo::DataPipeProducer> producer_;
  bool writing_ = false;
  std::optional<int> ended_;
  uint64_t body_length_ = 0;

  base::WeakPtrFactory<ElectronURLLoader> weak_factory_{this};
};

// The app's side of one request: hands what the app says to the loader, if
// it is still there.
class LoaderResponder final : public ElectronResponder {
 public:
  explicit LoaderResponder(base::WeakPtr<ElectronURLLoader> loader)
      : loader_(std::move(loader)) {}
  ~LoaderResponder() override {
    if (!finished_ && loader_) {
      loader_->Abandoned();
    }
  }

  void Respond(ElectronResponse response) override {
    finished_ = !std::holds_alternative<ElectronStreamedBody>(response.body);
    if (loader_) {
      loader_->Respond(std::move(response));
    }
  }
  void Fail(const std::string& why) override {
    finished_ = true;
    if (loader_) {
      loader_->Fail(why);
    }
  }
  void Data(std::string bytes) override {
    if (loader_) {
      loader_->Data(std::move(bytes));
    }
  }
  void End(const std::optional<std::string>& error) override {
    finished_ = true;
    if (loader_) {
      loader_->End(error);
    }
  }

 private:
  const base::WeakPtr<ElectronURLLoader> loader_;
  bool finished_ = false;
};

ElectronURLLoader::ElectronURLLoader(
    base::WeakPtr<ElectronSession> session,
    const network::ResourceRequest& request,
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client)
    : session_(std::move(session)),
      request_(request),
      receiver_(this, std::move(loader)),
      client_(std::move(client)) {
  // A page that stops listening cancels its request; the app's answer then
  // goes nowhere.
  receiver_.set_disconnect_handler(base::BindOnce(
      [](ElectronURLLoader* self) { delete self; }, base::Unretained(this)));
}

ElectronURLLoader::~ElectronURLLoader() {
  if (fetch_.has_value() && session_) {
    session_->CancelFetch(*fetch_);
  }
}

void ElectronURLLoader::ReadBody() {
  if (!request_.request_body) {
    Ask();
    return;
  }
  const std::vector<network::DataElement>& elements =
      *request_.request_body->elements();
  while (next_element_ < elements.size()) {
    const network::DataElement& element = elements[next_element_++];
    switch (element.type()) {
      case network::DataElement::Tag::kBytes:
        if (!Append(element.As<network::DataElementBytes>().AsStringPiece())) {
          return;
        }
        break;
      case network::DataElement::Tag::kDataPipe: {
        // A Blob or a FormData with files: read it all, then go on.
        mojo::ScopedDataPipeProducerHandle producer;
        mojo::ScopedDataPipeConsumerHandle consumer;
        if (mojo::CreateDataPipe(nullptr, producer, consumer) !=
            MOJO_RESULT_OK) {
          Complete(net::ERR_INSUFFICIENT_RESOURCES);
          return;
        }
        body_getter_.Bind(
            element.As<network::DataElementDataPipe>().CloneDataPipeGetter());
        body_getter_->Read(
            std::move(producer),
            base::BindOnce([](network::mojom::DataPipeGetter::ReadResult) {
              // The drainer sees the pipe close; the size adds nothing.
            }));
        drainer_ =
            std::make_unique<mojo::DataPipeDrainer>(this, std::move(consumer));
        return;
      }
      default:
        // A file the page picked, or a stream: Electron gives a handler
        // those as a stream too, which this does not yet.
        LOG(ERROR) << "domicile: an Electron protocol handler cannot yet "
                      "be given a request body that is a file or a "
                      "stream; "
                   << request_.url.possibly_invalid_spec() << " fails.";
        Complete(net::ERR_NOT_IMPLEMENTED);
        return;
    }
  }
  Ask();
}

bool ElectronURLLoader::Append(std::string_view bytes) {
  if (bytes.size() > kMostRequestBody - body_.size()) {
    LOG(ERROR) << "domicile: an Electron protocol handler cannot be given a "
                  "request body over "
               << kMostRequestBody << " bytes; "
               << request_.url.possibly_invalid_spec() << " fails.";
    Complete(net::ERR_INSUFFICIENT_RESOURCES);
    return false;
  }
  body_.append(bytes);
  return true;
}

void ElectronURLLoader::OnDataAvailable(base::span<const uint8_t> data) {
  // Its failing deletes this and the drainer, which allows for that.
  std::ignore = Append(base::as_string_view(data));
}

void ElectronURLLoader::OnDataComplete() {
  drainer_.reset();
  body_getter_.reset();
  ReadBody();
}

void ElectronURLLoader::Ask() {
  if (!session_) {
    Complete(net::ERR_CONNECTION_CLOSED);
    return;
  }
  ElectronFetch fetch{.url = request_.url,
                      .method = request_.method,
                      .headers = RequestHeaders(request_),
                      .body = request_.request_body
                                  ? std::optional(std::move(body_))
                                  : std::nullopt};
  fetch_ = session_->Fetch(std::move(fetch),
                           std::make_unique<LoaderResponder>(GetWeakPtr()));
}

void ElectronURLLoader::Respond(ElectronResponse response) {
  if (!std::holds_alternative<ElectronStreamedBody>(response.body)) {
    fetch_.reset();
  }
  // The builder reads it in Build().
  const std::string status = base::NumberToString(response.status);
  net::HttpResponseHeaders::Builder builder(net::HttpVersion(1, 1), status);
  for (const auto& [name, value] : response.headers) {
    builder.AddHeader(name, value);
  }
  scoped_refptr<net::HttpResponseHeaders> headers = builder.Build();
  if (headers->IsRedirect(nullptr)) {
    // Electron follows a handler's redirect; content's loaders would have
    // to start over in whatever scheme it names. Loudly unsupported until
    // an app needs it.
    LOG(ERROR) << "domicile: an Electron protocol handler redirected "
               << request_.url.possibly_invalid_spec()
               << ", which the engine cannot follow yet.";
    Complete(net::ERR_NOT_IMPLEMENTED);
    return;
  }

  if (const auto* file = std::get_if<base::FilePath>(&response.body)) {
    // The file loader reads it and answers ranges, and its own status
    // stands. Bypassing file: policy is safe: the app named the file, and
    // the app reads any file it likes.
    network::ResourceRequest file_request = request_;
    file_request.url = net::FilePathToFileURL(*file);
    headers->RemoveHeader("content-length");
    // The file loader gives the page these headers as they are, and a
    // module script with no Content-Type fails strict MIME checking, so
    // name the type from the file, as Electron does for a file it serves.
    std::string file_type;
    if (!headers->HasHeader("content-type") &&
        net::GetWellKnownMimeTypeFromFile(*file, &file_type)) {
      headers->SetHeader("Content-Type", file_type);
    }
    content::CreateFileURLLoaderBypassingSecurityChecks(
        file_request, receiver_.Unbind(), client_.Unbind(),
        /*observer=*/nullptr, /*allow_directory_listing=*/false,
        std::move(headers));
    delete this;
    return;
  }

  auto head = network::mojom::URLResponseHead::New();
  std::string mime_type;
  std::string charset;
  headers->GetMimeTypeAndCharset(&mime_type, &charset);
  if (!mime_type.empty()) {
    head->mime_type = mime_type;
    head->charset = charset;
  } else if (!net::GetWellKnownMimeTypeFromFile(
                 base::FilePath::FromUTF8Unsafe(request_.url.path()),
                 &head->mime_type)) {
    // As content does for a response that names none.
    head->mime_type = "text/plain";
  }
  head->headers = std::move(headers);

  mojo::ScopedDataPipeProducerHandle producer;
  mojo::ScopedDataPipeConsumerHandle consumer;
  if (mojo::CreateDataPipe(nullptr, producer, consumer) != MOJO_RESULT_OK) {
    Complete(net::ERR_INSUFFICIENT_RESOURCES);
    return;
  }
  producer_ = std::make_unique<mojo::DataPipeProducer>(std::move(producer));
  client_->OnReceiveResponse(std::move(head), std::move(consumer),
                             std::nullopt);
  if (auto* whole = std::get_if<std::string>(&response.body)) {
    if (Queue(std::move(*whole))) {
      End(std::nullopt);
    }
  }
}

void ElectronURLLoader::Fail(const std::string& why) {
  fetch_.reset();
  LOG(WARNING) << "domicile: an Electron app's protocol handler failed "
               << request_.url.possibly_invalid_spec() << ": " << why;
  Complete(net::ERR_FAILED);
}

void ElectronURLLoader::Data(std::string bytes) {
  // ElectronApp sends pieces only after a streamed response.
  CHECK(producer_);
  std::ignore = Queue(std::move(bytes));
}

bool ElectronURLLoader::Queue(std::string bytes) {
  if (bytes.empty()) {
    return true;
  }
  if (!waiting_.Push(std::move(bytes))) {
    LOG(ERROR) << "domicile: an Electron protocol handler answers faster than "
                  "its page reads, and over "
               << kMostUnreadResponse << " bytes wait; "
               << request_.url.possibly_invalid_spec() << " fails.";
    Complete(net::ERR_INSUFFICIENT_RESOURCES);
    return false;
  }
  WriteNext();
  return true;
}

void ElectronURLLoader::End(const std::optional<std::string>& error) {
  CHECK(producer_);
  fetch_.reset();
  if (error.has_value()) {
    LOG(WARNING) << "domicile: an Electron app's response to "
                 << request_.url.possibly_invalid_spec()
                 << " broke off: " << *error;
  }
  ended_ = error.has_value() ? net::ERR_FAILED : net::OK;
  WriteNext();
}

void ElectronURLLoader::Abandoned() {
  // The app may be going, so its session can't be asked anything.
  fetch_.reset();
  Complete(net::ERR_CONNECTION_CLOSED);
}

void ElectronURLLoader::WriteNext() {
  if (writing_) {
    return;
  } else if (waiting_.empty()) {
    if (ended_.has_value()) {
      Complete(*ended_);
    }
    return;
  }
  writing_ = true;
  const std::string piece = waiting_.Pop();
  body_length_ += piece.size();
  // Copied, as another thread reads it, for a moment after this loader goes
  // too.
  producer_->Write(
      std::make_unique<mojo::StringDataSource>(
          piece, mojo::StringDataSource::AsyncWritingMode::
                     STRING_MAY_BE_INVALIDATED_BEFORE_COMPLETION),
      base::BindOnce(&ElectronURLLoader::Wrote, GetWeakPtr(), piece.size()));
}

void ElectronURLLoader::Wrote(size_t bytes, MojoResult result) {
  writing_ = false;
  if (result != MOJO_RESULT_OK) {
    // The page closed its end of the body: it wants no more.
    Complete(net::ERR_FAILED);
    return;
  }
  if (fetch_.has_value() && session_) {
    session_->FetchTaken(*fetch_, base::checked_cast<int>(bytes));
  }
  WriteNext();
}

void ElectronURLLoader::Complete(int error) {
  network::URLLoaderCompletionStatus status(error);
  status.decoded_body_length = base::ByteSize(body_length_);
  status.encoded_body_length = base::ByteSize(body_length_);
  client_->OnComplete(status);
  delete this;
}

// The session whose app answers a load, as it starts.
using SessionNow = base::RepeatingCallback<base::WeakPtr<ElectronSession>()>;

// `session`, a page's, which lasts as long as its page's app.
SessionNow Always(base::WeakPtr<ElectronSession> session) {
  return base::BindRepeating(
      [](const base::WeakPtr<ElectronSession>& session) { return session; },
      std::move(session));
}

// The loaders of one session's pages and workers: the app's for the schemes the
// session handles, and the network's, when it fronts the network, for the rest.
class ElectronURLLoaderFactory final
    : public network::SelfDeletingURLLoaderFactory {
 public:
  ElectronURLLoaderFactory(
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
      SessionNow session_now,
      mojo::PendingRemote<network::mojom::URLLoaderFactory> network,
      std::optional<std::string> window,
      ElectronFrame frame,
      bool main_frame,
      base::SelfDeletingPassKey key)
      : network::SelfDeletingURLLoaderFactory(std::move(receiver), key),
        session_now_(std::move(session_now)),
        window_(std::move(window)),
        frame_(frame),
        main_frame_(main_frame) {
    if (network) {
      network_.Bind(std::move(network));
    }
  }

  // network::mojom::URLLoaderFactory:
  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override {
    // Looked up per request: an app handles schemes while it runs.
    const base::WeakPtr<ElectronSession> session = session_now_.Run();
    if (session && session->Handles(request.url.scheme())) {
      ElectronURLLoader::Start(session, request, std::move(loader),
                               std::move(client));
    } else if (network_ && session && session->ListensForWebRequests()) {
      mojo::PendingRemote<network::mojom::URLLoaderFactory> network;
      network_->Clone(network.InitWithNewPipeAndPassReceiver());
      StartElectronWebRequest(session, window_, frame_, main_frame_,
                              std::move(network), request_id, options, request,
                              std::move(loader), std::move(client),
                              traffic_annotation);
    } else if (network_) {
      network_->CreateLoaderAndStart(std::move(loader), request_id, options,
                                     request, std::move(client),
                                     traffic_annotation);
    } else {
      // The app unhandled the scheme after this page started, or went.
      mojo::Remote<network::mojom::URLLoaderClient>(std::move(client))
          ->OnComplete(network::URLLoaderCompletionStatus(
              session ? net::ERR_UNKNOWN_URL_SCHEME
                      : net::ERR_CONNECTION_CLOSED));
    }
  }

 private:
  ~ElectronURLLoaderFactory() override = default;

  const SessionNow session_now_;
  mojo::Remote<network::mojom::URLLoaderFactory> network_;
  // The desk window whose page loads through this, and its frame that does,
  // for webRequest's listeners: only what fronts the network has them.
  const std::optional<std::string> window_;
  const ElectronFrame frame_;
  const bool main_frame_;
};

mojo::PendingRemote<network::mojom::URLLoaderFactory> MakeFactory(
    SessionNow session_now) {
  mojo::PendingRemote<network::mojom::URLLoaderFactory> remote;
  base::MakeSelfDeleting<ElectronURLLoaderFactory>(
      remote.InitWithNewPipeAndPassReceiver(), std::move(session_now),
      mojo::PendingRemote<network::mojom::URLLoaderFactory>(), std::nullopt,
      ElectronFrame(), /*main_frame=*/false);
  return remote;
}

base::WeakPtr<ElectronSession> SessionOf(content::WebContents* contents) {
  if (contents == nullptr) {
    return nullptr;
  }
  return ElectronPage::SessionOf(*contents);
}

// The Electron partition whose storage `storage` is, if it is one's:
// electron-host names an app's own "electron-" and the app, and its sessions'
// are inside it.
std::optional<WebViewPartition> ElectronPartitionOf(
    content::StoragePartition& storage) {
  const content::StoragePartitionConfig& config = storage.GetConfig();
  WebViewPartition partition{.name = config.partition_name(),
                             .persist = !config.in_memory()};
  // Apps' storage is the shell's profile's: another profile may have a
  // partition of the same name.
  if (config.partition_domain() != kWebViewPartitionDomain ||
      !partition.name.starts_with("electron-") ||
      StorageOf(partition) != &storage) {
    return std::nullopt;
  }
  return partition;
}

}  // namespace

mojo::PendingRemote<network::mojom::URLLoaderFactory>
ElectronNavigationLoaderFactory(const std::string& scheme,
                                content::FrameTreeNodeId frame) {
  base::WeakPtr<ElectronSession> session =
      SessionOf(content::WebContents::FromFrameTreeNodeId(frame));
  if (!session || !session->Handles(scheme)) {
    return {};
  }
  return MakeFactory(Always(std::move(session)));
}

void AddElectronSubresourceLoaderFactories(
    int render_process_id,
    int render_frame_id,
    content::ContentBrowserClient::NonNetworkURLLoaderFactoryMap* factories) {
  content::RenderFrameHost* frame =
      content::RenderFrameHost::FromID(render_process_id, render_frame_id);
  if (frame == nullptr) {
    // A worker's.
    content::RenderProcessHost* process =
        content::RenderProcessHost::FromID(render_process_id);
    if (process != nullptr) {
      AddElectronWorkerLoaderFactories(*process->GetStoragePartition(),
                                       factories);
    }
    return;
  }
  content::WebContents* contents =
      content::WebContents::FromRenderFrameHost(frame);
  base::WeakPtr<ElectronSession> session = SessionOf(contents);
  if (!session) {
    return;
  }
  // Content gives a file: loader only to a document of file: origin. Without
  // webSecurity any document loads files, as in Electron.
  const bool reads_files =
      factories->contains(url::kFileScheme) ||
      !contents->GetOrCreateWebPreferences().web_security_enabled;
  for (const std::string& scheme : session->LocalSchemes(reads_files)) {
    // Replaces content's file: loader, which reads any file.
    (*factories)[scheme] = MakeFactory(Always(session));
  }
}

void AddElectronWorkerLoaderFactories(
    content::StoragePartition& storage,
    content::ContentBrowserClient::NonNetworkURLLoaderFactoryMap* factories) {
  const std::optional<WebViewPartition> partition =
      ElectronPartitionOf(storage);
  if (!partition) {
    return;
  }
  // Content gives a file: loader only to a file: document's worker, and its
  // own reads any file, so it goes whether or not the app has one.
  const bool reads_files = factories->erase(url::kFileScheme) > 0;
  // Found again for each request: a service worker may start before its app or
  // outlive it.
  const SessionNow session_now =
      base::BindRepeating(&ElectronSessionIn, *partition);
  const base::WeakPtr<ElectronSession> session = session_now.Run();
  if (!session) {
    return;
  }
  for (const std::string& scheme : session->LocalSchemes(reads_files)) {
    (*factories)[scheme] = MakeFactory(session_now);
  }
}

void ProxyElectronNetworkLoads(content::RenderFrameHost* frame,
                               network::URLLoaderFactoryBuilder& builder) {
  // A worker's loads have no frame. An Electron page's workers load from
  // the network for now: see "Requests" in ELECTRON-APPS.md.
  if (frame == nullptr) {
    return;
  }
  base::WeakPtr<ElectronSession> session =
      SessionOf(content::WebContents::FromRenderFrameHost(frame));
  if (!session) {
    return;
  }
  // Every load of the page, whether or not the app handles http or https
  // or listens for its requests yet: it may start to.
  const WebViewGuest* guest = WebViewGuest::FromWebContents(
      content::WebContents::FromRenderFrameHost(frame));
  auto [receiver, network] = builder.Append();
  base::MakeSelfDeleting<ElectronURLLoaderFactory>(
      std::move(receiver), Always(std::move(session)), std::move(network),
      guest ? std::optional(guest->window_id()) : std::nullopt,
      ElectronFrame{.process = frame->GetProcess()->GetDeprecatedID(),
                    .routing = frame->GetRoutingID()},
      // A frame just made for a navigation is a main frame too, before it has
      // the page.
      frame->GetParentOrOuterDocument() == nullptr);
}

bool MayElectronPageLoad(content::WebContents* guest, const GURL& url) {
  base::WeakPtr<ElectronSession> session = SessionOf(guest);
  return session && session->Handles(url.scheme());
}

}  // namespace domicile
