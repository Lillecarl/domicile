// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/modules/domicile/domicile_shell.h"

#include <iterator>
#include <tuple>
#include <utility>

#include "base/functional/callback.h"
#include "components/domicile/common/domicile_scheme.h"
#include "third_party/blink/public/mojom/origin_trials/origin_trial_feature.mojom-shared.h"
#include "third_party/blink/renderer/bindings/core/v8/script_evaluation_result.h"
#include "third_party/blink/renderer/bindings/core/v8/script_function.h"
#include "third_party/blink/renderer/bindings/core/v8/to_v8_traits.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_binding_for_core.h"
#include "third_party/blink/renderer/bindings/core/v8/v8_script_runner.h"
#include "third_party/blink/renderer/core/dom/document.h"
#include "third_party/blink/renderer/core/dom/element_traversal.h"
#include "third_party/blink/renderer/core/dom/events/native_event_listener.h"
#include "third_party/blink/renderer/core/event_type_names.h"
#include "third_party/blink/renderer/core/html/html_meta_element.h"
#include "third_party/blink/renderer/core/loader/render_blocking_resource_manager.h"
#include "third_party/blink/renderer/core/origin_trials/origin_trial_context.h"
#include "third_party/blink/renderer/core/script/classic_script.h"
#include "third_party/blink/renderer/modules/domicile/domicile_focus_regions.h"
#include "third_party/blink/renderer/modules/domicile/domicile_host.h"
#include "third_party/blink/renderer/modules/domicile/domicile_layer_script.h"
#include "third_party/blink/renderer/platform/bindings/script_state.h"
#include "third_party/blink/renderer/platform/bindings/v8_binding.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/wtf/functional.h"

namespace blink {

namespace {

// The meta element the shell document names its module in. See
// ShellURLLoaderFactory::ShellDocument, which writes it.
constexpr char kModuleMetaName[] = "domicile-shell-module";

// And the ShellSource serial it was served for, which goes back to the
// browser with whether the module ran.
constexpr char kSerialMetaName[] = "domicile-shell-serial";

// What runs the shell, as JavaScript: a function of the module's URL, the
// host, the desktop layer and `drawn`, evaluated without binding it to any
// name -- see DomicileShell. The layer makes the host the typed `Domicile`
// that `Shell` is handed; see EvaluateDomicileLayer.
//
// A module with no `Shell` but a `HostShell` is handed the host itself. Only
// the engine's guards (`scripts/guard-*.js`) export one: they test the host,
// and the layer over it is the SDK's to test.
//
// It calls `drawn` however it ends: once `Shell` returns, or once it has said
// why the shell did not run, with what it said. The document draws nothing
// until then, and the report has to show. The browser hears which, so a
// `domicile load-shell` can put the old shell back (ShellSwap).
//
// AND IT REPORTS ITS OWN SHELL FAILING. A module that 404s, will not parse,
// throws on its first line, has no `Shell`, or whose `Shell` throws, would
// leave the window blank and every log silent: the engine served what it was
// asked for, the compositor only knows it is waiting, and the shell never ran
// to say anything. So each of those is said on the screen as well as on the
// console -- `--app` has no tab strip to open devtools from -- with
// `textContent` rather than markup, because the text has a filename and an
// exception message in it, both from outside.
//
// ONLY UNTIL `Shell` RETURNS. After that the page belongs to the shell, and a
// report painted over a working desktop would be worse than the blank window
// this exists to replace. An async `Shell` that rejects is said too, since it
// fails after it returned: on the console, and on the screen while the shell
// has drawn nothing.
constexpr char kRunShell[] = R"js((async (module, host, layer, drawn) => {
  let failure;
  const say = (what) => {
    failure = what;
    console.error("domicile: " + what);
    const said = document.createElement("pre");
    said.textContent = "domicile: " + what;
    said.setAttribute("style", "position:fixed;inset:0;margin:0;padding:16px;" +
      "overflow:auto;white-space:pre-wrap;font:13px/1.5 monospace;" +
      "background:#2b0b0b;color:#ffd7d7;z-index:2147483647");
    document.body.append(said);
  };
  try {
    const shell = await import(module).catch((failure) => {
      say("the shell module at " + module + " did not load: " + failure +
        ". The engine serves it out of --domicile-shell-root under the name " +
        "--domicile-shell-module gave; a module that imports a file which " +
        "is not there, will not parse, or throws while it loads fails here " +
        "too.");
    });
    if (shell === undefined) {
      return;
    }
    if (typeof shell.Shell === "function") {
      let desktop;
      try {
        desktop = layer.desktop(host);
      } catch (failure) {
        say("the engine could not build the desktop to hand the shell: " +
          failure);
        return;
      }
      try {
        const returned = shell.Shell(document.body, desktop);
        if (typeof returned?.then === "function") {
          returned.then(undefined, (failure) => {
            const what = "the shell's Shell rejected: " + failure;
            if (document.body.childElementCount === 0) {
              say(what);
            } else {
              console.error("domicile: " + what);
            }
          });
        }
      } catch (failure) {
        say("the shell's Shell threw: " + failure);
      }
    } else if (typeof shell.HostShell === "function") {
      try {
        shell.HostShell(document.body, host);
      } catch (failure) {
        say("the shell's HostShell threw: " + failure);
      }
    } else {
      say("the shell module at " + module + " has no Shell export. A shell " +
        "is a module whose Shell export is a function, which Domicile calls " +
        "with the element to draw in and the desktop.");
    }
  } finally {
    drawn(failure);
  }
}))js";

