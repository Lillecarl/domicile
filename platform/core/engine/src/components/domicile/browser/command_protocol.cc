// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/command_protocol.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>
#include <vector>

#include "base/base64.h"
#include "base/check.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/notreached.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/browser/site_permissions.h"
#include "components/domicile/browser/site_privacy.h"
#include "components/domicile/common/command_lines.h"
#include "components/domicile/common/command_replies.h"

namespace domicile {
namespace {

// `reply` as one line, by the generated writer.
template <typename Reply>
std::string Line(const Reply& reply) {
  std::string line;
  // Replies hold only strings, finite numbers, booleans, lists and objects,
  // so a write failure is a bug.
  CHECK(base::JSONWriter::Write(command_wire::WriteLine(reply), &line));
  line.push_back('\n');
  return line;
}

// `Reply`, or why the action was not done.
template <typename Reply>
std::string DoneOr(const base::expected<void, std::string>& done) {
  return done.has_value() ? Line(Reply()) : RefusedCommand(done.error());
}

// Answers `reply` with `Reply` once `done` says the action is done, or with
// why it is not.
template <typename Reply>
CommandDone ReplyWhenDone(CommandReply reply) {
  return base::BindOnce(
      [](CommandReply reply, base::expected<void, std::string> done) {
        std::move(reply).Run(DoneOr<Reply>(done));
      },
      std::move(reply));
}

// The protocol's names for this engine's, and back. The enumerators match
// one for one, which the switches check.

mojom::WebViewPermission PermissionOf(command_wire::Permission permission) {
  switch (permission) {
    case command_wire::Permission::kCamera:
      return mojom::WebViewPermission::kCamera;
    case command_wire::Permission::kMicrophone:
      return mojom::WebViewPermission::kMicrophone;
    case command_wire::Permission::kLocation:
      return mojom::WebViewPermission::kLocation;
    case command_wire::Permission::kNotifications:
      return mojom::WebViewPermission::kNotifications;
    case command_wire::Permission::kClipboard:
      return mojom::WebViewPermission::kClipboard;
    case command_wire::Permission::kMidi:
      return mojom::WebViewPermission::kMidi;
    case command_wire::Permission::kWindowManagement:
      return mojom::WebViewPermission::kWindowManagement;
    case command_wire::Permission::kLocalFonts:
      return mojom::WebViewPermission::kLocalFonts;
    case command_wire::Permission::kIdleDetection:
      return mojom::WebViewPermission::kIdleDetection;
    case command_wire::Permission::kAutomaticDownloads:
      return mojom::WebViewPermission::kAutomaticDownloads;
  }
  NOTREACHED();
}

command_wire::Permission WirePermissionOf(mojom::WebViewPermission permission) {
  switch (permission) {
    case mojom::WebViewPermission::kCamera:
      return command_wire::Permission::kCamera;
    case mojom::WebViewPermission::kMicrophone:
      return command_wire::Permission::kMicrophone;
    case mojom::WebViewPermission::kLocation:
      return command_wire::Permission::kLocation;
    case mojom::WebViewPermission::kNotifications:
      return command_wire::Permission::kNotifications;
    case mojom::WebViewPermission::kClipboard:
      return command_wire::Permission::kClipboard;
    case mojom::WebViewPermission::kMidi:
      return command_wire::Permission::kMidi;
    case mojom::WebViewPermission::kWindowManagement:
      return command_wire::Permission::kWindowManagement;
    case mojom::WebViewPermission::kLocalFonts:
      return command_wire::Permission::kLocalFonts;
    case mojom::WebViewPermission::kIdleDetection:
      return command_wire::Permission::kIdleDetection;
    case mojom::WebViewPermission::kAutomaticDownloads:
      return command_wire::Permission::kAutomaticDownloads;
  }
  NOTREACHED();
}

// The member of `defaults` that holds `permission`'s.
std::optional<command_wire::Setting>& DefaultIn(
    command_wire::SiteSettingsDefaults& defaults,
    mojom::WebViewPermission permission) {
  switch (permission) {
    case mojom::WebViewPermission::kCamera:
      return defaults.camera;
    case mojom::WebViewPermission::kMicrophone:
      return defaults.microphone;
    case mojom::WebViewPermission::kLocation:
      return defaults.location;
    case mojom::WebViewPermission::kNotifications:
      return defaults.notifications;
    case mojom::WebViewPermission::kClipboard:
      return defaults.clipboard;
    case mojom::WebViewPermission::kMidi:
      return defaults.midi;
    case mojom::WebViewPermission::kWindowManagement:
      return defaults.window_management;
    case mojom::WebViewPermission::kLocalFonts:
      return defaults.local_fonts;
    case mojom::WebViewPermission::kIdleDetection:
      return defaults.idle_detection;
    case mojom::WebViewPermission::kAutomaticDownloads:
      return defaults.automatic_downloads;
  }
  NOTREACHED();
}

mojom::WebViewPermissionSetting SettingOf(command_wire::Setting setting) {
  switch (setting) {
    case command_wire::Setting::kAsk:
      return mojom::WebViewPermissionSetting::kAsk;
    case command_wire::Setting::kAllow:
      return mojom::WebViewPermissionSetting::kAllow;
    case command_wire::Setting::kBlock:
      return mojom::WebViewPermissionSetting::kBlock;
  }
  NOTREACHED();
}

command_wire::Setting WireSettingOf(mojom::WebViewPermissionSetting setting) {
  switch (setting) {
    case mojom::WebViewPermissionSetting::kAsk:
      return command_wire::Setting::kAsk;
    case mojom::WebViewPermissionSetting::kAllow:
      return command_wire::Setting::kAllow;
    case mojom::WebViewPermissionSetting::kBlock:
      return command_wire::Setting::kBlock;
  }
  NOTREACHED();
}

AdBlockingMode AdBlockingModeOf(command_wire::AdBlocking mode) {
  switch (mode) {
    case command_wire::AdBlocking::kStandard:
      return AdBlockingMode::kStandard;
    case command_wire::AdBlocking::kStrict:
      return AdBlockingMode::kStrict;
    case command_wire::AdBlocking::kOff:
      return AdBlockingMode::kOff;
  }
  NOTREACHED();
}

command_wire::AdBlocking WireAdBlockingOf(AdBlockingMode mode) {
  switch (mode) {
    case AdBlockingMode::kStandard:
      return command_wire::AdBlocking::kStandard;
    case AdBlockingMode::kStrict:
      return command_wire::AdBlocking::kStrict;
    case AdBlockingMode::kOff:
      return command_wire::AdBlocking::kOff;
  }
  NOTREACHED();
}

// The member of `protections`, a request's or a reply's, that holds
// `protection`.
template <typename Protections>
auto& ProtectionIn(Protections& protections, PageProtection protection) {
  switch (protection) {
    case PageProtection::kHideDeviceDetails:
      return protections.hide_device_details;
    case PageProtection::kRemoveTrackingFromLinks:
      return protections.remove_tracking_from_links;
    case PageProtection::kHideCookieBanners:
      return protections.hide_cookie_banners;
    case PageProtection::kBlockPopups:
      return protections.block_popups;
  }
  NOTREACHED();
}

mojom::AppReuse AppReuseOf(command_wire::AppReuse reuse) {
  switch (reuse) {
    case command_wire::AppReuse::kNew:
      return mojom::AppReuse::kNew;
    case command_wire::AppReuse::kFocus:
      return mojom::AppReuse::kFocus;
    case command_wire::AppReuse::kNavigate:
      return mojom::AppReuse::kNavigate;
  }
  NOTREACHED();
}

MediaDeviceKind MediaDeviceKindOf(command_wire::MediaKind kind) {
  switch (kind) {
    case command_wire::MediaKind::kCamera:
      return MediaDeviceKind::kCamera;
    case command_wire::MediaKind::kMicrophone:
      return MediaDeviceKind::kMicrophone;
  }
  NOTREACHED();
}

// `settings` as an `extensions` reply spells them. Whether it runs in
// private windows is a private browser profile's switch, which
// `browser_profiles` lists.
command_wire::ExtensionSettings WireExtensionSettingsOf(
    const ExtensionSettings& settings) {
  command_wire::ExtensionSettings wire;
  wire.file_access = settings.file_access;
  wire.user_scripts = settings.user_scripts;
  if (!settings.site_access.has_value()) {
    return wire;
  }
  switch (*settings.site_access) {
    case SiteAccess::kOnClick:
      wire.site_access = command_wire::SiteAccessMode::kOnClick;
      return wire;
    case SiteAccess::kAllSites:
      wire.site_access = command_wire::SiteAccessMode::kAllSites;
      return wire;
    case SiteAccess::kSpecificSites:
      wire.site_access = settings.sites;
      return wire;
  }
  NOTREACHED();
}

// The time `ms` milliseconds after the Unix epoch, to the nearest microsecond.
//
// A double holds a visit's fractional milliseconds only to within a fraction
// of a microsecond, and `base::Milliseconds` would truncate that to the
// microsecond before.
base::Time TimeFromWire(double ms) {
  return base::Time::UnixEpoch() + base::Microseconds(std::round(ms * 1000));
}

// Each command's answer. The generated reader has already checked each
// field's type; these check what a schema cannot say.

void Answer(const command_wire::CommandLoadShell& command,
            const CommandActions& actions,
            CommandReply reply) {
  // Requires both `root` and `module`: changing only one would serve a 404 or
  // the wrong shell.
  if (command.root.empty()) {
    std::move(reply).Run(RefusedCommand(
        "load_shell needs a \"root\": the directory the shell is served out "
        "of"));
    return;
  }
  const base::FilePath shell_root = base::FilePath::FromUTF8Unsafe(command.root);
  if (!shell_root.IsAbsolute()) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.root,
         "\" is not an absolute path. The root is resolved in the engine's "
         "process, whose working directory the sender does not know -- a "
         "relative one would serve some other directory without saying so."})));
    return;
  }
  if (command.module.empty()) {
    std::move(reply).Run(RefusedCommand(
        "load_shell needs a \"module\": the one JavaScript file a shell is, "
        "as a name under \"root\""));
    return;
  }
  // Left out is a directory.
  const ShellFiles files = command.dev_server.value_or(false)
                               ? ShellFiles::kDevServer
                               : ShellFiles::kDirectory;

  // The root and module are not checked here. `domicile load-shell` validates
  // the path first (`shell_path` in domicile-launch), and a module that fails
  // to run is refused once the page says so.
  actions.load_shell(
      shell_root, command.module, files,
      base::BindOnce(
          [](CommandReply reply, base::expected<void, std::string> loaded) {
            std::move(reply).Run(DoneOr<command_wire::ReplyLoaded>(loaded));
          },
          std::move(reply)));
}

