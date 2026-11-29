// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT
//
// Generated from the lists in `platform/sdk/core/src/webview-element.ts` by
// `platform/sdk/core/codegen/generate-webview-names.ts`. Do not edit: change
// the SDK's list and run `bun run generate` in `platform/sdk/core`.
//
// The codecs between each enum in `web_view_names.mojom` and the names a
// shell reads from and passes to the `<webview>` element. Each is
// templated over the enum, so it serves the `-blink` variant too, and this
// header depends on neither.

#ifndef COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_
#define COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_

#include <optional>
#include <string_view>

#include "base/notreached.h"

namespace domicile {

// The name of a `mojom::WebViewSecurity`, as `WEBVIEW_SECURITY_LEVELS` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewSecurityName(Enum value) {
  switch (value) {
    case Enum::kNeutral:
      return "neutral";
    case Enum::kSecure:
      return "secure";
    case Enum::kWarning:
      return "warning";
    case Enum::kDangerous:
      return "dangerous";
  }
  NOTREACHED();
}

// The `mojom::WebViewSecurity` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_SECURITY_LEVELS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewSecurityNamed(std::string_view name) {
  if (name == "neutral") {
    return Enum::kNeutral;
  }
  if (name == "secure") {
    return Enum::kSecure;
  }
  if (name == "warning") {
    return Enum::kWarning;
  }
  if (name == "dangerous") {
    return Enum::kDangerous;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewRenderProcess`, as
// `WEBVIEW_RENDER_PROCESS_GONE_REASONS` in the SDK's `src/webview-element.ts`
// has it, or "" for `kRunning`.
template <typename Enum>
const char* WebViewRenderProcessName(Enum value) {
  switch (value) {
    case Enum::kRunning:
      return "";
    case Enum::kCleanExit:
      return "clean-exit";
    case Enum::kAbnormalExit:
      return "abnormal-exit";
    case Enum::kKilled:
      return "killed";
    case Enum::kCrashed:
      return "crashed";
    case Enum::kOom:
      return "oom";
    case Enum::kLaunchFailed:
      return "launch-failed";
    case Enum::kMemoryEviction:
      return "memory-eviction";
  }
  NOTREACHED();
}

// The `mojom::WebViewRenderProcess` named `name`, or `std::nullopt` for a name
// not in `WEBVIEW_RENDER_PROCESS_GONE_REASONS` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewRenderProcessNamed(std::string_view name) {
  if (name == "clean-exit") {
    return Enum::kCleanExit;
  }
  if (name == "abnormal-exit") {
    return Enum::kAbnormalExit;
  }
  if (name == "killed") {
    return Enum::kKilled;
  }
  if (name == "crashed") {
    return Enum::kCrashed;
  }
  if (name == "oom") {
    return Enum::kOom;
  }
  if (name == "launch-failed") {
    return Enum::kLaunchFailed;
  }
  if (name == "memory-eviction") {
    return Enum::kMemoryEviction;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPageFailureKind`, as `WEBVIEW_PAGE_FAILURES` in
// the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPageFailureKindName(Enum value) {
  switch (value) {
    case Enum::kNetwork:
      return "network";
    case Enum::kHttp:
      return "http";
    case Enum::kCertificate:
      return "certificate";
    case Enum::kWarning:
      return "warning";
  }
  NOTREACHED();
}