// The document finished parsing.
class DocumentParsed final : public NativeEventListener {
 public:
  explicit DocumentParsed(base::RepeatingClosure run) : run_(std::move(run)) {}

  void Invoke(ExecutionContext*, Event*) override { run_.Run(); }

 private:
  const base::RepeatingClosure run_;
};

// Lets the shell's document draw, and tells the browser whether the shell
// ran: `drawn` in kRunShell, with why it did not or undefined.
class ShellDrawn final : public ScriptFunction {
 public:
  explicit ShellDrawn(DomicileShell& shell) : shell_(shell) {}

  ScriptValue Call(ScriptState* script_state, ScriptValue failure) override {
    shell_->LetTheDocumentDraw();
    const v8::Local<v8::Value> why = failure.V8Value();
    if (why->IsString()) {
      shell_->Desktop().ReportShellFailed(
          shell_->Serial(),
          ToCoreString(script_state->GetIsolate(), why.As<v8::String>()));
    } else {
      shell_->Desktop().ReportShellRan(shell_->Serial());
    }
    return ScriptValue();
  }

  void Trace(Visitor* visitor) const override {
    visitor->Trace(shell_);
    ScriptFunction::Trace(visitor);
  }

 private:
  const Member<DomicileShell> shell_;
};

// The content of the document's meta element named `name`, or a null String
// for a document with none.
String MetaContent(Document& document, const char* name) {
  for (HTMLMetaElement& meta :
       Traversal<HTMLMetaElement>::DescendantsOf(document)) {
    if (meta.GetName() == name) {
      return meta.Content();
    }
  }
  return String();
}

// The module the document names, resolved against it, or an empty URL for a
// document that names none.
KURL ModuleOf(Document& document) {
  const String module = MetaContent(document, kModuleMetaName);
  return module.IsNull() ? KURL() : document.CompleteURL(module);
}

}  // namespace

// static
const char DomicileShell::kSupplementName[] = "DomicileShell";

// static
void DomicileShell::Install(LocalDOMWindow& window) {
  const KURL& url = window.Url();
  if (!url.ProtocolIs(domicile::kDomicileScheme) ||
      url.Host() != StringView(domicile::kDomicileShellHost)) {
    return;
  }
  // <app> and canvas.embedExternalSurface() exist only here, and <webview>
  // here and in an app's document (DomicileApp). See DomicileExternalSurface
  // and DomicileWebView in runtime_enabled_features.json5.
  window.GetOriginTrialContext()->AddFeature(
      mojom::blink::OriginTrialFeature::kDomicileExternalSurface);
  window.GetOriginTrialContext()->AddFeature(
      mojom::blink::OriginTrialFeature::kDomicileWebView);
  // The window object is cleared more than once for some documents; the
  // shell runs once.
  if (Supplement<LocalDOMWindow>::From<DomicileShell>(window)) {
    return;
  }
  // Only an HTML document has one. An SVG or XML file of the shell's, shown in
  // a frame, runs no shell.
  RenderBlockingResourceManager* manager =
      window.document()->GetRenderBlockingResourceManager();
  if (!manager) {
    return;
  }
  auto* shell = MakeGarbageCollected<DomicileShell>(window);
  ProvideTo(window, shell);
  shell->parsed_listener_ = MakeGarbageCollected<DocumentParsed>(
      BindRepeating(&DomicileShell::Run, WrapWeakPersistent(shell)));
  window.document()->addEventListener(event_type_names::kDOMContentLoaded,
                                      shell->parsed_listener_.Get());
  // Held until the shell has run, so the first frame is the shell's. Drawn
  // sooner, the page is empty and white while the module loads, and the view
  // transition from the shell before (the splash) fades into that.
  manager->AddPendingDomicileShell();
}

