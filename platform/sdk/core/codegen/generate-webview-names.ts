// Writes the engine's copies of the `<webview>` element's closed sets of names
// from the SDK's lists in `src/webview-element.ts`: the mojom enums that carry
// them, `web_view_names.mojom`, and their codecs, `web_view_names.h` (see
// `webview-names.ts`).
//
//   bun run generate                                    # in platform/sdk/core
//   bun codegen/generate-webview-names.ts <directory>   # each file into it
//
// `bun run generate` runs it from `generate-wire.ts`, since these enums cross
// the engine's own wire.
//
// `tests/test-wire-schemas-match-the-protocol.sh` checks the files are
// current.

import { writeFileSync } from "node:fs";
import path from "node:path";

import {
  WEBVIEW_AD_BLOCKING_MODES,
  WEBVIEW_AD_BLOCKING_SET_FOR,
  WEBVIEW_CONTEXT_MENU_ACTIONS,
  WEBVIEW_DIALOG_TYPES,
  WEBVIEW_FILE_CHOOSER_MODES,
  WEBVIEW_IDENTITY_FIELDS,
  WEBVIEW_IDENTITY_PURPOSES,
  WEBVIEW_IDENTITY_STEPS,
  WEBVIEW_MEDIA_DEVICE_KINDS,
  WEBVIEW_MEDIA_TYPES,
  WEBVIEW_PAGE_FAILURES,
  WEBVIEW_PERMISSION_SETTINGS,
  WEBVIEW_PERMISSIONS,
  WEBVIEW_PICKER_KINDS,
  WEBVIEW_POPUP_BLOCK_REASONS,
  WEBVIEW_PRIVACY_PROTECTIONS,
  WEBVIEW_PROMPT_KINDS,
  WEBVIEW_RENDER_PROCESS_GONE_REASONS,
  WEBVIEW_SECURITY_LEVELS,
} from "../src/webview-element";
import type { WebViewNames } from "./webview-names";
import { cppNames, mojomNames } from "./webview-names";

const ROOT = path.resolve(import.meta.dir, "../../../..");
const ENGINE = "platform/core/engine/src/components/domicile";

