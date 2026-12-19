// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_cast_sinks.h"

#include <cstdint>
#include <limits>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/self_deleting.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/media/router/media_router_feature.h"
#include "components/media_router/browser/media_router.h"
#include "components/media_router/browser/media_router_factory.h"
#include "components/media_router/browser/media_routes_observer.h"
#include "components/media_router/browser/media_sinks_observer.h"
#include "components/media_router/common/media_route.h"
#include "components/media_router/common/media_sink.h"
#include "components/media_router/common/media_source.h"
#include "components/media_router/common/route_request_result.h"
#include "content/public/browser/desktop_media_id.h"
#include "content/public/browser/document_service.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "ui/aura/env.h"
#include "ui/aura/env_observer.h"
#include "ui/aura/window.h"
#include "ui/aura/window_observer.h"
#include "ui/aura/window_tree_host.h"
#include "ui/display/display.h"
#include "ui/display/display_observer.h"
#include "ui/display/screen.h"
#include "url/origin.h"

namespace domicile {

namespace {

// As long as Chrome's Cast dialog gives a desktop cast: the TV may show a
// prompt first.
constexpr base::TimeDelta kCastTimeout = base::Seconds(60);

// As long as a named display may take to get its root window. The shell casts
// a new virtual monitor once the compositor lists it; this browser's Screen
// and the root window's bounds follow later.
constexpr base::TimeDelta kOutputTimeout = base::Seconds(10);

// The desktop, whose picture the capture asks the ScreenCast portal for (patch
// 0128), and its sound unless `silent`. The sound is Chrome's loopback of the
// default output's monitor, not the portal's sound node. The shell answers
// that request, so it picks what the TV shows. A chosen desktop, so the Media
// Router shows no picker of its own (patch 0141).
//
// A new screen id each cast. webrtc's PipeWire capturer keeps the portal's
// restore token under the id it was given and hands it back next time, so
// one id would recast the first pick without asking the shell. Ids count down
// from the top, clear of the ones webrtc's RestoreTokenManager counts up from
// 1.
media_router::MediaSource::Id DesktopSource(bool silent) {
  static content::DesktopMediaID::Id next =
      std::numeric_limits<content::DesktopMediaID::Id>::max();
  const content::DesktopMediaID screen(content::DesktopMediaID::TYPE_SCREEN,
                                       next--);
  return media_router::MediaSource::ForDesktop(screen.ToString(),
                                               /*with_audio=*/!silent)
      .id();
}

// Whether `display` is the one the desktop's outputs call `output`: a monitor
// is "drm-<id>", and a virtual monitor "virtual-<id>" with the id's sign bit
// cleared (drm_modeset.cc).
bool IsNamed(const display::Display& display, std::string_view output) {
  const int64_t id = display.id();
  return output == base::StrCat({"drm-", base::NumberToString(id)}) ||
         output ==
             base::StrCat({"virtual-",
                           base::NumberToString(
                               id & std::numeric_limits<int64_t>::max())});
}

// Display `output`, captured by viz from the root window drawn on it, and its
// sound unless `silent`. The GPU scales and converts each frame; the ScreenCast
// portal, PipeWire and webrtc's CPU conversion are left out. Each display has
// one root window of exactly its bounds, the desk page's host or a presenter
// (docs/architecture/ONE-PAGE-FOR-THE-DESK.md). Null when no display has that
// name.
std::optional<media_router::MediaSource::Id> DisplaySource(
    std::string_view output,
    bool silent) {
  for (const display::Display& display :
       display::Screen::Get()->GetAllDisplays()) {
    if (!IsNamed(display, output)) {
      continue;
    }
    for (aura::WindowTreeHost* host :
         aura::Env::GetInstance()->window_tree_hosts()) {
      aura::Window* const root = host->window();
      if (root->GetBoundsInScreen() == display.bounds()) {
        const content::DesktopMediaID screen =
            content::DesktopMediaID::RegisterNativeWindow(
                content::DesktopMediaID::TYPE_SCREEN, root);
        return media_router::MediaSource::ForDesktop(screen.ToString(),
                                                     /*with_audio=*/!silent)
            .id();
      }
    }
  }
  return std::nullopt;
}

// Waits until DisplaySource finds display `output`, then posts `done` with its
// source, or with nullopt after kOutputTimeout. Checks again whenever a
// display, a window tree host or a root window's bounds change.
class OutputWaiter final : public display::DisplayObserver,
                           public aura::EnvObserver,
                           public aura::WindowObserver {
 public:
  using Done =
      base::OnceCallback<void(std::optional<media_router::MediaSource::Id>)>;

  OutputWaiter(std::string output, bool silent, Done done)
      : output_(std::move(output)), silent_(silent), done_(std::move(done)) {
    screen_.Observe(display::Screen::Get());
    env_.Observe(aura::Env::GetInstance());
    for (aura::WindowTreeHost* host :
         aura::Env::GetInstance()->window_tree_hosts()) {
      roots_.AddObservation(host->window());
    }
    timeout_.Start(FROM_HERE, kOutputTimeout,
                   base::BindOnce(&OutputWaiter::Finish, base::Unretained(this),
                                  std::nullopt));
    Check();
  }

 private:
  // display::DisplayObserver:
  void OnDisplayAdded(const display::Display&) override { Check(); }
  void OnDisplayMetricsChanged(const display::Display&, uint32_t) override {
    Check();
  }

  // aura::EnvObserver:
  void OnHostInitialized(aura::WindowTreeHost* host) override {
    if (!roots_.IsObservingSource(host->window())) {
      roots_.AddObservation(host->window());
    }
    Check();
  }

  // aura::WindowObserver:
  void OnWindowBoundsChanged(aura::Window*,
                             const gfx::Rect&,
                             const gfx::Rect&,
                             ui::PropertyChangeReason) override {
    Check();
  }
  void OnWindowDestroying(aura::Window* window) override {
    roots_.RemoveObservation(window);
  }

  void Check() {
    if (std::optional<media_router::MediaSource::Id> source =
            DisplaySource(output_, silent_)) {
      Finish(std::move(source));
    }
  }

  // Posted, so the owner may delete this waiter when it runs.
  void Finish(std::optional<media_router::MediaSource::Id> source) {
    if (done_.is_null()) {
      return;
    }
    timeout_.Stop();
    screen_.Reset();
    env_.Reset();
    roots_.RemoveAllObservations();
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(std::move(done_), std::move(source)));
  }