DomicileShell::DomicileShell(LocalDOMWindow& window)
    : Supplement<LocalDOMWindow>(window) {}

void DomicileShell::LetTheDocumentDraw() {
  GetSupplementable()
      ->document()
      ->GetRenderBlockingResourceManager()
      ->RemovePendingDomicileShell();
}

const String& DomicileShell::Serial() const {
  return serial_;
}

DomicileHost& DomicileShell::Desktop() const {
  CHECK(desktop_);
  return *desktop_;
}

void DomicileShell::Run() {
  LocalDOMWindow* window = GetSupplementable();
  Document* document = window->document();
  document->removeEventListener(event_type_names::kDOMContentLoaded,
                                parsed_listener_.Get(), /*use_capture=*/false);
  const KURL module = ModuleOf(*document);
  // Empty, never null, for a page with no serial: the mojom string is not
  // nullable, and no swap waits on such a page.
  serial_ = MetaContent(*document, kSerialMetaName);
  if (serial_.IsNull()) {
    serial_ = g_empty_string;
  }
  if (!module.IsValid() || !window->GetFrame()) {
    LetTheDocumentDraw();
    return;
  }
  // Before the shell draws, so its first frame's regions reach the browser.
  focus_regions_ = MakeGarbageCollected<DomicileFocusRegions>(*window);
  focus_regions_->Start();

  ScriptState* script_state = ToScriptStateForMainWorld(window->GetFrame());
  if (!script_state) {
    LetTheDocumentDraw();
    return;
  }
  ScriptState::Scope scope(script_state);
  v8::Isolate* isolate = script_state->GetIsolate();

  // The document's own URL as the script's, so `import()` resolves and is
  // fetched as the shell document's own request -- which is what
  // ShellURLLoaderFactory answers.
  v8::Local<v8::Value> run =
      ClassicScript::Create(kRunShell, window->Url(), window->Url(),
                            ScriptFetchOptions())
          ->RunScriptAndReturnValue(window)
          .GetSuccessValueOrEmpty();
  if (run.IsEmpty() || !run->IsFunction()) {
    LetTheDocumentDraw();
    return;
  }

  // Kept here as well as in the shell's hands: the channel is the desktop's
  // for the life of the document, whether or not the shell holds on to it.
  desktop_ = MakeGarbageCollected<DomicileHost>(*window);
  // Before the shell runs, so the desktop's listeners come before its own.
  desktop_->RouteInput();
  // Undefined if the layer threw, which kRunShell reports.
  v8::Local<v8::Value> layer = EvaluateDomicileLayer(*window);
  v8::Local<v8::Value> arguments[] = {
      V8String(isolate, module.GetString()),
      ToV8Traits<DomicileHost>::ToV8(script_state, desktop_.Get()),
      layer.IsEmpty() ? v8::Undefined(isolate).As<v8::Value>() : layer,
      MakeGarbageCollected<ShellDrawn>(*this)->ToV8Function(script_state),
  };
  std::ignore = V8ScriptRunner::CallFunction(
      run.As<v8::Function>(), window, v8::Undefined(isolate),
      std::size(arguments), arguments, isolate);
}

void DomicileShell::Trace(Visitor* visitor) const {
  visitor->Trace(parsed_listener_);
  visitor->Trace(desktop_);
  visitor->Trace(focus_regions_);
  Supplement<LocalDOMWindow>::Trace(visitor);
}

}  // namespace blink
