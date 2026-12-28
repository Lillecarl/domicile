// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "chrome/browser/domicile/domicile_prompts.h"

#include <algorithm>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/memory/raw_ref.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/bluetooth/chrome_bluetooth_delegate_impl_client.h"
#include "chrome/browser/domicile/domicile_window_controller.h"
#include "chrome/browser/extensions/extension_install_prompt.h"
#include "chrome/browser/extensions/extension_install_prompt_show_params.h"
#include "chrome/browser/file_system_access/chrome_file_system_access_permission_context.h"
#include "chrome/browser/ssl/ssl_client_certificate_selector.h"
#include "components/domicile/browser/desk_lock.h"
#include "components/domicile/browser/file_access_asks.h"
#include "components/domicile/browser/web_view_guest.h"
#include "components/domicile/mojom/web_view_guest.mojom.h"
#include "components/permissions/permission_uma_constants.h"
#include "content/public/browser/bluetooth_delegate.h"
#include "content/public/browser/client_certificate_delegate.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "extensions/browser/api/permissions/permissions_api.h"
#include "extensions/browser/extension_function.h"
#include "extensions/browser/install_prompt_data.h"
#include "extensions/common/extension.h"
#include "extensions/common/mojom/api_permission_id.mojom-shared.h"
#include "extensions/common/permissions/api_permission.h"
#include "extensions/common/permissions/api_permission_set.h"
#include "extensions/common/permissions/permission_message.h"
#include "extensions/common/permissions/permission_message_provider.h"
#include "extensions/common/permissions/permission_set.h"
#include "extensions/common/url_pattern.h"
#include "extensions/common/url_pattern_set.h"
#include "net/cert/x509_certificate.h"
#include "net/ssl/client_cert_identity.h"
#include "net/ssl/ssl_cert_request_info.h"
#include "net/ssl/ssl_private_key.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_constants.h"

namespace domicile {
namespace {

using Kind = mojom::WebViewPromptKind;
using FileContext = ChromeFileSystemAccessPermissionContext;
using SensitiveEntryResult = FileContext::SensitiveEntryResult;

mojom::WebViewPromptPtr MakePrompt(Kind kind,
                                   const GURL& origin,
                                   std::string subject,
                                   std::vector<std::string> details = {},
                                   std::string pin = {}) {
  auto prompt = mojom::WebViewPrompt::New();
  prompt->kind = kind;
  prompt->origin = origin;
  prompt->subject = std::move(subject);
  prompt->details = std::move(details);
  prompt->pin = std::move(pin);
  return prompt;
}

// The guest `web_contents` shows, or null (logged) for a page outside any.
WebViewGuest* GuestFor(content::WebContents* web_contents, Kind kind) {
  WebViewGuest* guest =
      web_contents ? WebViewGuest::FromWebContents(web_contents) : nullptr;
  if (!guest) {
    LOG(WARNING) << "domicile: a page outside any <webview> needs an answer "
                    "to a "
                 << kind << " prompt; it is refused.";
  }
  return guest;
}

// File System Access ----------------------------------------------------------

// A page's questions about files and folders: asked on a later task, so that
// reading and writing one folder is one question, and one at a time, so that
// none answers another.
class FileAccessQuestions : public base::SupportsUserData::Data {
 public:
  explicit FileAccessQuestions(content::WebContents& web_contents)
      : web_contents_(web_contents) {}
  FileAccessQuestions(const FileAccessQuestions&) = delete;
  FileAccessQuestions& operator=(const FileAccessQuestions&) = delete;
  ~FileAccessQuestions() override = default;

  static FileAccessQuestions& Of(content::WebContents& web_contents) {
    static const char kKey = 0;
    if (!web_contents.GetUserData(&kKey)) {
      web_contents.SetUserData(
          &kKey, std::make_unique<FileAccessQuestions>(web_contents));
    }
    return *static_cast<FileAccessQuestions*>(web_contents.GetUserData(&kKey));
  }