// Replies to `run_app` once its window opened, or refuses when there was no
// shell to own it.
void AnswerOpened(CommandReply reply, bool opened) {
  std::move(reply).Run(
      opened ? Line(command_wire::ReplyOpened())
             : RefusedCommand(
                   "this engine has no shell page to open an app in"));
}

void Answer(const command_wire::CommandRunApp& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.module.empty()) {
    std::move(reply).Run(RefusedCommand(
        "run_app needs a \"module\", its entry as a name under the root"));
    return;
  }
  // Absolute for load_shell's reason. `domicile run-app` resolves the path and
  // makes it canonical, so one directory is one app.
  const base::FilePath app_root = base::FilePath::FromUTF8Unsafe(command.root);
  if (!app_root.IsAbsolute()) {
    std::move(reply).Run(RefusedCommand(
        base::StrCat({"\"", command.root, "\" is not an absolute path"})));
    return;
  }
  actions.run_app(app_root, command.module, command.fragment,
                  base::BindOnce(&AnswerOpened, std::move(reply)));
}

// `open_url`'s app window, from `app_id` and `reuse`: nothing for a browser
// window, which has neither, or why the request is refused.
base::expected<std::optional<AppLaunch>, std::string> AppLaunchOf(
    const command_wire::CommandOpenUrl& command,
    bool is_app) {
  if (!is_app) {
    if (command.app_id.has_value() || command.reuse.has_value()) {
      return base::unexpected(
          "open_url's \"app_id\" and \"reuse\" are for an app window "
          "(\"app\":true)");
    }
    return std::nullopt;
  }
  AppLaunch launch;
  launch.id = command.app_id.value_or(std::string());
  if (!command.reuse.has_value()) {
    return launch;
  }
  launch.reuse = AppReuseOf(*command.reuse);
  if (launch.reuse != mojom::AppReuse::kNew && launch.id.empty()) {
    return base::unexpected(
        "open_url's \"reuse\" needs an \"app_id\" to find the window by");
  }
  return launch;
}