const LISTS: readonly WebViewNames[] = [
  {
    about:
      "The guest's security level from security_state::GetSecurityLevel, as Chrome's omnibox lock uses.\n\nA separate enum so a new Chromium level fails to compile in the mapping switch in web_view_guest.cc.",
    docs: {
      dangerous:
        "A serious problem: a certificate that failed to validate, active mixed content, an HTTPS connection that failed.",
      neutral:
        "No claim either way: about:blank, a file, an error page, or a non-network scheme.",
      secure:
        "HTTPS with a valid certificate and nothing on the page that weakens it.",
      warning:
        'The browser would show a "Not secure" warning: plain HTTP, or an HTTPS page it considers insecure.',
    },
    list: "WEBVIEW_SECURITY_LEVELS",
    mojom: "WebViewSecurity",
    names: WEBVIEW_SECURITY_LEVELS,
  },
  {
    about:
      "Whether the guest's page has a renderer, and if not, why it went away. Named after Electron's `render-process-gone` reasons.\n\nA separate enum from base::TerminationStatus so a new Chromium status fails to compile in RenderProcessOf (components/domicile/browser/render_process.h).",
    docs: {
      "abnormal-exit": "It exited with a nonzero status.",
      "clean-exit": "It exited with status 0.",
      crashed: "A signal such as SIGSEGV or SIGABRT ended it.",
      killed: "A signal such as SIGKILL or SIGTERM ended it.",
      "launch-failed": "It never started.",
      "memory-eviction": "The browser ended it to free memory.",
      oom: "It ran out of memory.",
    },
    list: "WEBVIEW_RENDER_PROCESS_GONE_REASONS",
    mojom: "WebViewRenderProcess",
    names: WEBVIEW_RENDER_PROCESS_GONE_REASONS,
    unnamed: "kRunning",
  },
  {
    about:
      "Why the page in a <webview> failed to load. The engine draws no error or warning page for it: the page is left blank and the shell draws one.",
    docs: {
      certificate:
        "The site's certificate is not trusted, as Chrome's \"Your connection is not private\" page says.",
      http: "The server answered `http_status` with nothing to show.",
      network:
        "The page could not be reached: no network, no such host, refused, timed out, or blocked. `error` says which.",
      warning:
        "Chrome warned before loading it: Safe Browsing, a lookalike address, or a site with no secure connection under HTTPS-First.",
    },
    list: "WEBVIEW_PAGE_FAILURES",
    mojom: "WebViewPageFailureKind",
    names: WEBVIEW_PAGE_FAILURES,
  },
  {
    about:
      "What a page in a <webview> needs picked.\n\nBlink's five modes reduced to four: folder upload and folder open look the same to the user.",
    docs: {
      open: "One existing file.",
      "open-folder": "One existing directory.",
      "open-multiple": "One or more existing files.",
      save: "One path to write, which need not exist.",
    },
    list: "WEBVIEW_FILE_CHOOSER_MODES",
    mojom: "WebViewFileChooserMode",
    names: WEBVIEW_FILE_CHOOSER_MODES,
  },
  {
    about: "What a shell's context menu can ask the browser to do.",
    docs: {
      "add-to-dictionary":
        "Add the misspelled word to the profile's own dictionary, so it is no longer underlined anywhere.",
      "copy-image": "Copy the image's pixels.",
      "copy-link-address":
        "Copy the link's address, or save the link. A save asks the shell where.",
      "copy-media-address":
        "Copy the image, video or audio address, or save the file.",
      inspect:
        "Open DevTools on the element under the click. See WebViewGuest.Inspect.",
      "picture-in-picture":
        "Put the video into picture-in-picture, or take it out when it is in.",
      undo: "Blink's edit commands, on the focused frame.",
    },
    list: "WEBVIEW_CONTEXT_MENU_ACTIONS",
    mojom: "WebViewContextMenuAction",
    names: WEBVIEW_CONTEXT_MENU_ACTIONS,
  },
  {
    about: "The kind of element under a context menu's click.",
    list: "WEBVIEW_MEDIA_TYPES",
    mojom: "WebViewMediaType",
    names: WEBVIEW_MEDIA_TYPES,
  },
  {
    about:
      "How a page's requests are checked for ads and trackers. See docs/architecture/AD-BLOCKING.md.",
    docs: {
      standard: "Other sites' ads and trackers.",
      strict: "The site's own too.",
    },
    list: "WEBVIEW_AD_BLOCKING_MODES",
    mojom: "WebViewAdBlocking",
    names: WEBVIEW_AD_BLOCKING_MODES,
  },
  {
    about: "Where a page's ad blocking comes from.",
    docs: {
      profile: "Its profile's, from the config.",
      site: "Its site's, kept in the profile (SetAdBlockingForSite).",
      window: "Its window's, until the window closes (SetAdBlockingForWindow).",
    },
    list: "WEBVIEW_AD_BLOCKING_SET_FOR",
    mojom: "WebViewAdBlockingSetFor",
    names: WEBVIEW_AD_BLOCKING_SET_FOR,
  },
  {
    about:
      "The protections a shield turns on and off one by one, beside ad blocking. domicile::PageProtection's.",
    list: "WEBVIEW_PRIVACY_PROTECTIONS",
    mojom: "WebViewProtection",
    names: WEBVIEW_PRIVACY_PROTECTIONS,
  },
  {
    about:
      "Why popup blocking stopped what a page did. domicile::BlockedPopup::Reason's.",
    list: "WEBVIEW_POPUP_BLOCK_REASONS",
    mojom: "WebViewPopupBlockReason",
    names: WEBVIEW_POPUP_BLOCK_REASONS,
  },
  {
    about:
      "A permission a site asks for, and the shell shows in its site permissions.\n\nChrome's permission types reduced to the ones a shell offers. A request for any other type is ignored, as before the shell could answer: the page sees no grant and nothing is stored.",
    docs: {
      "automatic-downloads":
        "Downloading several files without a click for each.",
      camera: "getUserMedia's video.",
      clipboard: "Reading the clipboard.",
      "idle-detection": "The Idle Detection API.",
      "local-fonts": "The Local Font Access API: `queryLocalFonts()`.",
      location: "The Geolocation API.",
      microphone: "getUserMedia's audio.",
      midi: "Web MIDI with system exclusive messages.",
      "window-management":
        "The Window Management API: the screens' details, and placing windows on them.",
    },
    list: "WEBVIEW_PERMISSIONS",
    mojom: "WebViewPermission",
    names: WEBVIEW_PERMISSIONS,
  },
  {
    about:
      "What a PromptRequested asks. Each is a question Chrome would ask with a dialog of its own, drawn on the shell's window. See //chrome/browser/domicile/domicile_prompts.h.",
    docs: {
      "bluetooth-confirm":
        "Pair with the Bluetooth device `subject`. `pin`, when not empty, must match the one the device shows.",
      "bluetooth-pin":
        "The Bluetooth device `subject` needs a PIN to pair; `text` is it.",
      "client-certificate":
        'The site asks for a certificate to sign in with. `details` are the certificates, each "name\\nissuer"; `choice` is the one picked. Dismiss continues without one.',
      "extension-install":
        "Add the extension `subject`, with the permissions in `details`.",
      "extension-permissions":
        "The extension `subject` asks for more permissions, listed in `details`.",
      "extension-re-enable":
        "Turn the extension `subject` back on, with the permissions in `details`.",
      "file-dangerous":
        "The site would save the file named `subject`, which Safe Browsing calls dangerous; `details` holds its full path. Accept saves anyway; dismiss does not.",
      "file-edit":
        "Let the site edit (save changes to) the file or folder named `subject`; `details` holds its full path. Accept allows.",
      "file-restricted":
        "The site picked a folder that holds system files, which it may not open. Accept picks another; dismiss gives up.",
      "file-view":
        "Let the site view the file or folder named `subject`; `details` holds its full path. Accept allows.",
      "resend-form":
        "Reloading would send the page's form again. Accept resends; dismiss keeps the page as it is.",
      unresponsive:
        "The page stopped responding. Accept ends it (the page then shows as crashed); dismiss waits for it. Withdrawn when it responds again.",
    },
    list: "WEBVIEW_PROMPT_KINDS",
    mojom: "WebViewPromptKind",
    names: WEBVIEW_PROMPT_KINDS,
  },
  {
    about:
      "What a page's form control asks the shell to pick. The engine draws no picker of its own for these: the shell does.",
    docs: {
      color: '`<input type="color">`. The value is "#rrggbb".',
      date: '`<input type="date">`, "time", "datetime-local", "month" and "week". The value is the input\'s, in its HTML format: "2026-11-06", "13:45", "2026-11-06T13:45", "2026-11" and "2026-W45".',
      list: "A text input's `<datalist>`. The value is the typed text; the answer is one of `options`' values.",
    },
    list: "WEBVIEW_PICKER_KINDS",
    mojom: "WebViewPickerKind",
    names: WEBVIEW_PICKER_KINDS,
  },
  {
    about:
      'What an IdentityRequested shows: a step of a site\'s "Sign in with" (FedCM) request. Chrome draws each as a dialog of its own; the engine draws none. See //components/domicile/browser/identity_dialog.h.',
    docs: {
      accounts:
        "The accounts to pick from. kChoose with an index into `accounts` signs in with it. kSignInToProvider with an index into `providers` opens that provider's sign-in page, for a provider the user is signed out of or for another account. kDismiss cancels.",
      error:
        "The provider refused the sign-in. kMoreDetails opens its page about the error, when there is one. kDismiss closes it.",
      loading:
        "Waiting for the providers' accounts after the page's sign-in button. kDismiss cancels.",
      "signed-out":
        "The user is signed out of `providers[0]`. kSignInToProvider (index 0) opens its sign-in page. kDismiss cancels.",
      verifying:
        "Signing in with `accounts[0]`. Nothing to answer: withdrawn or replaced when it ends.",
    },
    list: "WEBVIEW_IDENTITY_STEPS",
    mojom: "WebViewIdentityStep",
    names: WEBVIEW_IDENTITY_STEPS,
  },
  {
    about:
      "What the site says signing in is for, which the title words. FedCM's `context`.",
    list: "WEBVIEW_IDENTITY_PURPOSES",
    mojom: "WebViewIdentityPurpose",
    names: WEBVIEW_IDENTITY_PURPOSES,
  },
  {
    about: "What signing up with an account shares with the site.",
    list: "WEBVIEW_IDENTITY_FIELDS",
    mojom: "WebViewIdentityField",
    names: WEBVIEW_IDENTITY_FIELDS,
  },
  {
    about:
      "The kind of dialog a page in a <webview> opened with `alert()`, `confirm()` or `prompt()`, or with a `beforeunload` handler that asks to stay.",
    docs: {
      alert: "A message with one button. The answer is ignored.",
      beforeunload:
        "Whether to leave the page, which is closing, navigating or reloading. There is no message. OK leaves; Cancel stays.",
      confirm: "A message with OK and Cancel.",
      prompt: "A message, a text field and OK and Cancel.",
    },
    list: "WEBVIEW_DIALOG_TYPES",
    mojom: "WebViewDialogType",
    names: WEBVIEW_DIALOG_TYPES,
  },
  {
    about: "A site's stored choice for a permission.",
    docs: {
      ask: "The site must ask; the shell is asked.",
    },
    list: "WEBVIEW_PERMISSION_SETTINGS",
    mojom: "WebViewPermissionSetting",
    names: WEBVIEW_PERMISSION_SETTINGS,
  },
  {
    about: "Which list a media device is in.",
    list: "WEBVIEW_MEDIA_DEVICE_KINDS",
    mojom: "WebViewMediaDeviceKind",
    names: WEBVIEW_MEDIA_DEVICE_KINDS,
  },
];