  void Add(const url::Origin& origin,
           const base::FilePath& path,
           bool write,
           FileAccessAsks::Answered answered) {
    asks_.Add(origin, path, write, std::move(answered));
    if (!asking_) {
      asking_ = true;
      AskNextLater();
    }
  }

 private:
  void AskNextLater() {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&FileAccessQuestions::AskNext,
                                  weak_factory_.GetWeakPtr()));
  }

  void AskNext() {
    std::optional<FileAccessAsks::Ask> ask = asks_.TakeNext();
    if (!ask.has_value()) {
      asking_ = false;
      return;
    }
    const Kind kind = ask->write ? Kind::kFileEdit : Kind::kFileView;
    WebViewGuest* guest = GuestFor(&*web_contents_, kind);
    if (!guest) {
      std::move(*ask).Answer(permissions::PermissionAction::DISMISSED);
      AskNextLater();
      return;
    }
    mojom::WebViewPromptPtr prompt =
        MakePrompt(kind, ask->origin.GetURL(),
                   ask->path.BaseName().AsUTF8Unsafe(),
                   {ask->path.AsUTF8Unsafe()});
    guest->AskPrompt(
        std::move(prompt),
        base::BindOnce(
            [](base::WeakPtr<FileAccessQuestions> questions,
               FileAccessAsks::Ask ask, bool accepted, int, std::string) {
              std::move(ask).Answer(
                  accepted ? permissions::PermissionAction::GRANTED
                           : permissions::PermissionAction::DENIED);
              if (questions) {
                questions->AskNextLater();
              }
            },
            weak_factory_.GetWeakPtr(), *std::move(ask)));
  }

  // Owns this.
  const raw_ref<content::WebContents> web_contents_;
  FileAccessAsks asks_;
  // Whether a question is asked, or about to be.
  bool asking_ = false;
  base::WeakPtrFactory<FileAccessQuestions> weak_factory_{this};
};

void AskFileAccess(
    content::WebContents* web_contents,
    const url::Origin& origin,
    const base::FilePath& path,
    FileContext::HandleType handle_type,
    bool write,
    base::OnceCallback<void(permissions::PermissionAction)> callback) {
  FileAccessQuestions::Of(*web_contents)
      .Add(origin, path, write, std::move(callback));
}

void AskRestrictedFolder(
    content::WebContents* web_contents,
    const url::Origin& origin,
    FileContext::HandleType handle_type,
    base::OnceCallback<void(SensitiveEntryResult)> callback) {
  WebViewGuest* guest = GuestFor(web_contents, Kind::kFileRestricted);
  if (!guest) {
    std::move(callback).Run(SensitiveEntryResult::kAbort);
    return;
  }
  guest->AskPrompt(
      MakePrompt(Kind::kFileRestricted, origin.GetURL(), std::string()),
      base::BindOnce(
          [](base::OnceCallback<void(SensitiveEntryResult)> callback,
             bool accepted, int, std::string) {
            std::move(callback).Run(accepted ? SensitiveEntryResult::kTryAgain
                                             : SensitiveEntryResult::kAbort);
          },
          std::move(callback)));
}

void AskDangerousFile(content::WebContents* web_contents,
                      const url::Origin& origin,
                      const base::FilePath& path,
                      base::OnceCallback<void(SensitiveEntryResult)> callback) {
  WebViewGuest* guest = GuestFor(web_contents, Kind::kFileDangerous);
  if (!guest) {
    std::move(callback).Run(SensitiveEntryResult::kAbort);
    return;
  }
  guest->AskPrompt(
      MakePrompt(Kind::kFileDangerous, origin.GetURL(),
                 path.BaseName().AsUTF8Unsafe(), {path.AsUTF8Unsafe()}),
      base::BindOnce(
          [](base::OnceCallback<void(SensitiveEntryResult)> callback,
             bool accepted, int, std::string) {
            std::move(callback).Run(accepted ? SensitiveEntryResult::kAllowed
                                             : SensitiveEntryResult::kAbort);
          },
          std::move(callback)));
}

// Client certificates ---------------------------------------------------------