// Replies to `open_url` with the window it opened or reused, or refuses when
// there was no shell to own it.
void AnswerOpenedWindow(CommandReply reply, std::optional<std::string> window) {
  if (!window.has_value()) {
    std::move(reply).Run(
        RefusedCommand("this engine has no shell page to open it in"));
    return;
  }
  std::move(reply).Run(
      Line(command_wire::ReplyOpened{.window = *std::move(window)}));
}

void Answer(const command_wire::CommandOpenUrl& command,
            const CommandActions& actions,
            CommandReply reply) {
  // Validated here so an invalid URL is refused instead of opening an empty
  // window and reporting success.
  const GURL url(command.url);
  if (!url.is_valid()) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.url, "\" is not a URL this engine can open"})));
    return;
  }
  const bool is_app = command.app.value_or(false);
  const base::expected<std::optional<AppLaunch>, std::string> launch =
      AppLaunchOf(command, is_app);
  if (!launch.has_value()) {
    std::move(reply).Run(RefusedCommand(launch.error()));
    return;
  }
  // None is the profile the site opens in.
  if (command.profile.has_value()) {
    if (command.profile->empty()) {
      std::move(reply).Run(RefusedCommand(
          "open_url's \"profile\" is the id of a browser profile"));
      return;
    }
    if (!actions.has_browser_profile(*command.profile)) {
      std::move(reply).Run(RefusedCommand(base::StrCat(
          {"the desk has no browser profile \"", *command.profile,
           "\"; the config's browser.profiles names them"})));
      return;
    }
  }
  // None is the user's.
  if (command.agent.has_value()) {
    if (command.agent->empty()) {
      std::move(reply).Run(RefusedCommand(
          "open_url's \"agent\" is an agent seat's id, such as \"agent-3\""));
      return;
    }
    if (is_app) {
      std::move(reply).Run(RefusedCommand(
          "open_url's \"agent\" is for a browser window; an app window may "
          "be the user's open one"));
      return;
    }
  }
  actions.open_url(url, *launch, command.profile.value_or(std::string()),
                   command.agent.value_or(std::string()),
                   base::BindOnce(&AnswerOpenedWindow, std::move(reply)));
}

void Answer(const command_wire::CommandBrowserWindows&,
            const CommandActions& actions,
            CommandReply reply) {
  command_wire::ReplyBrowserWindows listed;
  for (const BrowserWindowLayout& window : actions.list_browser_windows()) {
    command_wire::BrowserWindowLayout& entry = listed.windows.emplace_back();
    entry.id = window.id;
    entry.focused = window.focused;
    if (window.width > 0 && window.height > 0) {
      entry.width = base::checked_cast<uint32_t>(window.width);
      entry.height = base::checked_cast<uint32_t>(window.height);
    }
  }
  std::move(reply).Run(Line(listed));
}

void Answer(const command_wire::CommandPrivateAreas&,
            const CommandActions& actions,
            CommandReply reply) {
  actions.find_private_areas(base::BindOnce(
      [](CommandReply reply,
         base::expected<std::vector<gfx::Rect>, std::string> found) {
        if (!found.has_value()) {
          std::move(reply).Run(RefusedCommand(found.error()));
          return;
        }
        command_wire::ReplyPrivateAreas listed;
        for (const gfx::Rect& area : found.value()) {
          listed.areas.push_back({.height = area.height(),
                                  .width = area.width(),
                                  .x = area.x(),
                                  .y = area.y()});
        }
        std::move(reply).Run(Line(listed));
      },
      std::move(reply)));
}