const GENERATED = [
  "Generated from the lists in `platform/sdk/core/src/webview-element.ts` by",
  "`platform/sdk/core/codegen/generate-webview-names.ts`. Do not edit: change",
  "the SDK's list and run `bun run generate` in `platform/sdk/core`.",
  "",
];

const OUTPUTS = [
  {
    about: [
      "The `<webview>` element's closed sets of names as they cross from the",
      "browser to the element. Numbered by position, in the SDK's order.",
    ],
    target: `${ENGINE}/mojom/web_view_names.mojom`,
    write: mojomNames,
  },
  {
    about: [
      "The codecs between each enum in `web_view_names.mojom` and the names a",
      "shell reads from and passes to the `<webview>` element. Each is",
      "templated over the enum, so it serves the `-blink` variant too, and this",
      "header depends on neither.",
    ],
    target: `${ENGINE}/common/web_view_names.h`,
    write: cppNames,
  },
];

/** Writes each file, into `directory` when given, else where it is checked in. */
export const generateWebViewNames = (directory: string | undefined): void => {
  for (const output of OUTPUTS) {
    const target = path.join(ROOT, output.target);
    writeFileSync(
      directory === undefined
        ? target
        : path.join(directory, path.basename(target)),
      output.write(LISTS, [...GENERATED, ...output.about]),
    );
  }
};

if (import.meta.main) {
  generateWebViewNames(process.argv[2]);
}