// One certificate request: what Chrome handed over, until it is answered or
// Chrome cancels it.
struct CertificateAsk {
  net::ClientCertIdentityList certs;
  // Null once Chrome canceled the request: then nothing is continued.
  std::unique_ptr<content::ClientCertificateDelegate> delegate;
  base::WeakPtrFactory<CertificateAsk> weak_factory{this};
};

void CertificateAnswered(std::unique_ptr<CertificateAsk> ask,
                         bool accepted,
                         int choice,
                         std::string) {
  if (!ask->delegate) {
    return;
  }
  if (!accepted || choice < 0 ||
      static_cast<size_t>(choice) >= ask->certs.size()) {
    // Continues without one, as Chrome's dialog's Cancel does.
    ask->delegate->ContinueWithCertificate(nullptr, nullptr);
    return;
  }
  std::unique_ptr<net::ClientCertIdentity> identity =
      std::move(ask->certs[choice]);
  scoped_refptr<net::X509Certificate> cert = identity->certificate();
  std::unique_ptr<content::ClientCertificateDelegate> delegate =
      std::move(ask->delegate);
  net::ClientCertIdentity::SelfOwningAcquirePrivateKey(
      std::move(identity),
      base::BindOnce(
          [](std::unique_ptr<content::ClientCertificateDelegate> delegate,
             scoped_refptr<net::X509Certificate> cert,
             scoped_refptr<net::SSLPrivateKey> key) {
            delegate->ContinueWithCertificate(std::move(cert), std::move(key));
          },
          std::move(delegate), std::move(cert)));
}

// Chrome's ShowSSLClientCertificateSelector hook. Returns what cancels it.
base::OnceClosure AskForCertificate(
    content::WebContents* web_contents,
    net::SSLCertRequestInfo* cert_request_info,
    net::ClientCertIdentityList client_certs,
    std::unique_ptr<content::ClientCertificateDelegate> delegate) {
  // As in Chrome: with none to pick, continue without one.
  if (client_certs.empty()) {
    delegate->ContinueWithCertificate(nullptr, nullptr);
    return base::OnceClosure();
  }
  WebViewGuest* guest = GuestFor(web_contents, Kind::kClientCertificate);
  if (!guest) {
    // Dropped unanswered, as Chrome does where it cannot show its dialog.
    return base::OnceClosure();
  }
  std::vector<std::string> details;
  for (const auto& identity : client_certs) {
    const net::X509Certificate* cert = identity->certificate();
    details.push_back(base::StrCat({cert->subject().GetDisplayName(), "\n",
                                    cert->issuer().GetDisplayName()}));
  }
  auto ask = std::make_unique<CertificateAsk>();
  ask->certs = std::move(client_certs);
  ask->delegate = std::move(delegate);
  base::WeakPtr<CertificateAsk> weak_ask = ask->weak_factory.GetWeakPtr();
  const int id = guest->AskPrompt(
      MakePrompt(Kind::kClientCertificate,
                 GURL(base::StrCat(
                     {"https://",
                      cert_request_info->host_and_port.ToString()})),
                 std::string(), std::move(details)),
      base::BindOnce(&CertificateAnswered, std::move(ask)));
  return base::BindOnce(
      [](base::WeakPtr<WebViewGuest> guest, int id,
         base::WeakPtr<CertificateAsk> ask) {
        if (ask) {
          ask->delegate.reset();
        }
        if (guest) {
          guest->WithdrawPrompt(id);
        }
      },
      guest->GetWeakPtr(), id, weak_ask);
}

// Bluetooth -------------------------------------------------------------------