void Answer(const command_wire::CommandSitePermissions&,
            const CommandActions& actions,
            CommandReply reply) {
  const std::optional<SitePermissionList> list =
      actions.list_site_permissions();
  if (!list) {
    std::move(reply).Run(RefusedCommand(
        "this engine has no shell, and so no profile whose site permissions "
        "to list"));
    return;
  }
  command_wire::ReplySitePermissions listed;
  for (const auto& [permission, setting] : list->defaults) {
    DefaultIn(listed.defaults, permission) = WireSettingOf(setting);
  }
  for (const StoredSitePermission& site : list->sites) {
    listed.sites.push_back(
        {.origin = site.origin.Serialize(),
         .permission = WirePermissionOf(site.permission),
         .setting = WireSettingOf(site.setting)});
  }
  std::move(reply).Run(Line(listed));
}

void Answer(const command_wire::CommandSetSitePermission& command,
            const CommandActions& actions,
            CommandReply reply) {
  const GURL site(command.origin);
  if (!site.is_valid() || !HasSitePermissions(site)) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.origin,
         "\" is not a site: only http, https and extension pages have site "
         "permissions"})));
    return;
  }
  if (!actions.set_site_permission(url::Origin::Create(site),
                                   PermissionOf(command.permission),
                                   SettingOf(command.setting))) {
    std::move(reply).Run(RefusedCommand(
        "this engine has no shell, and so no profile to store the setting "
        "in"));
    return;
  }
  std::move(reply).Run(Line(command_wire::ReplySet()));
}

std::string SitePrivacyLine(
    const std::optional<std::vector<StoredSitePrivacy>>& list) {
  if (!list) {
    return RefusedCommand(
        "this engine has no shell, and so no profiles whose sites to list");
  }
  command_wire::ReplySitePrivacy listed;
  for (const StoredSitePrivacy& site : *list) {
    command_wire::SitePrivacy& entry = listed.sites.emplace_back();
    entry.profile = site.profile;
    entry.site = site.site;
    if (site.settings.block_ads_and_trackers.has_value()) {
      entry.block_ads_and_trackers =
          WireAdBlockingOf(*site.settings.block_ads_and_trackers);
    }
    for (const auto& [protection, on] : site.settings.protections) {
      ProtectionIn(entry.protections, protection) = on;
    }
  }
  return Line(listed);
}

void Answer(const command_wire::CommandSitePrivacy&,
            const CommandActions& actions,
            CommandReply reply) {
  actions.list_site_privacy(base::BindOnce(
      [](CommandReply reply,
         std::optional<std::vector<StoredSitePrivacy>> list) {
        std::move(reply).Run(SitePrivacyLine(list));
      },
      std::move(reply)));
}

void Answer(const command_wire::CommandSetSitePrivacy& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.site.empty()) {
    std::move(reply).Run(
        RefusedCommand("set_site_privacy needs a site, not \"\""));
    return;
  }
  SitePrivacyChange change;
  if (command.block_ads_and_trackers.has_value()) {
    std::optional<AdBlockingMode>& mode =
        change.block_ads_and_trackers.emplace();
    if (command.block_ads_and_trackers->has_value()) {
      mode = AdBlockingModeOf(**command.block_ads_and_trackers);
    }
  }
  if (command.protections.has_value()) {
    for (const PageProtection protection : kPageProtections) {
      const std::optional<std::optional<bool>>& on =
          ProtectionIn(*command.protections, protection);
      if (on.has_value()) {
        change.protections.emplace_back(protection, *on);
      }
    }
  }
  if (!change.block_ads_and_trackers.has_value() &&
      change.protections.empty()) {
    std::move(reply).Run(RefusedCommand(
        "set_site_privacy needs its \"block_ads_and_trackers\" or a "
        "protection in its \"protections\", each null for the profile's"));
    return;
  }
  std::move(reply).Run(DoneOr<command_wire::ReplySet>(
      actions.set_site_privacy(command.profile, command.site, change)));
}

void Answer(const command_wire::CommandLoadUnpacked& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.directory.empty()) {
    std::move(reply).Run(RefusedCommand(
        "load_unpacked needs a \"directory\": the folder holding the "
        "extension's manifest.json"));
    return;
  }
  const base::FilePath path = base::FilePath::FromUTF8Unsafe(command.directory);
  if (!path.IsAbsolute()) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.directory,
         "\" is not an absolute path, and the engine's working directory is "
         "not the sender's"})));
    return;
  }
  actions.load_unpacked(
      path, base::BindOnce(
                [](CommandReply reply,
                   base::expected<std::string, std::string> loaded) {
                  std::move(reply).Run(
                      loaded.has_value()
                          ? Line(command_wire::ReplyLoadedUnpacked{
                                .id = loaded.value()})
                          : RefusedCommand(loaded.error()));
                },
                std::move(reply)));
}

// Whether `id` is an extension id: 32 letters from a to p.
bool IsExtensionId(std::string_view id) {
  return id.size() == 32 &&
         std::ranges::all_of(id, [](char c) { return c >= 'a' && c <= 'p'; });
}

void Answer(const command_wire::CommandUninstallExtension& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (!IsExtensionId(command.id)) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.id,
         "\" is not an extension id, which is 32 letters from a to p"})));
    return;
  }
  std::move(reply).Run(DoneOr<command_wire::ReplyUninstalled>(
      actions.uninstall_extension(command.id)));
}

