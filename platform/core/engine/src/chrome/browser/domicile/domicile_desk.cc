// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_desk.h"

#include <memory>
#include <optional>

#include "base/check.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "chrome/browser/domicile/domicile_agent_input.h"
#include "chrome/browser/domicile/domicile_browser_profiles.h"
#include "chrome/browser/domicile/domicile_browser_windows.h"
#include "chrome/browser/domicile/domicile_chrome_dialogs.h"
#include "chrome/browser/domicile/domicile_desk_focus.h"
#include "chrome/browser/domicile/domicile_desk_functions.h"
#include "chrome/browser/domicile/domicile_device_chooser.h"
#include "chrome/browser/domicile/domicile_devtools.h"
#include "chrome/browser/domicile/domicile_electron_socket.h"
#include "chrome/browser/domicile/domicile_extension_menus.h"
#include "chrome/browser/domicile/domicile_external_apps.h"
#include "chrome/browser/domicile/domicile_permissions.h"
#include "chrome/browser/domicile/domicile_printing.h"
#include "chrome/browser/domicile/domicile_prompts.h"
#include "chrome/browser/domicile/domicile_sign_in.h"
#include "chrome/browser/domicile/domicile_spellcheck.h"
#include "chrome/browser/domicile/domicile_window_controller.h"
#include "chrome/browser/extensions/domicile_desk_hooks.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/common/extensions/api/tabs.h"
#include "components/domicile/browser/accessibility_status.h"
#include "components/domicile/browser/session_bus_hold.h"
#include "components/domicile/browser/web_view_guest.h"
#include "content/public/browser/browser_accessibility_state.h"
#include "content/public/browser/scoped_accessibility_mode.h"
#include "content/public/browser/web_contents.h"
#include "ui/accessibility/ax_mode.h"
#include "ui/accessibility/platform/ax_platform_node_auralinux.h"

namespace domicile {
namespace {

// Answers Chrome's tab lookups through domicile_desk_hooks.h.
class DeskHooks final : public extensions::domicile_desk::Desk {
 public:
  extensions::WindowController* WindowFor(
      content::BrowserContext* context) override {
    return DomicileWindowController::Find(context);
  }

  extensions::WindowController* CurrentWindowFor(
      content::BrowserContext* context,
      bool include_private) override {
    DomicileWindowController* desk =
        DomicileWindowController::LastFocusedDesk(context, include_private);
    return desk == nullptr ? nullptr : &desk->CurrentWindow();
  }

  bool FindTab(int tab_id,
               content::BrowserContext* context,
               extensions::WindowController** window,
               content::WebContents** contents,
               int* index) override {
    DomicileWindowController* desk = DomicileWindowController::Find(context);
    DomicileWindowController* found =
        desk == nullptr ? nullptr : desk->WindowWithTab(tab_id);
    if (found == nullptr) {
      return false;
    }
    content::WebContents* tab = found->TabWithId(tab_id);
    if (window != nullptr) {
      *window = found;
    }
    if (contents != nullptr) {
      *contents = tab;
    }
    if (index != nullptr) {
      *index = found->IndexOf(*tab);
    }
    return true;
  }

  // CreateTabObject finds no tab strip for a guest, so it reports index -1,
  // inactive and ungrouped. Fill them in from the guest's window.
  void AmendTab(content::WebContents& contents,
                extensions::api::tabs::Tab& tab) override {
    DomicileWindowController* desk =
        DomicileWindowController::Find(contents.GetBrowserContext());
    DomicileWindowController* window =
        desk == nullptr ? nullptr : desk->WindowOf(contents);
    if (window != nullptr) {
      const bool active = window->IsActive(contents);
      tab.index = window->IndexOf(contents);
      tab.active = active;
      tab.selected = active;
      tab.highlighted = active;
      tab.group_id = window->GroupOf(contents);
    }
  }