void AskToPair(content::RenderFrameHost* frame,
               const std::u16string& device_identifier,
               content::BluetoothDelegate::PairPromptCallback callback,
               content::BluetoothDelegate::PairingKind pairing_kind,
               const std::optional<std::u16string>& pin) {
  using PairingKind = content::BluetoothDelegate::PairingKind;
  using Result = content::BluetoothDelegate::PairPromptResult;
  using Status = content::BluetoothDelegate::PairPromptStatus;
  Kind kind;
  switch (pairing_kind) {
    case PairingKind::kProvidePin:
      kind = Kind::kBluetoothPin;
      break;
    case PairingKind::kConfirmOnly:
    case PairingKind::kConfirmPinMatch:
      kind = Kind::kBluetoothConfirm;
      break;
    default:
      // Chrome asks for no other kind.
      std::move(callback).Run(Result(Status::kCancelled));
      return;
  }
  WebViewGuest* guest =
      GuestFor(content::WebContents::FromRenderFrameHost(frame), kind);
  if (!guest) {
    std::move(callback).Run(Result(Status::kCancelled));
    return;
  }
  guest->AskPrompt(
      MakePrompt(kind, frame->GetLastCommittedOrigin().GetURL(),
                 base::UTF16ToUTF8(device_identifier), {},
                 pin ? base::UTF16ToUTF8(*pin) : std::string()),
      base::BindOnce(
          [](content::BluetoothDelegate::PairPromptCallback callback,
             bool accepted, int, std::string text) {
            Result result(accepted ? Status::kSuccess : Status::kCancelled);
            if (accepted) {
              result.pin = std::move(text);
            }
            std::move(callback).Run(result);
          },
          std::move(callback)));
}

// Extensions ------------------------------------------------------------------

// Chrome's ExtensionInstallPrompt default ShowDialogCallback.
void AskAboutExtension(
    std::unique_ptr<ExtensionInstallPromptShowParams> show_params,
    ExtensionInstallPrompt::DoneCallback done,
    std::unique_ptr<extensions::InstallPromptData> prompt) {
  using Payload = ExtensionInstallPrompt::DoneCallbackPayload;
  using Result = ExtensionInstallPrompt::Result;
  using Type = extensions::InstallPromptData::PromptType;
  std::optional<Kind> kind;
  switch (prompt->type()) {
    case Type::INSTALL_PROMPT:
    case Type::EXTERNAL_INSTALL_PROMPT:
    case Type::REMOTE_INSTALL_PROMPT:
    case Type::REPAIR_PROMPT:
      kind = Kind::kExtensionInstall;
      break;
    case Type::RE_ENABLE_PROMPT:
      kind = Kind::kExtensionReEnable;
      break;
    case Type::PERMISSIONS_PROMPT:
      kind = Kind::kExtensionPermissions;
      break;
    default:
      break;
  }
  if (!kind || !prompt->extension()) {
    LOG(WARNING) << "domicile: an extension prompt of type " << prompt->type()
                 << " has no shell prompt; it is refused.";
    std::move(done).Run(Payload(Result::ABORTED));
    return;
  }
  content::WebContents* web_contents = show_params->GetParentWebContents();
  WebViewGuest* guest = GuestFor(web_contents, *kind);
  if (!guest) {
    std::move(done).Run(Payload(Result::ABORTED));
    return;
  }
  std::vector<std::string> details;
  for (size_t i = 0; i < prompt->GetPermissionCount(); ++i) {
    details.push_back(base::UTF16ToUTF8(prompt->GetPermission(i)));
  }
  guest->AskPrompt(
      MakePrompt(*kind,
                 web_contents->GetPrimaryMainFrame()
                     ->GetLastCommittedOrigin()
                     .GetURL(),
                 prompt->extension()->name(), std::move(details)),
      base::BindOnce(
          [](ExtensionInstallPrompt::DoneCallback done, bool accepted, int,
             std::string) {
            std::move(done).Run(Payload(accepted ? Result::ACCEPTED
                                                 : Result::USER_CANCELED));
          },
          std::move(done)));
}