void Answer(const command_wire::CommandConfigExtensions&,
            const CommandActions& actions,
            CommandReply reply) {
  std::optional<std::vector<std::string>> ids =
      actions.list_config_extensions();
  if (!ids) {
    std::move(reply).Run(RefusedCommand(
        "this engine has no shell, and so no profile whose extensions to "
        "list"));
    return;
  }
  std::move(reply).Run(
      Line(command_wire::ReplyConfigExtensions{.ids = *std::move(ids)}));
}

void Answer(const command_wire::CommandExtensions&,
            const CommandActions& actions,
            CommandReply reply) {
  const std::optional<std::vector<InstalledExtension>> extensions =
      actions.list_extensions();
  if (!extensions) {
    std::move(reply).Run(RefusedCommand(
        "this engine has no shell, and so no profile whose extensions to "
        "list"));
    return;
  }
  command_wire::ReplyExtensions listed;
  for (const InstalledExtension& extension : *extensions) {
    command_wire::InstalledExtension& entry = listed.extensions.emplace_back();
    entry.id = extension.id;
    entry.name = extension.name;
    entry.description = extension.description;
    entry.version = extension.version;
    entry.enabled = extension.enabled;
    entry.settings = WireExtensionSettingsOf(extension.settings);
    if (extension.options_url.is_valid()) {
      entry.options_url = extension.options_url.spec();
    }
    if (!extension.icon_path.empty()) {
      entry.icon_path = extension.icon_path;
    }
  }
  std::move(reply).Run(Line(listed));
}

void Answer(const command_wire::CommandSetExtensionEnabled& command,
            const CommandActions& actions,
            CommandReply reply) {
  std::move(reply).Run(
      DoneOr<command_wire::ReplySet>(actions.set_extension_enabled(
          command.id, command.enabled,
          command.profile.value_or(std::string()))));
}

void Answer(const command_wire::CommandConfigureExtension& command,
            const CommandActions& actions,
            CommandReply reply) {
  const std::optional<ExtensionSettings> settings =
      ExtensionSettingsOf(command.settings);
  if (!settings) {
    std::move(reply).Run(RefusedCommand(
        "configure_extension's \"site_access\" lists a site that is not a "
        "host, such as \"github.com\" or \"*.github.com\""));
    return;
  }
  // Private windows are a private browser profile's, whose switches say
  // which extensions run in them, so a `private` here sets nothing.
  if (*settings == ExtensionSettings()) {
    std::move(reply).Run(RefusedCommand(
        "configure_extension's \"settings\" set nothing: it takes "
        "\"file_access\", \"user_scripts\" and \"site_access\". Whether it "
        "runs in private windows is a private browser profile's switch"));
    return;
  }
  std::move(reply).Run(DoneOr<command_wire::ReplySet>(
      actions.configure_extension(command.id, *settings)));
}

std::string BrowserProfilesLine(const std::optional<BrowserProfileList>& list) {
  if (!list) {
    return RefusedCommand(
        "this engine has no shell, and so no browser profiles to list");
  }
  command_wire::ReplyBrowserProfiles listed;
  listed.default_profile = list->default_profile;
  listed.default_private_profile = list->default_private_profile;
  for (const ListedBrowserProfile& profile : list->profiles) {
    command_wire::ListedBrowserProfile& entry = listed.profiles.emplace_back();
    entry.id = profile.id;
    entry.name = profile.name;
    entry.color = profile.color;
    entry.private_ = profile.is_private;
    for (const ListedProfileExtension& extension : profile.extensions) {
      entry.extensions.push_back({.enabled = extension.enabled,
                                  .id = extension.id,
                                  .locked = extension.locked});
    }
  }
  for (const ListedBrowserSite& site : list->sites) {
    listed.sites.push_back(
        {.pinned = site.pinned, .profile = site.profile, .site = site.site});
  }
  return Line(listed);
}

void Answer(const command_wire::CommandBrowserProfiles&,
            const CommandActions& actions,
            CommandReply reply) {
  actions.list_browser_profiles(base::BindOnce(
      [](CommandReply reply, std::optional<BrowserProfileList> list) {
        std::move(reply).Run(BrowserProfilesLine(list));
      },
      std::move(reply)));
}

void Answer(const command_wire::CommandPinBrowserSite& command,
            const CommandActions& actions,
            CommandReply reply) {
  std::move(reply).Run(DoneOr<command_wire::ReplySet>(
      actions.pin_browser_site(command.site, command.profile)));
}

std::vector<command_wire::MediaDevice> WireDevicesOf(
    const std::vector<MediaDevice>& devices) {
  std::vector<command_wire::MediaDevice> wire;
  for (const MediaDevice& device : devices) {
    wire.push_back({.id = device.id, .name = device.name});
  }
  return wire;
}

std::string MediaDevicesLine(const std::optional<MediaDeviceList>& list) {
  if (!list) {
    return RefusedCommand(
        "this engine has no shell, and so no profile whose media devices to "
        "list");
  }
  command_wire::ReplyMediaDevices listed;
  listed.cameras = WireDevicesOf(list->cameras);
  listed.microphones = WireDevicesOf(list->microphones);
  return Line(listed);
}

void Answer(const command_wire::CommandMediaDevices&,
            const CommandActions& actions,
            CommandReply reply) {
  actions.list_media_devices(base::BindOnce(
      [](CommandReply reply, std::optional<MediaDeviceList> list) {
        std::move(reply).Run(MediaDevicesLine(list));
      },
      std::move(reply)));
}

void Answer(const command_wire::CommandSetMediaDevice& command,
            const CommandActions& actions,
            CommandReply reply) {
  actions.set_media_device(
      MediaDeviceKindOf(command.kind), command.id,
      ReplyWhenDone<command_wire::ReplySet>(std::move(reply)));
}