  void ForEachTab(const base::RepeatingCallback<void(content::WebContents*)>&
                      callback) override {
    for (DomicileWindowController* window : DomicileWindowController::All()) {
      for (int i = 0; i < window->GetTabCount(); ++i) {
        callback.Run(window->GetWebContentsAt(i));
      }
    }
  }
};

// Joins the accessibility bus, unless the engine is on it already or the
// environment turns accessibility off. ATK keeps the application it first asks
// for, so before there is one this does nothing: making it joins the bus too.
void JoinAccessibilityBus() {
  if (ui::AXPlatformNodeAuraLinux::application() != nullptr) {
    ui::AXPlatformNodeAuraLinux::StaticInitialize();
  }
}

// Builds the pages' accessibility trees while Orca runs. Chromium alone waits
// until a client asks about an element, and Orca asks only about the window it
// takes for the active one: with an app's window there, it never heard that the
// focus moved to the shell.
void ReadPagesForOrca(bool running) {
  static base::NoDestructor<std::unique_ptr<content::ScopedAccessibilityMode>>
      mode;
  if (!running) {
    mode->reset();
  } else if (!*mode) {
    *mode = content::BrowserAccessibilityState::GetInstance()
                ->CreateScopedModeForProcess(ui::kAXModeComplete |
                                             ui::AXMode::kScreenReader |
                                             ui::AXMode::kFromPlatform);
  }
}

}  // namespace

void StartDesk(Profile* profile) {
  // Process-wide setup, once. By PostProfileInit, Chrome's own functions are
  // registered, so these replace them rather than being replaced.
  static const bool installed = [] {
    static base::NoDestructor<DeskHooks> hooks;
    extensions::domicile_desk::Install(*hooks);
    RegisterDeskFunctions();
    // Before a key reads GNOME's settings: the desktop outlives its session
    // bus.
    KeepSessionBus();
    // A screen reader that starts after the desktop.
    WatchAccessibilityStatus(base::BindRepeating(&JoinAccessibilityBus));
    WatchOrca(base::BindRepeating(&ReadPagesForOrca));
    // Browser windows: tabs opened by guests and shown by <webview window>.
    StartBrowserWindows();
    // Browser profiles, which the compositor names on the control channel.
    StartBrowserProfiles();
    // The desk's lock, which a shell page's focus owner enforces for pages.
    StartDeskFocus();
    // Electron apps, whose windows are browser windows.
    StartElectronSocket();
    // DevTools for the context menu's "inspect" and <webview>.inspect().
    WebViewGuest::SetInspect(base::BindRepeating(&OpenDevTools));
    // The system print dialog for <webview>.print().
    WebViewGuest::SetPrint(base::BindRepeating(&PrintPage));
    // The config's spell checking, and the context menu's "Add to
    // dictionary".
    StartSpellcheck();
    // Agents' own pointers and keyboards in the browser's pages.
    StartAgentInput();
    // The extension items of the shell's context menus.
    UseChromeForGuestExtensionMenus();
    // Camera and microphone requests, asked through the shell's prompt.
    UseChromeForGuestMedia();
    // WebHID, WebUSB and Web Serial choosers, drawn by the shell.
    UseTheShellForDeviceChoosers();
    // Links for applications, asked about by the shell.
    UseTheShellForExternalApps();
    // Sign-ins sites and proxies ask for, asked by the shell.
    UseTheShellForSignIns();
    // File access, certificates, Bluetooth pairing and extension prompts,
    // asked by the shell.
    UseTheShellForPrompts();
    // Any Chrome dialog left fails closed, and Chrome's payment and account
    // sheets are off.
    RefuseChromeDialogs();
    return true;
  }();
  CHECK(installed);

  PrintWithTheSystemDialog(*profile);
  DomicileWindowController::For(profile);
}

void AddToDesk(content::WebContents& guest, std::optional<int> window_id) {
  DomicileWindowController& desk = DomicileWindowController::For(
      Profile::FromBrowserContext(guest.GetBrowserContext()));
  WebViewGuest* web_view = WebViewGuest::FromWebContents(&guest);
  CHECK(web_view);
  const std::optional<int> popup_window = web_view->popup_window();
  if (!popup_window.has_value()) {
    DomicileWindowController* window =
        window_id.has_value() ? desk.WindowWithId(*window_id) : nullptr;
    (window == nullptr ? desk.NewTabWindow() : *window).Add(guest);
    return;
  }
  // A browser window opened as a popup window's tab. If the popup is no
  // longer waiting (windows.remove ran first), the guest joins the desk's
  // window instead.
  DomicileWindowController* popup = desk.PopupAwaitingTab(*popup_window);
  if (popup == nullptr) {
    LOG(WARNING) << "domicile: a <webview> named popup window " << *popup_window
                 << ", which is not waiting for a tab; it is a tab of the "
                    "desk.";
    desk.Add(guest);
    return;
  }
  LOG(INFO) << "domicile: a <webview> is the tab of popup window "
            << *popup_window << ".";
  popup->Add(guest);
}

content::WebContents* ActiveDeskTab(content::BrowserContext* context,
                                    bool include_private) {
  DomicileWindowController* focused =
      DomicileWindowController::LastFocusedDesk(context,
                                                /*include_private=*/true);
  const bool hidden =
      !include_private && focused != DomicileWindowController::Find(context);
  if (focused == nullptr || hidden) {
    return nullptr;
  }
  return focused->CurrentWindow().GetActiveTab();
}

std::optional<int> ExtensionWindowOf(content::WebContents& tab) {
  DomicileWindowController* desk =
      DomicileWindowController::Find(tab.GetBrowserContext());
  DomicileWindowController* window =
      desk == nullptr ? nullptr : desk->WindowOf(tab);
  return window == nullptr || window->IsDesk() || window->IsPopup()
             ? std::nullopt
             : std::optional(window->GetWindowId());
}

bool AddDeskObserver(content::BrowserContext* context, DeskObserver* observer) {
  DomicileWindowController* desk = DomicileWindowController::Find(context);
  if (desk == nullptr) {
    return false;
  }
  desk->AddObserver(observer);
  return true;
}

void RemoveDeskObserver(content::BrowserContext* context,
                        DeskObserver* observer) {
  DomicileWindowController* desk = DomicileWindowController::Find(context);
  if (desk != nullptr) {
    desk->RemoveObserver(observer);
  }
}

}  // namespace domicile