// Each permission in `asked`, in Chrome's words for it. Chrome's own list
// folds some into others and leaves out those it has no warning for; this
// names every one. The widest come first: the shell's list scrolls, and an
// extension that asks for enough harmless ones could push the rest out of
// sight.
std::vector<std::string> PermissionLines(
    const extensions::PermissionSet& asked) {
  std::vector<std::string> lines;
  const auto add = [&lines](std::string line) {
    if (!std::ranges::contains(lines, line)) {
      lines.push_back(std::move(line));
    }
  };
  const auto add_messages = [&add](const extensions::PermissionIDSet& ids) {
    const extensions::PermissionMessages messages =
        extensions::PermissionMessageProvider::Get()->GetPermissionMessages(
            ids);
    for (const extensions::PermissionMessage& message : messages) {
      std::u16string line = message.message();
      if (!message.submessages().empty()) {
        line = base::StrCat(
            {line, u": ", base::JoinString(message.submessages(), u", ")});
      }
      add(base::UTF16ToUTF8(line));
    }
    return !messages.empty();
  };

  const bool every_site =
      asked.ShouldWarnAllHosts(/*include_api_permissions=*/false);
  if (every_site) {
    add_messages({extensions::mojom::APIPermissionID::kHostsAll});
  }
  std::vector<std::string> features;
  for (const extensions::APIPermission* permission : asked.apis()) {
    if (!add_messages(permission->GetPermissions())) {
      features.push_back(
          base::StrCat({"Use the \"", permission->name(), "\" feature"}));
    }
  }
  for (const URLPattern& pattern : asked.effective_hosts()) {
    if (every_site && (pattern.MatchesScheme(url::kHttpScheme) ||
                       pattern.MatchesScheme(url::kHttpsScheme))) {
      continue;
    }
    extensions::PermissionIDSet host;
    host.insert(extensions::mojom::APIPermissionID::kHostReadWrite,
                base::UTF8ToUTF16(pattern.GetAsString()));
    add_messages(host);
  }
  for (std::string& feature : features) {
    add(std::move(feature));
  }
  return lines;
}

// The tab to ask `function`'s question on: the caller's own, or for a caller
// in none, such as a worker or an action's popup, the profile's active tab.
// Null with no tab, as an Electron app's window is none.
WebViewGuest* TabToAskOn(ExtensionFunction& function) {
  DomicileWindowController* desk =
      DomicileWindowController::Find(function.browser_context());
  if (!desk) {
    return nullptr;
  }
  content::WebContents* sender = function.GetSenderWebContents();
  content::WebContents* tab = sender && desk->WindowOf(*sender)
                                  ? sender
                                  : desk->CurrentWindow().GetActiveTab();
  return tab ? WebViewGuest::FromWebContents(tab) : nullptr;
}

// chrome.permissions.request's AskOverride. Answers yes only for the shell's
// accept() of this prompt, on an unlocked desk.
bool AskForPermissions(ExtensionFunction& function,
                       const extensions::PermissionSet& asked,
                       base::OnceCallback<void(bool)> answered) {
  WebViewGuest* guest = TabToAskOn(function);
  if (!guest) {
    return false;
  }
  // A new prompt takes the place of an open one, under a pointer that may be
  // about to press the old one's yes.
  if (DeskLock::IsLocked() || guest->IsAskingPrompt()) {
    std::move(answered).Run(false);
    return true;
  }
  guest->AskPrompt(
      MakePrompt(Kind::kExtensionPermissions, function.extension()->url(),
                 function.extension()->name(), PermissionLines(asked)),
      base::BindOnce(
          [](base::OnceCallback<void(bool)> answered, bool accepted, int,
             std::string) {
            std::move(answered).Run(accepted && !DeskLock::IsLocked());
          },
          std::move(answered)));
  return true;
}

}  // namespace

void UseTheShellForPrompts() {
  FileContext::DomicilePrompts files;
  files.ask_access = &AskFileAccess;
  files.ask_restricted = &AskRestrictedFolder;
  files.ask_dangerous = &AskDangerousFile;
  FileContext::SetDomicilePrompts(files);
  SetShowSSLClientCertificateSelectorHookForTest(
      base::BindRepeating(&AskForCertificate));
  ChromeBluetoothDelegateImplClient::SetPairPromptOverride(&AskToPair);
  ExtensionInstallPrompt::SetDefaultShowDialogOverride(
      base::BindRepeating(&AskAboutExtension));
  extensions::PermissionsRequestFunction::SetAskOverride(&AskForPermissions);
}

}  // namespace domicile