void Answer(const command_wire::CommandHistory& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.max_results < 1 ||
      !base::IsValueInRangeForNumericType<int>(command.max_results)) {
    std::move(reply).Run(RefusedCommand(
        "history's \"max_results\" is how many to list, at least 1"));
    return;
  }
  actions.search_history(
      {.text = command.text,
       .end_time = TimeFromWire(command.end_time),
       .max_results = static_cast<int>(command.max_results)},
      base::BindOnce(
          [](CommandReply reply,
             base::expected<std::vector<HistoryEntry>, std::string> found) {
            if (!found.has_value()) {
              std::move(reply).Run(RefusedCommand(found.error()));
              return;
            }
            command_wire::ReplyHistory listed;
            for (const HistoryEntry& entry : found.value()) {
              command_wire::HistoryItem& item = listed.items.emplace_back();
              item.url = entry.url.spec();
              item.title = entry.title;
              if (!entry.favicon_png.empty()) {
                item.favicon =
                    base::StrCat({"data:image/png;base64,",
                                  base::Base64Encode(entry.favicon_png)});
              }
            }
            std::move(reply).Run(Line(listed));
          },
          std::move(reply)));
}

void Answer(const command_wire::CommandVisits& command,
            const CommandActions& actions,
            CommandReply reply) {
  const GURL page(command.url);
  if (!page.is_valid()) {
    std::move(reply).Run(
        RefusedCommand(base::StrCat({"\"", command.url, "\" is not a URL"})));
    return;
  }
  actions.list_visits(
      page,
      base::BindOnce(
          [](CommandReply reply,
             base::expected<std::vector<base::Time>, std::string> found) {
            if (!found.has_value()) {
              std::move(reply).Run(RefusedCommand(found.error()));
              return;
            }
            command_wire::ReplyVisits listed;
            for (const base::Time& visit : found.value()) {
              listed.times.push_back(visit.InMillisecondsFSinceUnixEpoch());
            }
            std::move(reply).Run(Line(listed));
          },
          std::move(reply)));
}

void Answer(const command_wire::CommandDeleteHistory& command,
            const CommandActions& actions,
            CommandReply reply) {
  std::vector<base::Time> times;
  for (const double ms : command.visits) {
    times.push_back(TimeFromWire(ms));
  }
  actions.delete_visits(
      times, ReplyWhenDone<command_wire::ReplyDeleted>(std::move(reply)));
}

std::optional<BrowsingDataKind> BrowsingDataKindNamed(std::string_view name) {
  static constexpr std::pair<std::string_view, BrowsingDataKind> kNames[] = {
      {"cache", BrowsingDataKind::kCache},
      {"cacheStorage", BrowsingDataKind::kCacheStorage},
      {"cookies", BrowsingDataKind::kCookies},
      {"downloads", BrowsingDataKind::kDownloads},
      {"fileSystems", BrowsingDataKind::kFileSystems},
      {"formData", BrowsingDataKind::kFormData},
      {"history", BrowsingDataKind::kHistory},
      {"indexedDB", BrowsingDataKind::kIndexedDB},
      {"localStorage", BrowsingDataKind::kLocalStorage},
      {"passwords", BrowsingDataKind::kPasswords},
      {"serviceWorkers", BrowsingDataKind::kServiceWorkers},
      {"webSQL", BrowsingDataKind::kWebSQL},
  };
  for (const auto& [kind_name, kind] : kNames) {
    if (kind_name == name) {
      return kind;
    }
  }
  return std::nullopt;
}

// Whether `kind` is kept per site, and so can be cleared for some sites only.
// The rest are kept per visit or per form.
bool IsKeptPerSite(BrowsingDataKind kind) {
  switch (kind) {
    case BrowsingDataKind::kCache:
    case BrowsingDataKind::kCacheStorage:
    case BrowsingDataKind::kCookies:
    case BrowsingDataKind::kFileSystems:
    case BrowsingDataKind::kIndexedDB:
    case BrowsingDataKind::kLocalStorage:
    case BrowsingDataKind::kServiceWorkers:
    case BrowsingDataKind::kWebSQL:
      return true;
    case BrowsingDataKind::kDownloads:
    case BrowsingDataKind::kFormData:
    case BrowsingDataKind::kHistory:
    case BrowsingDataKind::kPasswords:
      return false;
  }
}

// What a `clear_browsing_data` request clears, or why it cannot be cleared.
base::expected<BrowsingDataClearing, std::string> ClearingOf(
    const command_wire::CommandClearBrowsingData& command) {
  BrowsingDataClearing clearing;
  // 0 is all time, as for `chrome.browsingData`.
  clearing.since =
      command.since == 0 ? base::Time() : TimeFromWire(command.since);
  for (const std::string& name : command.types) {
    const std::optional<BrowsingDataKind> kind = BrowsingDataKindNamed(name);
    if (!kind) {
      return base::unexpected(base::StrCat(
          {"\"", name,
           "\" is not a type of browsing data; they are \"cache\", "
           "\"cacheStorage\", \"cookies\", \"downloads\", \"fileSystems\", "
           "\"formData\", \"history\", \"indexedDB\", \"localStorage\", "
           "\"passwords\", \"serviceWorkers\" and \"webSQL\""}));
    }
    clearing.kinds.push_back(*kind);
  }

  // Without it, every site's data is cleared.
  if (!command.origins.has_value()) {
    return clearing;
  }
  if (command.origins->empty()) {
    return base::unexpected(
        "clear_browsing_data's \"origins\" lists the sites to clear; leave it "
        "out to clear every site");
  }
  for (const std::string& spec : *command.origins) {
    const url::Origin site = url::Origin::Create(GURL(spec));
    if (site.opaque()) {
      return base::unexpected(
          base::StrCat({"\"", spec, "\" is not a site's origin"}));
    }
    clearing.origins.push_back(site);
  }
  for (const BrowsingDataKind kind : clearing.kinds) {
    if (!IsKeptPerSite(kind)) {
      return base::unexpected(
          "\"origins\" clears only data kept per site, which \"downloads\", "
          "\"formData\", \"history\" and \"passwords\" are not");
    }
  }
  return clearing;
}

