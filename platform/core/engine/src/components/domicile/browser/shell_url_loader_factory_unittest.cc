// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/shell_url_loader_factory.h"

#include <optional>
#include <string>

#include "base/files/file_path.h"
#include "base/test/task_environment.h"
#include "components/domicile/common/domicile_scheme.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/net_errors.h"
#include "net/http/http_response_headers.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"
#include "services/network/test/test_url_loader_client.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_util.h"

namespace domicile {
namespace {

// Most tests cover refusals: a resolver that accepts too much exposes the
// filesystem.

base::FilePath Root() {
  return base::FilePath("/opt/domicile/shell");
}

bool Resolve(const std::string& url, base::FilePath* out) {
  return ShellURLLoaderFactory::ResolveShellPath(Root(), GURL(url), out);
}

TEST(ShellURLLoaderFactoryTest, ResolvesAFileUnderTheRoot) {
  base::FilePath path;
  ASSERT_TRUE(Resolve("domicile://shell/main.js", &path));
  EXPECT_EQ(path, Root().Append("main.js"));
}

TEST(ShellURLLoaderFactoryTest, ResolvesANestedFile) {
  base::FilePath path;
  ASSERT_TRUE(Resolve("domicile://shell/assets/icon.svg", &path));
  EXPECT_EQ(path, Root().Append("assets").Append("icon.svg"));
}

TEST(ShellURLLoaderFactoryTest, BareRootIsNotAFile) {
  // The bare root is the generated document, never a file such as index.html.
  base::FilePath path;
  EXPECT_FALSE(Resolve("domicile://shell/", &path));
}

TEST(ShellURLLoaderFactoryTest, RefusesAnotherHost) {
  base::FilePath path;
  EXPECT_FALSE(Resolve("domicile://elsewhere/main.js", &path));
}

TEST(ShellURLLoaderFactoryTest, RefusesAnotherScheme) {
  base::FilePath path;
  EXPECT_FALSE(Resolve("https://shell/main.js", &path));
}

TEST(ShellURLLoaderFactoryTest, PlainTraversalCannotEscape) {
  // GURL normalizes `..` away, so this resolves to "/etc/passwd" under the
  // root. The test asserts containment, not refusal.
  base::FilePath path;
  ASSERT_TRUE(Resolve("domicile://shell/../../etc/passwd", &path));
  EXPECT_TRUE(Root().IsParent(path));
  EXPECT_EQ(path, Root().Append("etc").Append("passwd"));
}

TEST(ShellURLLoaderFactoryTest, AnythingResolvedIsInsideTheRoot) {
  // The core invariant: any accepted path is under the root.
  for (const char* url : {
           "domicile://shell/main.js",
           "domicile://shell/../../etc/passwd",
           "domicile://shell/assets/../../../etc/passwd",
           "domicile://shell/./main.js",
           "domicile://shell//main.js",
           "domicile://shell/a/b/c/../../d.js",
       }) {
    base::FilePath path;
    if (Resolve(url, &path)) {
      EXPECT_TRUE(Root().IsParent(path)) << url << " escaped to " << path;
    }
  }
}

TEST(ShellURLLoaderFactoryTest, RefusesEscapedTraversal) {
  // Requires decoding before the ReferencesParent() check.
  base::FilePath path;
  EXPECT_FALSE(Resolve("domicile://shell/%2e%2e%2f%2e%2e%2fetc/passwd", &path));
}

TEST(ShellURLLoaderFactoryTest, TraversalInTheMiddleCannotEscape) {
  // GURL collapses this too; assert containment.
  base::FilePath path;
  ASSERT_TRUE(Resolve("domicile://shell/assets/../../../etc/passwd", &path));
  EXPECT_TRUE(Root().IsParent(path));
}

TEST(ShellURLLoaderFactoryTest, RefusesAnEmbeddedNul) {
  // The filesystem would stop at the NUL and open "index.html".
  base::FilePath path;
  EXPECT_FALSE(Resolve("domicile://shell/index.html%00.png", &path));
}

TEST(ShellURLLoaderFactoryTest, RefusesEverythingWithoutARoot) {
  // No --domicile-shell-root.
  base::FilePath path;
  EXPECT_FALSE(ShellURLLoaderFactory::ResolveShellPath(
      base::FilePath(), GURL("domicile://shell/main.js"), &path));
}

base::FilePath Home() {
  return base::FilePath("/home/you");
}

bool ResolveHome(const std::string& url, base::FilePath* out) {
  return ShellURLLoaderFactory::ResolveHomePath(Home(), GURL(url), out);
}

TEST(ShellURLLoaderFactoryTest, ResolvesAFileUnderHome) {
  // The launcher previews files by the path the compositor's search returned.
  base::FilePath path;
  ASSERT_TRUE(ResolveHome("domicile://home/Pictures/cat%20one.png", &path));
  EXPECT_EQ(path, Home().Append("Pictures").Append("cat one.png"));
}

TEST(ShellURLLoaderFactoryTest, RefusesADotfileUnderHome) {
  // Matches the compositor's index, which skips dotfiles. This keeps keys and
  // tokens unreachable, escaped or not.
  base::FilePath path;
  EXPECT_FALSE(ResolveHome("domicile://home/.ssh/id_ed25519", &path));
  EXPECT_FALSE(ResolveHome("domicile://home/src/.git/HEAD", &path));
  EXPECT_FALSE(ResolveHome("domicile://home/%2essh/id_ed25519", &path));
}

TEST(ShellURLLoaderFactoryTest, HomeAndShellAreTwoPlaces) {
  // Each resolver answers for its own host only, so neither root can be
  // reached through the other's name.
  base::FilePath path;
  EXPECT_FALSE(ResolveHome("domicile://shell/main.js", &path));
  EXPECT_FALSE(Resolve("domicile://home/main.js", &path));
}

TEST(ShellURLLoaderFactoryTest, AnythingResolvedUnderHomeIsInsideIt) {
  for (const char* url : {
           "domicile://home/../../etc/passwd",
           "domicile://home/a/../../b.png",
           "domicile://home//etc/passwd",
       }) {
    base::FilePath path;
    if (ResolveHome(url, &path)) {
      EXPECT_TRUE(Home().IsParent(path)) << url;
    }
  }
}

TEST(ShellURLLoaderFactoryTest, OnlyTheShellMayAskForHome) {
  // A page that could load domicile://home/ in an <img> would learn which files
  // exist.
  //
  // Register the scheme as standard, as ChromeContentClient does in the
  // engine. Otherwise the shell's origin is opaque and the refusals below
  // would pass for the wrong reason.
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  const url::Origin shell = url::Origin::Create(GURL("domicile://shell/"));
  EXPECT_TRUE(ShellURLLoaderFactory::MayReadHome(shell, /*desk_locked=*/false));
  EXPECT_FALSE(ShellURLLoaderFactory::MayReadHome(
      url::Origin::Create(GURL("https://example.com/")), false));
  EXPECT_FALSE(ShellURLLoaderFactory::MayReadHome(
      url::Origin::Create(GURL("domicile://home/")), false));
  EXPECT_FALSE(ShellURLLoaderFactory::MayReadHome(std::nullopt, false));

  // A locked desk serves nothing from home, matching the compositor's rule for
  // `search_files` and the shell's reads of the home.
  EXPECT_FALSE(ShellURLLoaderFactory::MayReadHome(shell, /*desk_locked=*/true));
}

TEST(ShellDocumentTest, DeclaresACharset) {
  EXPECT_NE(ShellURLLoaderFactory::ShellDocument("shell.js", 0)
                .find("charset=\"utf-8\""),
            std::string::npos);
}

TEST(ShellDocumentTest, DeclaresAViewport) {
  // Without it, layout and compositor coordinates disagree by a scale factor.
  EXPECT_NE(ShellURLLoaderFactory::ShellDocument("shell.js", 0)
                .find("width=device-width, initial-scale=1"),
            std::string::npos);
}

TEST(ShellDocumentTest, HasNoBodyMargin) {
  // A body margin would offset every window from where the compositor puts it.
  EXPECT_NE(ShellURLLoaderFactory::ShellDocument("shell.js", 0).find("margin: 0"),
            std::string::npos);
}

TEST(ShellDocumentTest, NamesTheModuleItsShellIsIn) {
  // Blink's DomicileShell reads this element and runs the module.
  const std::string document = ShellURLLoaderFactory::ShellDocument("shell.js", 0);
  EXPECT_NE(document.find("<meta content=\"./shell.js\" "
                          "name=\"domicile-shell-module\" />"),
            std::string::npos);
}

TEST(ShellDocumentTest, NamesTheSerialItWasServedFor) {
  // DomicileShell reports it back, so a swap hears only its own document.
  const std::string document =
      ShellURLLoaderFactory::ShellDocument("shell.js", 42);
  EXPECT_NE(document.find("<meta content=\"42\" "
                          "name=\"domicile-shell-serial\" />"),
            std::string::npos);
}

TEST(ShellDocumentTest, RunsNoScriptOfItsOwn) {
  // A page script could only reach the desktop through a global that every
  // script could read. The engine hands the desktop to the shell instead.
  const std::string document = ShellURLLoaderFactory::ShellDocument("shell.js", 0);
  EXPECT_EQ(document.find("<script"), std::string::npos);
  EXPECT_EQ(document.find("navigator.domicile"), std::string::npos);
}

TEST(ShellDocumentTest, RunsScriptOnlyFromTheShellRoot) {
  // Markup injected through a notification body, window title or file name
  // must not run with the desktop.
  const network::mojom::URLResponseHeadPtr head =
      ShellURLLoaderFactory::ShellDocumentHead();
  ASSERT_TRUE(head->headers);
  EXPECT_EQ(head->headers->GetNormalizedHeader("Content-Security-Policy")
                .value_or(""),
            "script-src 'self' 'wasm-unsafe-eval'");
}

TEST(ShellDocumentTest, CrossfadesFromTheShellBefore) {
  // `load_shell` navigates the window instead of reloading it, so Blink runs
  // a cross-document view transition when both documents opt in. Every shell
  // document is this one, so the splash crossfades into the built shell.
  const std::string document = ShellURLLoaderFactory::ShellDocument("shell.js", 0);
  EXPECT_NE(document.find("@view-transition {\n        navigation: auto;"),
            std::string::npos);
}

TEST(ShellDocumentTest, IsNeverReusedFromTheMemoryCache) {
  // A shell is loaded by a navigation, not a cache-bypassing reload, and
  // Blink caches non-HTTP responses without limit.
  const network::mojom::URLResponseHeadPtr head =
      ShellURLLoaderFactory::ShellDocumentHead();
  ASSERT_TRUE(head->headers);
  EXPECT_TRUE(head->headers->HasHeaderValue("Cache-Control", "no-store"));
}

TEST(ShellURLLoaderFactoryTest, ShellFilesAreNeverReusedFromTheMemoryCache) {
  // A rebuilt shell keeps its file names, so a cached module from the shell
  // before would run in place of the new one.
  const scoped_refptr<net::HttpResponseHeaders> headers =
      ShellURLLoaderFactory::ShellFileHeaders();
  ASSERT_TRUE(headers);
  EXPECT_TRUE(headers->HasHeaderValue("Cache-Control", "no-store"));
  // The file loader adds to these per request, so each is its own.
  EXPECT_NE(headers, ShellURLLoaderFactory::ShellFileHeaders());
}

TEST(ShellDocumentTest, HandsTheShellAnEmptyBody) {
  // `mount-point.test.ts` uses the same empty body as a fixture.
  const std::string document = ShellURLLoaderFactory::ShellDocument("shell.js", 0);
  EXPECT_NE(document.find("<body></body>"), std::string::npos);
}

TEST(ShellDocumentTest, EncodesTheModuleName) {
  // The name comes from disk; it must not be able to end the attribute.
  const std::string document =
      ShellURLLoaderFactory::ShellDocument("a\"><script>b.js", 0);
  EXPECT_EQ(document.find("<script>b.js"), std::string::npos);
  EXPECT_EQ(document.find("a\""), std::string::npos);
}

TEST(ShellDocumentTest, NamesNothingAShellCouldCollideWith) {
  // Any id here is in the shell's namespace. `shell-manganese`'s `mountPoint`,
  // for example, looks up the id `domicile-shell`.
  const std::string document = ShellURLLoaderFactory::ShellDocument("shell.js", 0);
  EXPECT_EQ(document.find("id="), std::string::npos);
}

TEST(ShellDocumentTest, LeavesAHashInAFilenameAlone) {
  // An unencoded `#` would start a fragment, so the browser would request
  // only the part before it.
  const std::string document = ShellURLLoaderFactory::ShellDocument("a#b.js", 0);
  EXPECT_EQ(document.find("a#b.js"), std::string::npos);
  EXPECT_NE(document.find("a%23b.js"), std::string::npos);
}

// An app module's files, served from its own root at its own host. See
// docs/architecture/APP-MODULES.md.

constexpr char kAppHost[] = "app-3f34b27d8967e876d882c16c62df92be";

base::FilePath AppRoot() {
  return base::FilePath("/opt/notes");
}

TEST(ShellURLLoaderFactoryTest, ResolvesAnAppsFileUnderItsRoot) {
  base::FilePath path;
  ASSERT_TRUE(ShellURLLoaderFactory::ResolveAppPath(
      AppRoot(), kAppHost,
      GURL(std::string("domicile://") + kAppHost + "/assets/notes.js"),
      &path));
  EXPECT_EQ(path, AppRoot().Append("assets").Append("notes.js"));
}

TEST(ShellURLLoaderFactoryTest, AnAppServesNothingAtAnotherHost) {
  base::FilePath path;
  EXPECT_FALSE(ShellURLLoaderFactory::ResolveAppPath(
      AppRoot(), kAppHost, GURL("domicile://shell/notes.js"), &path));
  EXPECT_FALSE(ShellURLLoaderFactory::ResolveAppPath(
      AppRoot(), kAppHost,
      GURL("domicile://app-00000000000000000000000000000000/notes.js"),
      &path));
}

// The modes a page's fetch(), XMLHttpRequest, <img> and import() use.
constexpr network::mojom::RequestMode kPageModes[] = {
    network::mojom::RequestMode::kCors,
    network::mojom::RequestMode::kNoCors,
    network::mojom::RequestMode::kSameOrigin,
};

TEST(ShellURLLoaderFactoryTest, AnOriginMayReadItsOwnFiles) {
  // The splash's fetch("progress.json") and an app's fetch of its own data.
  // Registered as ChromeContentClient does, or every origin here is opaque.
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  const GURL app_file(std::string("domicile://") + kAppHost + "/notes.json");
  for (const network::mojom::RequestMode mode : kPageModes) {
    EXPECT_TRUE(ShellURLLoaderFactory::MayReadFiles(
        mode, url::Origin::Create(GURL("domicile://shell/")),
        GURL("domicile://shell/progress.json")))
        << mode;
    EXPECT_TRUE(ShellURLLoaderFactory::MayReadFiles(
        mode, url::Origin::Create(app_file), app_file))
        << mode;
  }
}

TEST(ShellURLLoaderFactoryTest, NoOtherOriginMayReadTheShellsFiles) {
  // The scheme supports the Fetch API, so this is what keeps the shell's files
  // from an app.
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  const std::optional<url::Origin> others[] = {
      url::Origin::Create(GURL("https://example.com/")),
      url::Origin::Create(GURL(std::string("domicile://") + kAppHost + "/")),
      url::Origin::Create(GURL("domicile://home/")),
      url::Origin(),
      std::nullopt,
  };
  for (const std::optional<url::Origin>& other : others) {
    for (const network::mojom::RequestMode mode : kPageModes) {
      EXPECT_FALSE(ShellURLLoaderFactory::MayReadFiles(
          mode, other, GURL("domicile://shell/progress.json")))
          << (other ? other->Serialize() : "no initiator") << " " << mode;
    }
  }
}

TEST(ShellURLLoaderFactoryTest, TheShellMayNotReadAnAppsFiles) {
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  EXPECT_FALSE(ShellURLLoaderFactory::MayReadFiles(
      network::mojom::RequestMode::kCors,
      url::Origin::Create(GURL("domicile://shell/")),
      GURL(std::string("domicile://") + kAppHost + "/notes.json")));
}

TEST(ShellURLLoaderFactoryTest, ANavigationIsLeftToTheNavigationsGates) {
  // `--app=domicile://shell/` has no initiator. A site's navigation to the
  // scheme is refused before it gets here: the scheme is not web-safe, and
  // MayShowInWebView keeps it out of a <webview>.
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  EXPECT_TRUE(ShellURLLoaderFactory::MayReadFiles(
      network::mojom::RequestMode::kNavigate, std::nullopt,
      GURL("domicile://shell/")));
}

// How the factory CreateForPage makes for `page` answers a request for `url`.
// There is no shell root, so a request it allows fails as ERR_INVALID_URL.
int AnswerTo(const char* page,
             const std::string& url,
             network::mojom::RequestMode mode,
             const std::optional<url::Origin>& initiator) {
  mojo::Remote<network::mojom::URLLoaderFactory> factory(
      ShellURLLoaderFactory::CreateForPage(base::FilePath(),
                                           url::Origin::Create(GURL(page))));
  network::ResourceRequest request;
  request.url = GURL(url);
  request.mode = mode;
  request.request_initiator = initiator;
  mojo::PendingRemote<network::mojom::URLLoader> loader;
  network::TestURLLoaderClient client;
  factory->CreateLoaderAndStart(
      loader.InitWithNewPipeAndPassReceiver(), /*request_id=*/0, /*options=*/0,
      request, client.CreateRemote(),
      net::MutableNetworkTrafficAnnotationTag(MISSING_TRAFFIC_ANNOTATION));
  client.RunUntilComplete();
  return client.completion_status().error_code;
}

TEST(ShellURLLoaderFactoryTest, APagesFactoryIgnoresWhoARequestSaysItIs) {
  base::test::TaskEnvironment task_environment;
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  const url::Origin shell = url::Origin::Create(GURL("domicile://shell/"));
  const std::string app = std::string("domicile://") + kAppHost + "/";
  for (const char* page : {app.c_str(), "https://example.com/"}) {
    EXPECT_EQ(AnswerTo(page, "domicile://home/notes.txt",
                       network::mojom::RequestMode::kNoCors, shell),
              net::ERR_ACCESS_DENIED)
        << page;
    EXPECT_EQ(AnswerTo(page, "domicile://shell/progress.json",
                       network::mojom::RequestMode::kCors, shell),
              net::ERR_ACCESS_DENIED)
        << page;
    EXPECT_EQ(AnswerTo(page, "domicile://shell/progress.json",
                       network::mojom::RequestMode::kNavigate, std::nullopt),
              net::ERR_ACCESS_DENIED)
        << page;
  }
}

TEST(ShellURLLoaderFactoryTest, APagesFactoryServesThePagesOwnOrigin) {
  base::test::TaskEnvironment task_environment;
  url::ScopedSchemeRegistryForTests scheme_registry;
  url::AddStandardScheme(kDomicileScheme, url::SCHEME_WITH_HOST);

  const url::Origin shell = url::Origin::Create(GURL("domicile://shell/"));
  for (const network::mojom::RequestMode mode : kPageModes) {
    EXPECT_EQ(AnswerTo("domicile://shell/", "domicile://shell/progress.json",
                       mode, shell),
              net::ERR_INVALID_URL)
        << mode;
    // Allowed, then refused as a dotfile.
    EXPECT_EQ(AnswerTo("domicile://shell/", "domicile://home/.profile", mode,
                       shell),
              net::ERR_INVALID_URL)
        << mode;
    const std::string app = std::string("domicile://") + kAppHost + "/";
    EXPECT_EQ(AnswerTo(app.c_str(), app + "notes.json", mode,
                       url::Origin::Create(GURL(app))),
              net::ERR_INVALID_URL)
        << mode;
  }
}

TEST(AppDocumentTest, NamesTheModuleItsAppIsIn) {
  // Blink's DomicileApp reads this element and runs the module's `main`.
  const std::string document = ShellURLLoaderFactory::AppDocument("notes.js");
  EXPECT_NE(document.find("<meta content=\"./notes.js\" "
                          "name=\"domicile-app-module\" />"),
            std::string::npos);
  EXPECT_EQ(document.find("domicile-shell-module"), std::string::npos);
  EXPECT_EQ(document.find("<script"), std::string::npos);
}

TEST(AppDocumentTest, EncodesTheModuleName) {
  const std::string document =
      ShellURLLoaderFactory::AppDocument("a\"><script>b.js");
  EXPECT_EQ(document.find("<script>b.js"), std::string::npos);
}

TEST(AppDocumentTest, LeavesTheScriptPolicyToTheApp) {
  // An app may load code from anywhere, as a native program may. See
  // docs/architecture/APP-MODULES.md.
  const network::mojom::URLResponseHeadPtr head =
      ShellURLLoaderFactory::AppDocumentHead();
  ASSERT_TRUE(head->headers);
  EXPECT_FALSE(head->headers->HasHeader("Content-Security-Policy"));
  EXPECT_TRUE(head->headers->HasHeaderValue("Cache-Control", "no-store"));
}

}  // namespace
}  // namespace domicile
