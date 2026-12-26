// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/engine_flags.h"

#include <algorithm>
#include <array>

#include "base/containers/fixed_flat_map.h"
#include "base/containers/fixed_flat_set.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_split.h"

namespace domicile {
namespace {

using command_wire::FlagReason;
using command_wire::FlagUnavailable;

// What a flag that weakens a protection would let happen, as the end of a
// sentence for the person reading it.
constexpr char kLessSeparateSites[] =
    "turning it off would keep sites less separate from each other";
constexpr char kNoEncryption[] =
    "turning it off would open some sites without encryption";
constexpr char kLocalNetwork[] =
    "turning it off would let sites reach devices on your network";
constexpr char kDevelopmentGraphics[] =
    "sites could use graphics features meant only for development";
constexpr char kUnfinishedEngine[] =
    "sites could reach unfinished parts of the JavaScript engine";
constexpr auto kProtections = base::MakeFixedFlatMap<std::string_view,
                                                     std::string_view>({
    {"allow-all-sites-to-initiate-mirroring",
     "any site could ask to show itself on your TV"},
    {"block-cross-partition-blob-url-fetching",
     "turning it off would let a site follow you across other sites"},
    {"enable-experimental-webassembly-features", kUnfinishedEngine},
    {"enable-experimental-webassembly-shared-everything", kUnfinishedEngine},
    {"enable-experimental-webassembly-stack-switching", kUnfinishedEngine},
    {"enable-extension-ai-data-collection",
     "an extension could read what you do in the browser"},
    {"enable-future-v8-vm-features", kUnfinishedEngine},
    {"enable-input-protection",
     "turning it off would make it easier to trick you into an answer"},
    {"enable-isolated-sandboxed-iframes", kLessSeparateSites},
    {"enable-javascript-harmony", kUnfinishedEngine},
    {"enable-unsafe-webgpu",
     "sites could use graphics features that Chromium calls unsafe"},
    {"enable-webgl-developer-extensions", kDevelopmentGraphics},
    {"enable-webgl-draft-extensions", kDevelopmentGraphics},
    {"enable-webgpu-developer-features", kDevelopmentGraphics},
    {"enable-webrtc-hide-local-ips-with-mdns",
     "turning it off would show sites your computer's address at home"},
    {"extensions-on-chrome-urls",
     "an extension could control the browser's own pages"},
    {"extensions-on-extension-urls",
     "an extension could control another extension's pages"},
    {"https-first-balanced-mode", kNoEncryption},
    {"https-first-dialog-ui", kNoEncryption},
    {"https-first-mode-for-typically-secure-users", kNoEncryption},
    {"https-first-mode-incognito", kNoEncryption},
    {"https-first-mode-v2-for-engaged-sites", kNoEncryption},
    {"https-upgrades", kNoEncryption},
    {"https-upgrades-typed-schemeless-navigation-no-timeout-fallback",
     kNoEncryption},
    {"ignore-gpu-blocklist",
     "sites could reach graphics drivers that Chromium knows are unsafe"},
    {"local-network-access-check", kLocalNetwork},
    {"local-network-access-check-webrtc", kLocalNetwork},
    {"local-network-access-check-websockets", kLocalNetwork},
    {"local-network-access-check-webtransport", kLocalNetwork},
    {"media-router-cast-allow-all-ips",
     "the browser could cast to devices outside your network"},
    {"origin-agent-cluster-default", kLessSeparateSites},
    {"origin-keyed-processes-by-default", kLessSeparateSites},
    {"predictable-reported-quota",
     "turning it off would help a site tell that a window is private"},
    {"site-isolation-trial-opt-out", "a site could read another site's data"},
    {"test-root-store",
     "someone on your network could read what you send to sites"},
    {"tls-trust-anchor-ids-for-local-mtc-cas",
     "sites could recognize you by the certificates you trust"},
    {"unsafely-treat-insecure-origin-as-secure",
     "a site without encryption would be trusted as if it had it"},
    {"web-authentication-permit-enterprise-attestation",
     "sites you list could tell which security key you have"},
    {"web-hid-in-web-view",
     "pages inside apps could ask for your keyboards and other devices"},
    {"webtransport-developer-mode",
     "sites could connect to servers without a check of who they are"},
});

// Flags for Chrome's own interface, Google accounts, and Google's assistants
// and on-device models, whose ids start so. Domicile has none of them.
constexpr auto kMissingPrefixes = std::to_array<std::string_view>({
    "actor-",
    "aim-",
    "autofill",
    "browser-actuator",
    "browsing-history-",
    "composebox-",
    "context-hub",
    "contextual-",
    "customize-chrome",
    "dictation",
    "enable-account-preview",
    "enable-lens-",
    "enterprise-",
    "geic-",
    "glic",
    "iph-",
    "lens-",
    "mobile-promo",
    "ntp-",
    "omnibox-",
    "organizer-panel",
    "password-",
    "pwm-",
    "read-anything",
    "search-settings",
    "skills",
    "sync-",
    "tab-copy",
    "tab-group",
    "tab-strip",
    "ttc",
    "webui-",
});

// The rest of them.
constexpr auto kMissing = base::MakeFixedFlatSet<std::string_view>({
    "aba-search-journeys",
    "ai-subscription-avatar-ring-followup",
    "api-contextual-tasks-private",
    "api-contextual-tasks-private-aba",
    "app-menu-glow-up",
    "apply-clientside-model-predictions-for-password-types",
    "bookmark-bar-area-keyboard-navigation",
    "bookmarks-encryption",
    "built-in-ai-mtp",
    "capture-handle-for-standalone-pwas-and-iwas",
    "centralized-infobar-framework",
    "change-password-tool",
    "chro-menu-search",
    "chro-menu-search-scoring",
    "chrome-dark-neutrals-26",
    "collaboration-entreprise-v2",
    "context-management-in-composebox",
    "context-management-in-omnibox",
    "context-menu-animation-limiting",
    "cross-device-signin-from-desktop-followup",
    "cross-device-tabs-in-app-menu-naming",
    "cws-info-fast-check",
    "cws-review-prompting-native-ui",
    "dark-mode-surface-tokens",
    "data-sharing-debug-logs",
    "data-sharing-non-production-environment",
    "decisions-api",
    "default-browser-setter-selection",
    "default-search-engine-prewarm",
    "disable-autofill-strike-system",
    "discount-autofill",
    "discount-on-navigation",
    "dse-preload2",
    "dse-preload2-on-press",
    "dynamic-aim-fulfillment",
    "dynamic-aim-fulfillment-omnibox",
    "dynamic-aim-fulfillment-realbox",
    "enable-ai-subscription-avatar-ring",
    "enable-browser-actuator-for-glic-experimental-triggering",
    "enable-content-analysis-clipboard-copy",
    "enable-contextual-tasks-pin-button-in-toolbar",
    "enable-contextual-tasks-pin-button-on-srp",
    "enable-controlled-frame",
    "enable-cross-device-pref-tracker",
    "enable-cross-device-theme-tracker",
    "enable-desktop-pwas-additional-windowing-controls",
    "enable-desktop-pwas-app-title",
    "enable-desktop-pwas-elided-extensions-menu",
    "enable-desktop-pwas-tab-strip",
    "enable-desktop-pwas-tab-strip-customizations",
    "enable-desktop-pwas-tab-strip-settings",
    "enable-desktop-qr-code-detection",
    "enable-headless-live-caption",
    "enable-headless-live-caption-early-start",
    "enable-isolated-web-app-dev-mode",
    "enable-isolated-web-app-fast-update-check",
    "enable-isolated-web-apps",
    "enable-iwa-key-distribution-component",
    "enable-omnibox-everywhere-virtual-focus",
    "enable-realbox-virtual-focus",
    "enable-show-autofill-signatures",
    "enable-translate-pdf",
    "enable-unrestricted-usb",
    "enable-webui-browser-virtual-focus",
    "energy-effect",
    "energy-effect-animation",
    "experimental-omnibox-labs",
    "extensions-collapse-main-menu",
    "extensions-menu-access-control",
    "extract-related-searches-from-prefetched-zps-response",
    "field-classification-model-caching",
    "fill-on-account-select",
    "first-run-desktop-choice-screen-refresh",
    "first-run-desktop-refresh",
    "first-run-desktop-revamp",
    "force-ai-subscription-tier",
    "force-drive-disclaimer-accepted",
    "force-enterprise-isolated-mode",
    "force-ui-direction",
    "gemma4-for-built-in-ai",
    "group-promo-prototype",
    "happiness-tracking-surveys-for-desktop-demo",
    "history-page-refresh",
    "history-sync-alternative-illustration",
    "immersive-read-anything-print",
    "in-product-help-demo-mode-choice",
    "in-stock-notification",
    "infobar-queued-count-pill",
    "iwa-key-distribution-component-exp-cohort",
    "linked-accounts",
    "live-caption-scrollable",
    "magichrome-passkey-signin",
    "mark-all-credentials-as-leaked",
    "menu-simplification",
    "migrate-syncing-user-to-signed-in",
    "mobile-ntp-promo-on-desktop",
    "most-visited-tiles-new-scoring",
    "multistep-filter",
    "new-horizontal-pinned-tab-styling",
    "notebook-home-url",
    "notebooks",
    "on-device-category-classifier",
    "on-device-travel-classifier",
    "optimization-guide-debug-logs",
    "optimization-guide-enable-dogfood-logging",
    "organic-repeatable-queries",
    "page-actions-elevated-toolbar",
    "page-colors-settings",
    "passkey-unlock-error-ui",
    "pdf-save-to-drive",
    "prefetch-bookmarkbar-trigger",
    "prefetch-new-tab-page-trigger",
    "prerender-new-tab-page-trigger",
    "price-tracking-subscription-service-locale-key",
    "profile-creation-decline-signin-cta-experiment",
    "profiles-reordering",
    "prompt-api-sampling-mode",
    "prompt-api-thinking-mode",
    "prompt-api-tool-use",
    "proofreader-api",
    "reauth-skip-identifier-page",
    "reauth-skip-identifier-page-followup",
    "record-web-app-debug-info",
    "rewriter-api",
    "rounded-icons",
    "searchbox-embedded-permission",
    "semantic-embedder-api",
    "send-tab-to-self-enhanced-handoff",
    "settings-refresh-2026",
    "shared-data-types-kill-switch",
    "shopping-list",
    "show-autofill-type-predictions",
    "summarizer-api-performance-preference",
    "tab-favicon-chips-to-coins",
    "tabs-from-other-devices-enhancement",
    "three-button-password-save-dialog",
    "top-chrome-touch-ui",
    "trusted-vault-shared-recovery-factors-and-encryption",
    "undo-migration-of-syncing-user-to-signed-in",
    "use-sync-sandbox",
    "visited-url-ranking-service-domain-deduplication",
    "visited-url-ranking-service-history-visibility-score-filter",
    "voice-single-key-hotkeys",
    "wallet-api-private-passes-enabled",
    "wallet-service-use-sandbox",
    "wallpaper-search-settings-visibility",
    "wayland-session-management",
    "wayland-text-scale-text-only",
    "web-app-install-dialog-win-pin",
    "web-app-install-element",
    "web-app-installation-api",
    "web-app-migrate-preinstalled-chat",
    "writer-api",
});

// Flags that someone has read, and that turn off no protection whichever way
// they are set. Some give sites web features that are still in development.
constexpr auto kReviewed = base::MakeFixedFlatSet<std::string_view>({
    "align-wakeups",
    "audio-renderer-mixer-immediate-pause",
    "auto-picture-in-picture-on-window-occluded",
    "back-forward-cache-for-component-extension-frames",
    "background-resource-fetch",
    "block-webgl",
    "blocking-focus-without-user-activation",
    "boundary-event-dispatch-tracks-node-removal",
    "canvas-2d-hibernation",
    "canvas-2d-layers",
    "canvas-draw-element",
    "cast-message-logging",
    "cast-mirroring-native-nv12",
    "cast-streaming-disable-hardware-vp8",
    "cast-streaming-disable-hardware-vp9",
    "cast-streaming-hardware-av1",
    "cast-streaming-hardware-h264",
    "cast-streaming-hardware-hevc",
    "cast-streaming-max-video-bitrate",
    "cast-streaming-performance-overlay",
    "chrome-wide-echo-cancellation",
    "css-gamut-mapping",
    "css-grid-lanes-layout",
    "declarative-performance-observer",
    "deprecate-unload",
    "device-posture",
    "devtools-aria-live-recording",
    "devtools-enable-durable-messages",
    "devtools-instrumentation-breakpoints",
    "devtools-mobile-safe-area-emulation",
    "devtools-network-backend-linking",
    "devtools-plus-button",
    "devtools-protocol-monitor",
    "devtools-source-map-scopes-in-sources-panel",
    "disable-accelerated-2d-canvas",
    "disable-accelerated-video-decode",
    "disable-javascript-harmony-shipping",
    "disable-process-reuse",
    "disallow-doc-written-script-loads",
    "document-picture-in-picture-animate-resize",
    "enable-cast-streaming-60fps",
    "enable-cast-streaming-av1",
    "enable-cast-streaming-offer-hardware-first",
    "enable-compression-dictionary-transport",
    "enable-compression-dictionary-ttl",
    "enable-experimental-web-platform-features",
    "enable-force-dark",
    "enable-global-vaapi-lock",
    "enable-gpu-rasterization",
    "enable-gpu-service-logging",
    "enable-parallel-downloading",
    "enable-quic",
    "enable-resampling-scroll-events-experimental-prediction",
    "enable-rusty-ico",
    "enable-rusty-jpeg",
    "enable-text-detection-api",
    "enable-tls13-early-data",
    "enable-touch-drag-drop",
    "enable-webassembly-baseline",
    "enable-webassembly-lazy-compilation",
    "enable-webassembly-tiering",
    "enable-webrtc-allow-input-volume-adjustment",
    "enable-webrtc-apm-downmix-capture-audio-method",
    "enable-webrtc-use-min-max-vea-dimensions",
    "enable-zero-copy",
    "experimental-web-machine-learning-neural-network",
    "force-color-profile",
    "force-text-direction",
    "forced-colors",
    "fractional-scroll-offsets",
    "happy-eyeballs-v3",
    "incremental-font-transfer",
    "isolate-origins",
    "middle-click-autoscroll",
    "new-content-for-checkerboarded-scrolls",
    "ogg-video",
    "overlay-scrollbars",
    "pdf-brotli-decode",
    "pdf-enable-fontations",
    "pdf-ink2",
    "pdf-portfolio",
    "pdf-use-skia-renderer",
    "picture-in-picture-mute-control",
    "prefetch-activation-beacon",
    "prerender-early-document-lifecycle-update",
    "prerender-until-script",
    "prerender2",
    "prerender2-cross-origin-iframes",
    "prerender2-reuse-host",
    "preserve-download-last-modified",
    "pulseaudio-loopback-for-cast",
    "renderer-side-content-decoding",
    "root-scrollbar-follows-browser-theme",
    "route-matching",
    "rust-brotli-in-net",
    "rust-zlib-in-net",
    "rust-zlib-in-websockets",
    "smooth-scrolling",
    "strict-origin-isolation",
    "structured-dns-errors",
    "symphonia-demuxing",
    "test-third-party-cookie-phaseout",
    "throttle-main-thread-to-60hz",
    "throttle-repeated-no-damage-frames",
    "viewport-segments",
    "web-machine-learning-neural-network",
    "web-request-security-info",
    "webcrypto-pqc",
    "webrtc-suspend-inhibition",
    "webxr-incubations",
    "xslt",
});

}  // namespace

std::optional<FlagUnavailable> WhyFlagIsLocked(std::string_view id) {
  const auto protection = kProtections.find(id);
  if (protection != kProtections.end()) {
    return FlagUnavailable{.detail = std::string(protection->second),
                           .reason = FlagReason::kProtection};
  }
  if (kReviewed.contains(id)) {
    return std::nullopt;
  }
  if (kMissing.contains(id) ||
      std::ranges::any_of(kMissingPrefixes, [id](std::string_view prefix) {
        return id.starts_with(prefix);
      })) {
    return FlagUnavailable{.reason = FlagReason::kMissingPart};
  }
  return FlagUnavailable{.reason = FlagReason::kUnchecked};
}

std::vector<std::string> FeaturesNamedIn(std::string_view list) {
  std::vector<std::string> names;
  for (std::string_view feature : base::SplitStringPiece(
           list, ",", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    // `Name<Trial.Group:param/value`, each part after the name optional.
    names.emplace_back(feature.substr(0, feature.find_first_of("<.:")));
  }
  return names;
}

std::optional<std::string> WhyFlagIsRefused(
    const command_wire::EngineFlag& flag,
    uint32_t option,
    const std::optional<std::string>& text) {
  if (option >= flag.options.size()) {
    return base::StrCat({"flag ", flag.id, " has no option ",
                         base::NumberToString(option), ": it has ",
                         base::NumberToString(flag.options.size())});
  }
  if (option == 0) {
    return text ? std::optional(base::StrCat(
                      {"flag ", flag.id, " takes no text with its default"}))
                : std::nullopt;
  }
  if (flag.unavailable) {
    return base::StrCat({"flag ", flag.id, " can't be changed"});
  }
  if (text && !flag.text) {
    return base::StrCat({"flag ", flag.id, " takes no text"});
  }
  return std::nullopt;
}

}  // namespace domicile