void Answer(const command_wire::CommandClearBrowsingData& command,
            const CommandActions& actions,
            CommandReply reply) {
  const base::expected<BrowsingDataClearing, std::string> clearing =
      ClearingOf(command);
  if (!clearing.has_value()) {
    std::move(reply).Run(RefusedCommand(clearing.error()));
    return;
  }
  actions.clear_browsing_data(
      clearing.value(),
      ReplyWhenDone<command_wire::ReplyCleared>(std::move(reply)));
}

void Answer(const command_wire::CommandSiteData&,
            const CommandActions& actions,
            CommandReply reply) {
  actions.list_site_data(base::BindOnce(
      [](CommandReply reply,
         base::expected<std::vector<StoredSiteData>, std::string> found) {
        if (!found.has_value()) {
          std::move(reply).Run(RefusedCommand(found.error()));
          return;
        }
        command_wire::ReplySiteData listed;
        for (const StoredSiteData& stored : found.value()) {
          // A double: a site can store more bytes than an int holds.
          listed.sites.push_back(
              {.bytes = static_cast<double>(stored.bytes),
               .cookies = base::checked_cast<uint32_t>(stored.cookies),
               .host = stored.host});
        }
        std::move(reply).Run(Line(listed));
      },
      std::move(reply)));
}

void Answer(const command_wire::CommandClearSiteData& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.host.empty()) {
    std::move(reply).Run(RefusedCommand(
        "clear_site_data needs a \"host\": the site whose data to clear, as "
        "site_data names it"));
    return;
  }
  actions.clear_site_data(
      command.host,
      ReplyWhenDone<command_wire::ReplyCleared>(std::move(reply)));
}

void Answer(const command_wire::CommandDisableWhileTyping& command,
            const CommandActions& actions,
            CommandReply reply) {
  const base::expected<bool, std::string> rests =
      actions.disable_while_typing(command.enabled);
  std::move(reply).Run(
      rests.has_value()
          ? Line(command_wire::ReplyDisableWhileTyping{.enabled = *rests})
          : RefusedCommand(rests.error()));
}

void Answer(const command_wire::CommandSetLogLevels& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.min_level < logging::LOGGING_VERBOSE ||
      command.min_level > logging::LOGGING_FATAL) {
    std::move(reply).Run(RefusedCommand(
        "set_log_levels takes a \"min_level\" from -1 (VERBOSE) to 3 "
        "(FATAL)"));
    return;
  }
  actions.set_log_levels(command.min_level, command.vmodule);
  std::move(reply).Run(Line(command_wire::ReplySet()));
}

void Answer(const command_wire::CommandDevtools& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.window.empty()) {
    std::move(reply).Run(RefusedCommand(
        "devtools needs a \"window\": the id of the browser window to send "
        "to"));
    return;
  }
  if (command.agent.has_value() && command.agent->empty()) {
    std::move(reply).Run(RefusedCommand(
        "devtools's \"agent\" is the agent seat it is sent for, such as "
        "\"agent-3\", or left out"));
    return;
  }
  if (!std::ranges::contains(kDevToolsMethods, command.method)) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", command.method, "\" is not a method agents get; devtools sends ",
         base::JoinString(kDevToolsMethods, ", ")})));
    return;
  }
  if (command.params.has_value() && !command.params->is_dict()) {
    std::move(reply).Run(
        RefusedCommand("devtools's \"params\" is an object, or left out"));
    return;
  }
  base::DictValue params = command.params.has_value()
                               ? command.params->GetDict().Clone()
                               : base::DictValue();
  if (command.method == "Page.navigate") {
    const std::string* url = params.FindString("url");
    if (url == nullptr || !GURL(*url).SchemeIsHTTPOrHTTPS()) {
      std::move(reply).Run(RefusedCommand(
          "Page.navigate takes a \"url\" that is an http or https address"));
      return;
    }
  }
  // A gesture would let the script open a file chooser that no agent's
  // press marked as its own, which would go to the user's shell.
  if (command.method == "Runtime.evaluate" &&
      params.FindBool("userGesture").value_or(false)) {
    std::move(reply).Run(RefusedCommand(
        "Runtime.evaluate runs without a user gesture: leave out "
        "\"userGesture\""));
    return;
  }
  actions.send_devtools(
      command.window, command.agent, command.method, std::move(params),
      base::BindOnce(
          [](CommandReply reply,
             base::expected<base::DictValue, std::string> answered) {
            if (!answered.has_value()) {
              std::move(reply).Run(RefusedCommand(answered.error()));
              return;
            }
            std::move(reply).Run(Line(command_wire::ReplyDevtools{
                .result = base::Value(std::move(answered.value()))}));
          },
          std::move(reply)));
}