// The `mojom::WebViewPageFailureKind` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_PAGE_FAILURES` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPageFailureKindNamed(std::string_view name) {
  if (name == "network") {
    return Enum::kNetwork;
  }
  if (name == "http") {
    return Enum::kHttp;
  }
  if (name == "certificate") {
    return Enum::kCertificate;
  }
  if (name == "warning") {
    return Enum::kWarning;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewFileChooserMode`, as
// `WEBVIEW_FILE_CHOOSER_MODES` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewFileChooserModeName(Enum value) {
  switch (value) {
    case Enum::kOpen:
      return "open";
    case Enum::kOpenMultiple:
      return "open-multiple";
    case Enum::kOpenFolder:
      return "open-folder";
    case Enum::kSave:
      return "save";
  }
  NOTREACHED();
}

// The `mojom::WebViewFileChooserMode` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_FILE_CHOOSER_MODES` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewFileChooserModeNamed(std::string_view name) {
  if (name == "open") {
    return Enum::kOpen;
  }
  if (name == "open-multiple") {
    return Enum::kOpenMultiple;
  }
  if (name == "open-folder") {
    return Enum::kOpenFolder;
  }
  if (name == "save") {
    return Enum::kSave;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewContextMenuAction`, as
// `WEBVIEW_CONTEXT_MENU_ACTIONS` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewContextMenuActionName(Enum value) {
  switch (value) {
    case Enum::kUndo:
      return "undo";
    case Enum::kRedo:
      return "redo";
    case Enum::kCut:
      return "cut";
    case Enum::kCopy:
      return "copy";
    case Enum::kPaste:
      return "paste";
    case Enum::kPasteAndMatchStyle:
      return "paste-and-match-style";
    case Enum::kDelete:
      return "delete";
    case Enum::kSelectAll:
      return "select-all";
    case Enum::kCopyLinkAddress:
      return "copy-link-address";
    case Enum::kSaveLinkAs:
      return "save-link-as";
    case Enum::kCopyImage:
      return "copy-image";
    case Enum::kCopyMediaAddress:
      return "copy-media-address";
    case Enum::kSaveMediaAs:
      return "save-media-as";
    case Enum::kPictureInPicture:
      return "picture-in-picture";
    case Enum::kInspect:
      return "inspect";
    case Enum::kAddToDictionary:
      return "add-to-dictionary";
  }
  NOTREACHED();
}

// The `mojom::WebViewContextMenuAction` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_CONTEXT_MENU_ACTIONS` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewContextMenuActionNamed(std::string_view name) {
  if (name == "undo") {
    return Enum::kUndo;
  }
  if (name == "redo") {
    return Enum::kRedo;
  }
  if (name == "cut") {
    return Enum::kCut;
  }
  if (name == "copy") {
    return Enum::kCopy;
  }
  if (name == "paste") {
    return Enum::kPaste;
  }
  if (name == "paste-and-match-style") {
    return Enum::kPasteAndMatchStyle;
  }
  if (name == "delete") {
    return Enum::kDelete;
  }
  if (name == "select-all") {
    return Enum::kSelectAll;
  }
  if (name == "copy-link-address") {
    return Enum::kCopyLinkAddress;
  }
  if (name == "save-link-as") {
    return Enum::kSaveLinkAs;
  }
  if (name == "copy-image") {
    return Enum::kCopyImage;
  }
  if (name == "copy-media-address") {
    return Enum::kCopyMediaAddress;
  }
  if (name == "save-media-as") {
    return Enum::kSaveMediaAs;
  }
  if (name == "picture-in-picture") {
    return Enum::kPictureInPicture;
  }
  if (name == "inspect") {
    return Enum::kInspect;
  }
  if (name == "add-to-dictionary") {
    return Enum::kAddToDictionary;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewMediaType`, as `WEBVIEW_MEDIA_TYPES` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewMediaTypeName(Enum value) {
  switch (value) {
    case Enum::kNone:
      return "none";
    case Enum::kImage:
      return "image";
    case Enum::kVideo:
      return "video";
    case Enum::kAudio:
      return "audio";
    case Enum::kCanvas:
      return "canvas";
    case Enum::kFile:
      return "file";
    case Enum::kPlugin:
      return "plugin";
  }
  NOTREACHED();
}

// The `mojom::WebViewMediaType` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_MEDIA_TYPES` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewMediaTypeNamed(std::string_view name) {
  if (name == "none") {
    return Enum::kNone;
  }
  if (name == "image") {
    return Enum::kImage;
  }
  if (name == "video") {
    return Enum::kVideo;
  }
  if (name == "audio") {
    return Enum::kAudio;
  }
  if (name == "canvas") {
    return Enum::kCanvas;
  }
  if (name == "file") {
    return Enum::kFile;
  }
  if (name == "plugin") {
    return Enum::kPlugin;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewAdBlocking`, as `WEBVIEW_AD_BLOCKING_MODES` in
// the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewAdBlockingName(Enum value) {
  switch (value) {
    case Enum::kStandard:
      return "standard";
    case Enum::kStrict:
      return "strict";
    case Enum::kOff:
      return "off";
  }
  NOTREACHED();
}

// The `mojom::WebViewAdBlocking` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_AD_BLOCKING_MODES` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewAdBlockingNamed(std::string_view name) {
  if (name == "standard") {
    return Enum::kStandard;
  }
  if (name == "strict") {
    return Enum::kStrict;
  }
  if (name == "off") {
    return Enum::kOff;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewAdBlockingSetFor`, as
// `WEBVIEW_AD_BLOCKING_SET_FOR` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewAdBlockingSetForName(Enum value) {
  switch (value) {
    case Enum::kProfile:
      return "profile";
    case Enum::kSite:
      return "site";
    case Enum::kWindow:
      return "window";
  }
  NOTREACHED();
}

// The `mojom::WebViewAdBlockingSetFor` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_AD_BLOCKING_SET_FOR` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewAdBlockingSetForNamed(std::string_view name) {
  if (name == "profile") {
    return Enum::kProfile;
  }
  if (name == "site") {
    return Enum::kSite;
  }
  if (name == "window") {
    return Enum::kWindow;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewProtection`, as `WEBVIEW_PRIVACY_PROTECTIONS` in
// the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewProtectionName(Enum value) {
  switch (value) {
    case Enum::kHideDeviceDetails:
      return "hideDeviceDetails";
    case Enum::kRemoveTrackingFromLinks:
      return "removeTrackingFromLinks";
    case Enum::kHideCookieBanners:
      return "hideCookieBanners";
    case Enum::kBlockPopups:
      return "blockPopups";
  }
  NOTREACHED();
}

// The `mojom::WebViewProtection` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_PRIVACY_PROTECTIONS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewProtectionNamed(std::string_view name) {
  if (name == "hideDeviceDetails") {
    return Enum::kHideDeviceDetails;
  }
  if (name == "removeTrackingFromLinks") {
    return Enum::kRemoveTrackingFromLinks;
  }
  if (name == "hideCookieBanners") {
    return Enum::kHideCookieBanners;
  }
  if (name == "blockPopups") {
    return Enum::kBlockPopups;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPopupBlockReason`, as
// `WEBVIEW_POPUP_BLOCK_REASONS` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPopupBlockReasonName(Enum value) {
  switch (value) {
    case Enum::kNoClick:
      return "noClick";
    case Enum::kAdPopup:
      return "adPopup";
    case Enum::kPopunder:
      return "popunder";
    case Enum::kTabUnder:
      return "tabUnder";
  }
  NOTREACHED();
}

// The `mojom::WebViewPopupBlockReason` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_POPUP_BLOCK_REASONS` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPopupBlockReasonNamed(std::string_view name) {
  if (name == "noClick") {
    return Enum::kNoClick;
  }
  if (name == "adPopup") {
    return Enum::kAdPopup;
  }
  if (name == "popunder") {
    return Enum::kPopunder;
  }
  if (name == "tabUnder") {
    return Enum::kTabUnder;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPermission`, as `WEBVIEW_PERMISSIONS` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPermissionName(Enum value) {
  switch (value) {
    case Enum::kCamera:
      return "camera";
    case Enum::kMicrophone:
      return "microphone";
    case Enum::kLocation:
      return "location";
    case Enum::kNotifications:
      return "notifications";
    case Enum::kClipboard:
      return "clipboard";
    case Enum::kMidi:
      return "midi";
    case Enum::kWindowManagement:
      return "window-management";
    case Enum::kLocalFonts:
      return "local-fonts";
    case Enum::kIdleDetection:
      return "idle-detection";
    case Enum::kAutomaticDownloads:
      return "automatic-downloads";
  }
  NOTREACHED();
}

// The `mojom::WebViewPermission` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_PERMISSIONS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPermissionNamed(std::string_view name) {
  if (name == "camera") {
    return Enum::kCamera;
  }
  if (name == "microphone") {
    return Enum::kMicrophone;
  }
  if (name == "location") {
    return Enum::kLocation;
  }
  if (name == "notifications") {
    return Enum::kNotifications;
  }
  if (name == "clipboard") {
    return Enum::kClipboard;
  }
  if (name == "midi") {
    return Enum::kMidi;
  }
  if (name == "window-management") {
    return Enum::kWindowManagement;
  }
  if (name == "local-fonts") {
    return Enum::kLocalFonts;
  }
  if (name == "idle-detection") {
    return Enum::kIdleDetection;
  }
  if (name == "automatic-downloads") {
    return Enum::kAutomaticDownloads;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPromptKind`, as `WEBVIEW_PROMPT_KINDS` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPromptKindName(Enum value) {
  switch (value) {
    case Enum::kFileView:
      return "file-view";
    case Enum::kFileEdit:
      return "file-edit";
    case Enum::kFileRestricted:
      return "file-restricted";
    case Enum::kFileDangerous:
      return "file-dangerous";
    case Enum::kClientCertificate:
      return "client-certificate";
    case Enum::kBluetoothPin:
      return "bluetooth-pin";
    case Enum::kBluetoothConfirm:
      return "bluetooth-confirm";
    case Enum::kExtensionPermissions:
      return "extension-permissions";
    case Enum::kExtensionInstall:
      return "extension-install";
    case Enum::kExtensionReEnable:
      return "extension-re-enable";
    case Enum::kResendForm:
      return "resend-form";
    case Enum::kUnresponsive:
      return "unresponsive";
  }
  NOTREACHED();
}

// The `mojom::WebViewPromptKind` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_PROMPT_KINDS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPromptKindNamed(std::string_view name) {
  if (name == "file-view") {
    return Enum::kFileView;
  }
  if (name == "file-edit") {
    return Enum::kFileEdit;
  }
  if (name == "file-restricted") {
    return Enum::kFileRestricted;
  }
  if (name == "file-dangerous") {
    return Enum::kFileDangerous;
  }
  if (name == "client-certificate") {
    return Enum::kClientCertificate;
  }
  if (name == "bluetooth-pin") {
    return Enum::kBluetoothPin;
  }
  if (name == "bluetooth-confirm") {
    return Enum::kBluetoothConfirm;
  }
  if (name == "extension-permissions") {
    return Enum::kExtensionPermissions;
  }
  if (name == "extension-install") {
    return Enum::kExtensionInstall;
  }
  if (name == "extension-re-enable") {
    return Enum::kExtensionReEnable;
  }
  if (name == "resend-form") {
    return Enum::kResendForm;
  }
  if (name == "unresponsive") {
    return Enum::kUnresponsive;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPickerKind`, as `WEBVIEW_PICKER_KINDS` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPickerKindName(Enum value) {
  switch (value) {
    case Enum::kColor:
      return "color";
    case Enum::kDate:
      return "date";
    case Enum::kTime:
      return "time";
    case Enum::kDatetimeLocal:
      return "datetime-local";
    case Enum::kMonth:
      return "month";
    case Enum::kWeek:
      return "week";
    case Enum::kList:
      return "list";
  }
  NOTREACHED();
}

// The `mojom::WebViewPickerKind` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_PICKER_KINDS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPickerKindNamed(std::string_view name) {
  if (name == "color") {
    return Enum::kColor;
  }
  if (name == "date") {
    return Enum::kDate;
  }
  if (name == "time") {
    return Enum::kTime;
  }
  if (name == "datetime-local") {
    return Enum::kDatetimeLocal;
  }
  if (name == "month") {
    return Enum::kMonth;
  }
  if (name == "week") {
    return Enum::kWeek;
  }
  if (name == "list") {
    return Enum::kList;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewIdentityStep`, as `WEBVIEW_IDENTITY_STEPS` in
// the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewIdentityStepName(Enum value) {
  switch (value) {
    case Enum::kLoading:
      return "loading";
    case Enum::kAccounts:
      return "accounts";
    case Enum::kSignedOut:
      return "signed-out";
    case Enum::kVerifying:
      return "verifying";
    case Enum::kError:
      return "error";
  }
  NOTREACHED();
}

// The `mojom::WebViewIdentityStep` named `name`, or `std::nullopt` for a name
// not in `WEBVIEW_IDENTITY_STEPS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewIdentityStepNamed(std::string_view name) {
  if (name == "loading") {
    return Enum::kLoading;
  }
  if (name == "accounts") {
    return Enum::kAccounts;
  }
  if (name == "signed-out") {
    return Enum::kSignedOut;
  }
  if (name == "verifying") {
    return Enum::kVerifying;
  }
  if (name == "error") {
    return Enum::kError;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewIdentityPurpose`, as `WEBVIEW_IDENTITY_PURPOSES`
// in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewIdentityPurposeName(Enum value) {
  switch (value) {
    case Enum::kSignIn:
      return "sign-in";
    case Enum::kSignUp:
      return "sign-up";
    case Enum::kUse:
      return "use";
    case Enum::kContinue:
      return "continue";
  }
  NOTREACHED();
}

// The `mojom::WebViewIdentityPurpose` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_IDENTITY_PURPOSES` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewIdentityPurposeNamed(std::string_view name) {
  if (name == "sign-in") {
    return Enum::kSignIn;
  }
  if (name == "sign-up") {
    return Enum::kSignUp;
  }
  if (name == "use") {
    return Enum::kUse;
  }
  if (name == "continue") {
    return Enum::kContinue;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewIdentityField`, as `WEBVIEW_IDENTITY_FIELDS` in
// the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewIdentityFieldName(Enum value) {
  switch (value) {
    case Enum::kName:
      return "name";
    case Enum::kEmail:
      return "email";
    case Enum::kUsername:
      return "username";
    case Enum::kPhoneNumber:
      return "phone-number";
    case Enum::kPicture:
      return "picture";
  }
  NOTREACHED();
}

// The `mojom::WebViewIdentityField` named `name`, or `std::nullopt` for a name
// not in `WEBVIEW_IDENTITY_FIELDS` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewIdentityFieldNamed(std::string_view name) {
  if (name == "name") {
    return Enum::kName;
  }
  if (name == "email") {
    return Enum::kEmail;
  }
  if (name == "username") {
    return Enum::kUsername;
  }
  if (name == "phone-number") {
    return Enum::kPhoneNumber;
  }
  if (name == "picture") {
    return Enum::kPicture;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewDialogType`, as `WEBVIEW_DIALOG_TYPES` in the
// SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewDialogTypeName(Enum value) {
  switch (value) {
    case Enum::kAlert:
      return "alert";
    case Enum::kConfirm:
      return "confirm";
    case Enum::kPrompt:
      return "prompt";
    case Enum::kBeforeunload:
      return "beforeunload";
  }
  NOTREACHED();
}

// The `mojom::WebViewDialogType` named `name`, or `std::nullopt` for a name not
// in `WEBVIEW_DIALOG_TYPES` in the SDK's `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewDialogTypeNamed(std::string_view name) {
  if (name == "alert") {
    return Enum::kAlert;
  }
  if (name == "confirm") {
    return Enum::kConfirm;
  }
  if (name == "prompt") {
    return Enum::kPrompt;
  }
  if (name == "beforeunload") {
    return Enum::kBeforeunload;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewPermissionSetting`, as
// `WEBVIEW_PERMISSION_SETTINGS` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewPermissionSettingName(Enum value) {
  switch (value) {
    case Enum::kAsk:
      return "ask";
    case Enum::kAllow:
      return "allow";
    case Enum::kBlock:
      return "block";
  }
  NOTREACHED();
}

// The `mojom::WebViewPermissionSetting` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_PERMISSION_SETTINGS` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewPermissionSettingNamed(std::string_view name) {
  if (name == "ask") {
    return Enum::kAsk;
  }
  if (name == "allow") {
    return Enum::kAllow;
  }
  if (name == "block") {
    return Enum::kBlock;
  }
  return std::nullopt;
}

// The name of a `mojom::WebViewMediaDeviceKind`, as
// `WEBVIEW_MEDIA_DEVICE_KINDS` in the SDK's `src/webview-element.ts` has it.
template <typename Enum>
const char* WebViewMediaDeviceKindName(Enum value) {
  switch (value) {
    case Enum::kCamera:
      return "camera";
    case Enum::kMicrophone:
      return "microphone";
  }
  NOTREACHED();
}

// The `mojom::WebViewMediaDeviceKind` named `name`, or `std::nullopt` for a
// name not in `WEBVIEW_MEDIA_DEVICE_KINDS` in the SDK's
// `src/webview-element.ts`.
template <typename Enum>
std::optional<Enum> WebViewMediaDeviceKindNamed(std::string_view name) {
  if (name == "camera") {
    return Enum::kCamera;
  }
  if (name == "microphone") {
    return Enum::kMicrophone;
  }
  return std::nullopt;
}

}  // namespace domicile

#endif  // COMPONENTS_DOMICILE_COMMON_WEB_VIEW_NAMES_H_