  const std::string output_;
  const bool silent_;
  Done done_;
  base::OneShotTimer timeout_;
  base::ScopedObservation<display::Screen, display::DisplayObserver> screen_{
      this};
  base::ScopedObservation<aura::Env, aura::EnvObserver> env_{this};
  base::ScopedMultiSourceObservation<aura::Window, aura::WindowObserver> roots_{
      this};
};

// The TVs and the routes to them for one shell document. A DocumentService
// like BrowserWindows, so a reloaded shell binds a new one and gets the list
// again.
class CastSinksService final
    : public content::DocumentService<mojom::CastSinks> {
 public:
  CastSinksService(content::RenderFrameHost& frame,
                   mojo::PendingReceiver<mojom::CastSinks> receiver,
                   base::SelfDeletingPassKey key)
      : DocumentService(frame, std::move(receiver), key),
        router_(media_router::MediaRouterEnabled(frame.GetBrowserContext())
                    ? media_router::MediaRouterFactory::
                          GetApiForBrowserContext(frame.GetBrowserContext())
                    : nullptr) {}

 private:
  ~CastSinksService() override = default;

  // The TVs that can show a desktop.
  class Sinks final : public media_router::MediaSinksObserver {
   public:
    Sinks(media_router::MediaRouter* router, CastSinksService* service)
        : MediaSinksObserver(router,
                             media_router::MediaSource::ForUnchosenDesktop(),
                             url::Origin()),
          service_(service) {}

   private:
    void OnSinksReceived(
        const std::vector<media_router::MediaSink>& sinks) override {
      service_->found_ = sinks;
      service_->Send();
    }

    const raw_ptr<CastSinksService> service_;
  };

  // The routes, for the TV each casts to.
  class Routes final : public media_router::MediaRoutesObserver {
   public:
    Routes(media_router::MediaRouter* router, CastSinksService* service)
        : MediaRoutesObserver(router), service_(service) {}

   private:
    void OnRoutesUpdated(
        const std::vector<media_router::MediaRoute>& routes) override {
      service_->routes_.clear();
      for (const media_router::MediaRoute& route : routes) {
        // Only this browser's: another sender's cast is not the shell's to
        // stop.
        if (route.is_local()) {
          service_->routes_[route.media_sink_id()] = route.media_route_id();
        }
      }
      service_->Send();
    }

    const raw_ptr<CastSinksService> service_;
  };

  // mojom::CastSinks:
  void SetClient(mojo::PendingRemote<mojom::CastSinksClient> client) override {
    if (client_.is_bound()) {
      ReportBadMessageAndDeleteThis(
          "domicile: the TVs have one client per document.");
      return;
    }
    client_.Bind(std::move(client));
    if (router_ != nullptr) {
      sinks_ = std::make_unique<Sinks>(router_, this);
      sinks_->Init();
      routes_observer_ = std::make_unique<Routes>(router_, this);
      // What opening Chrome's Cast dialog does: start discovery, or look again.
      router_->OnUserGesture();
    }
    Send();
  }

  void Cast(const std::string& id,
            bool silent,
            const std::string& output,
            CastCallback callback) override {
    if (router_ == nullptr) {
      std::move(callback).Run(std::string(), "Casting is off in this profile");
      return;
    }
    if (output.empty()) {
      Route(DesktopSource(silent), id, std::move(callback));
      return;
    }
    // Never the portal for a named display: the shell made no claim to answer
    // that request with, so it would refuse it and the cast would end.
    const int waiting = next_waiter_++;
    waiters_[waiting] = std::make_unique<OutputWaiter>(
        output, silent,
        base::BindOnce(&CastSinksService::OutputFound,
                       weak_factory_.GetWeakPtr(), waiting, output, id,
                       std::move(callback)));
  }

  void OutputFound(int waiting,
                   const std::string& output,
                   const std::string& id,
                   CastCallback callback,
                   std::optional<media_router::MediaSource::Id> source) {
    waiters_.erase(waiting);
    if (!source) {
      std::move(callback).Run(
          std::string(),
          base::StrCat({"Display ", output, " was not shown in time"}));
      return;
    }
    Route(*source, id, std::move(callback));
  }

  void Route(const media_router::MediaSource::Id& source,
             const std::string& id,
             CastCallback callback) {
    router_->CreateRoute(
        source, id, url::Origin(),
        content::WebContents::FromRenderFrameHost(&render_frame_host()),
        base::BindOnce(
            [](CastCallback callback,
               media_router::mojom::RoutePresentationConnectionPtr,
               const media_router::RouteRequestResult& result) {
              if (result.route() != nullptr) {
                std::move(callback).Run(result.route()->media_route_id(),
                                        std::string());
              } else {
                std::move(callback).Run(
                    std::string(), result.error().empty()
                                       ? "The TV did not take the cast"
                                       : result.error());
              }
            },
            std::move(callback)),
        kCastTimeout);
  }

  void Stop(const std::string& route) override {
    if (router_ != nullptr) {
      router_->TerminateRoute(route);
    }
  }

  void Send() {
    if (!client_.is_bound()) {
      return;
    }
    std::vector<mojom::CastSinkPtr> listed;
    listed.reserve(found_.size());
    for (const media_router::MediaSink& sink : found_) {
      const auto route = routes_.find(sink.id());
      listed.push_back(mojom::CastSink::New(
          sink.id(), sink.name(),
          route == routes_.end() ? std::string() : route->second));
    }
    client_->SinksChanged(std::move(listed));
  }

  // Null when the profile turns the Media Router off: the list stays empty.
  const raw_ptr<media_router::MediaRouter> router_;
  mojo::Remote<mojom::CastSinksClient> client_;
  std::vector<media_router::MediaSink> found_;
  // Each TV's route from this browser, by the TV's id.
  std::map<media_router::MediaSink::Id, media_router::MediaRoute::Id> routes_;
  // Casts waiting for their display, by a number of their own.
  std::map<int, std::unique_ptr<OutputWaiter>> waiters_;
  int next_waiter_ = 0;
  // Last, so they stop observing before the state they write goes.
  std::unique_ptr<Sinks> sinks_;
  std::unique_ptr<Routes> routes_observer_;
  base::WeakPtrFactory<CastSinksService> weak_factory_{this};
};

}  // namespace

void BindCastSinks(content::RenderFrameHost* frame,
                   mojo::PendingReceiver<mojom::CastSinks> receiver) {
  // Owns itself and dies with the document, like every DocumentService.
  base::MakeSelfDeleting<CastSinksService>(*frame, std::move(receiver));
}

}  // namespace domicile