void Answer(const command_wire::CommandOpenDevtools& command,
            const CommandActions& actions,
            CommandReply reply) {
  if (command.window.empty()) {
    std::move(reply).Run(RefusedCommand(
        "open_devtools needs a \"window\": the id of the browser window to "
        "inspect, or \"shell\""));
    return;
  }
  actions.open_devtools(
      command.window,
      base::BindOnce(
          [](CommandReply reply,
             base::expected<std::string, std::string> opened) {
            if (!opened.has_value()) {
              std::move(reply).Run(RefusedCommand(opened.error()));
              return;
            }
            std::move(reply).Run(
                Line(command_wire::ReplyOpened{.window = *std::move(opened)}));
          },
          std::move(reply)));
}

}  // namespace

bool GivesUserActivation(std::string_view method,
                         const base::DictValue& params) {
  if (method == "Input.synthesizeTapGesture" ||
      method == "Input.synthesizeScrollGesture") {
    return true;
  }
  const std::string* type = params.FindString("type");
  if (type == nullptr) {
    return false;
  }
  return (method == "Input.dispatchMouseEvent" && *type == "mousePressed") ||
         (method == "Input.dispatchKeyEvent" &&
          (*type == "keyDown" || *type == "rawKeyDown"));
}

ListedBrowserProfile::ListedBrowserProfile() = default;
ListedBrowserProfile::ListedBrowserProfile(const ListedBrowserProfile&) =
    default;
ListedBrowserProfile& ListedBrowserProfile::operator=(
    const ListedBrowserProfile&) = default;
ListedBrowserProfile::~ListedBrowserProfile() = default;

BrowserProfileList::BrowserProfileList() = default;
BrowserProfileList::BrowserProfileList(const BrowserProfileList&) = default;
BrowserProfileList& BrowserProfileList::operator=(const BrowserProfileList&) =
    default;
BrowserProfileList::~BrowserProfileList() = default;

SitePermissionList::SitePermissionList() = default;
SitePermissionList::SitePermissionList(const SitePermissionList&) = default;
SitePermissionList& SitePermissionList::operator=(const SitePermissionList&) =
    default;
SitePermissionList::~SitePermissionList() = default;

InstalledExtension::InstalledExtension() = default;
InstalledExtension::InstalledExtension(const InstalledExtension&) = default;
InstalledExtension& InstalledExtension::operator=(const InstalledExtension&) =
    default;
InstalledExtension::~InstalledExtension() = default;

MediaDeviceList::MediaDeviceList() = default;
MediaDeviceList::MediaDeviceList(const MediaDeviceList&) = default;
MediaDeviceList& MediaDeviceList::operator=(const MediaDeviceList&) = default;
MediaDeviceList::~MediaDeviceList() = default;

HistoryEntry::HistoryEntry() = default;
HistoryEntry::HistoryEntry(const HistoryEntry&) = default;
HistoryEntry& HistoryEntry::operator=(const HistoryEntry&) = default;
HistoryEntry::~HistoryEntry() = default;

BrowsingDataClearing::BrowsingDataClearing() = default;
BrowsingDataClearing::BrowsingDataClearing(const BrowsingDataClearing&) =
    default;
BrowsingDataClearing& BrowsingDataClearing::operator=(
    const BrowsingDataClearing&) = default;
BrowsingDataClearing::~BrowsingDataClearing() = default;

SitePrivacyChange::SitePrivacyChange() = default;
SitePrivacyChange::SitePrivacyChange(const SitePrivacyChange&) = default;
SitePrivacyChange& SitePrivacyChange::operator=(const SitePrivacyChange&) =
    default;
SitePrivacyChange::~SitePrivacyChange() = default;

std::string RefusedCommand(std::string_view why) {
  return Line(command_wire::ReplyRefused{.why = std::string(why)});
}

void AnswerCommand(std::string_view line,
                   const CommandActions& actions,
                   CommandReply reply) {
  const std::optional<base::DictValue> request =
      base::JSONReader::ReadDict(line, base::JSON_PARSE_RFC);
  if (!request) {
    std::move(reply).Run(RefusedCommand(
        "a command is one JSON object on one line, and this is not one"));
    return;
  }

  // Check the version before `type`: an unknown version means the rest of the
  // request cannot be trusted either.
  const std::optional<int> version = request->FindInt("version");
  if (version != kCommandVersion) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"this engine speaks version ", base::NumberToString(kCommandVersion),
         " of the command protocol and the request says ",
         version ? base::NumberToString(*version) : std::string("nothing"),
         ". The supervisor and the engine are published separately, so this "
         "is two different releases talking rather than a typo: "
         "platform/core/engine/engine-release.nix is which engine this "
         "desktop is running."})));
    return;
  }

  const std::string* type = request->FindString("type");
  if (type == nullptr) {
    std::move(reply).Run(RefusedCommand("a command needs a \"type\""));
    return;
  }
  if (!command_wire::ReadsCommand(*type)) {
    std::move(reply).Run(RefusedCommand(base::StrCat(
        {"\"", *type,
         "\" is not a command this engine knows. Its commands are "
         "domicile-launch's `Command` (src/command.rs) at this engine's "
         "release."})));
    return;
  }
  base::expected<command_wire::Command, std::string> command =
      command_wire::ReadCommand(*request);
  if (!command.has_value()) {
    std::move(reply).Run(
        RefusedCommand(base::StrCat({*type, ": ", command.error()})));
    return;
  }
  std::visit(
      [&](const auto& read) { Answer(read, actions, std::move(reply)); },
      *command);
}

}  // namespace domicile
