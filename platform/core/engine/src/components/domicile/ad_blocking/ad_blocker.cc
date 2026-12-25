// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/ad_blocking/ad_blocker.h"

#include <algorithm>
#include <cstdint>
#include <iterator>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/check.h"
#include "base/files/file_path.h"
#include "base/json/json_reader.h"
#include "base/memory/ptr_util.h"
#include "base/numerics/safe_conversions.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "components/domicile/ad_blocking/filter_engine.rs.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace domicile {

namespace {

using network::mojom::RequestDestination;

rust::Str Str(std::string_view text) {
  return rust::Str(text.data(), text.size());
}

// Whether `url` is another site's than `page`'s, by registrable domain, as
// cookies count sites.
bool IsThirdParty(const GURL& url, const GURL& page) {
  return !net::registry_controlled_domains::SameDomainOrHost(
      url, page, net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES);
}

rust::Vec<rust::String> RustStrings(const std::vector<std::string>& strings) {
  rust::Vec<rust::String> out;
  out.reserve(strings.size());
  for (const std::string& each : strings) {
    // Class and id names come from a page, which may hold anything; rust
    // strings must be UTF-8, and a selector that isn't matches no rule.
    if (base::IsStringUTF8(each)) {
      out.push_back(rust::String(each));
    }
  }
  return out;
}

void AddAll(std::set<std::string>& into,
            const rust::Vec<rust::String>& from) {
  for (const rust::String& each : from) {
    into.insert(std::string(each));
  }
}

rust::Vec<rust::String> RustStringsOf(const std::vector<std::string>& strings) {
  rust::Vec<rust::String> out;
  out.reserve(strings.size());
  for (const std::string& each : strings) {
    out.push_back(rust::String(each));
  }
  return out;
}

// The strings in `list`, or nothing if it holds anything else, or a string
// that is not UTF-8.
std::optional<std::vector<std::string>> StringsIn(const base::ListValue& list) {
  std::vector<std::string> strings;
  for (const base::Value& each : list) {
    if (!each.is_string() || !base::IsStringUTF8(each.GetString())) {
      return std::nullopt;
    }
    strings.push_back(each.GetString());
  }
  return strings;
}

rust::Box<ad_blocking::FilterEngine> EngineOf(
    const std::vector<AdBlocker::List>& lists,
    const rust::Vec<ad_blocking::Scriptlet>& scriptlets) {
  rust::Box<ad_blocking::FilterSetBuilder> builder =
      ad_blocking::new_filter_set();
  for (const AdBlocker::List& list : lists) {
    // rust::Str throws on a string that is not UTF-8, which the caller
    // checked: a list that is not is left out where it was read. A user's rule
    // may hold a noncharacter such as U+FFFE, which rust takes.
    CHECK(base::IsStringUTF8AllowingNoncharacters(list.text));
    builder->add_list(
        Str(list.text),
        list.trusted ? AdBlocker::kTrustedPermission : uint8_t{0});
  }
  rust::Box<ad_blocking::FilterEngine> engine =
      ad_blocking::build(std::move(builder));
  engine->use_scriptlets(scriptlets);
  return engine;
}

}  // namespace

std::string_view AdBlockRequestType(RequestDestination destination,
                                    bool is_ping) {
  switch (destination) {
    case RequestDestination::kEmpty:
      return is_ping ? "ping" : "xmlhttprequest";
    case RequestDestination::kDocument:
      return "document";
    case RequestDestination::kFrame:
    case RequestDestination::kIframe:
    case RequestDestination::kFencedframe:
      return "subdocument";
    case RequestDestination::kScript:
    case RequestDestination::kWorker:
    case RequestDestination::kSharedWorker:
    case RequestDestination::kServiceWorker:
    case RequestDestination::kAudioWorklet:
    case RequestDestination::kPaintWorklet:
      return "script";
    case RequestDestination::kStyle:
      return "stylesheet";
    case RequestDestination::kImage:
      return "image";
    case RequestDestination::kFont:
      return "font";
    case RequestDestination::kAudio:
    case RequestDestination::kVideo:
    case RequestDestination::kTrack:
      return "media";
    case RequestDestination::kEmbed:
    case RequestDestination::kObject:
      return "object";
    case RequestDestination::kReport:
      return "ping";
    default:
      return "other";
  }
}

bool CollapsesWhenBlocked(RequestDestination destination) {
  return destination == RequestDestination::kImage ||
         destination == RequestDestination::kIframe ||
         destination == RequestDestination::kFrame;
}

struct AdBlocker::Engines {
  rust::Box<ad_blocking::FilterEngine> lists;
  rust::Box<ad_blocking::FilterEngine> rules;
  rust::Box<ad_blocking::FilterEngine> cookie_banners;
};

AdBlocker::Scriptlet::Scriptlet() = default;
AdBlocker::Scriptlet::Scriptlet(const Scriptlet&) = default;
AdBlocker::Scriptlet::Scriptlet(Scriptlet&&) = default;
AdBlocker::Scriptlet& AdBlocker::Scriptlet::operator=(const Scriptlet&) =
    default;
AdBlocker::Scriptlet& AdBlocker::Scriptlet::operator=(Scriptlet&&) = default;
AdBlocker::Scriptlet::~Scriptlet() = default;

// static
std::optional<std::vector<AdBlocker::Scriptlet>> AdBlocker::ScriptletsIn(
    std::string_view text) {
  std::optional<base::Value> json =
      base::JSONReader::Read(text, base::JSON_PARSE_RFC);
  if (!json.has_value() || !json->is_list()) {
    return std::nullopt;
  }
  std::vector<Scriptlet> scriptlets;
  for (const base::Value& each : json->GetList()) {
    const base::DictValue* resource = each.GetIfDict();
    if (resource == nullptr) {
      return std::nullopt;
    }
    const std::string* name = resource->FindString("name");
    const std::string* content = resource->FindString("content");
    // `{"mime": "..."}`, or `"template"`, an older kind of scriptlet that
    // adblock-rust fills in the same way.
    const base::Value* kind = resource->Find("kind");
    if (name == nullptr || content == nullptr || kind == nullptr ||
        !base::IsStringUTF8(*name) || !base::IsStringASCII(*content)) {
      return std::nullopt;
    }
    std::string mime;
    if (kind->is_string() && kind->GetString() == "template") {
      mime = "application/javascript";
    } else if (const base::DictValue* of = kind->GetIfDict()) {
      const std::string* named = of->FindString("mime");
      if (named == nullptr) {
        return std::nullopt;
      }
      mime = *named;
    } else {
      return std::nullopt;
    }
    // The types adblock-rust serves: scriptlets, and the stand-ins
    // `$redirect` rules answer with.
    static constexpr std::string_view kServed[] = {"application/javascript",
                                                   "fn/javascript",
                                                   "text/css",
                                                   "text/html",
                                                   "text/plain",
                                                   "text/xml",
                                                   "application/json",
                                                   "image/gif",
                                                   "image/png",
                                                   "audio/mp3",
                                                   "video/mp4"};
    if (std::ranges::find(kServed, mime) == std::end(kServed)) {
      continue;
    }
    // adblock-rust's mask, a byte: anything else is refused rather than read
    // as no permission, which would let any list run it.
    const base::Value* permission = resource->Find("permission");
    if (permission != nullptr &&
        (!permission->is_int() ||
         !base::IsValueInRangeForNumericType<uint8_t>(permission->GetInt()))) {
      return std::nullopt;
    }
    Scriptlet scriptlet;
    scriptlet.name = *name;
    if (permission != nullptr) {
      scriptlet.permission = base::checked_cast<uint8_t>(permission->GetInt());
    }
    scriptlet.kind = std::move(mime);
    scriptlet.content = *content;
    for (const auto& [key, into] :
         {std::pair{"aliases", &scriptlet.aliases},
          std::pair{"dependencies", &scriptlet.dependencies}}) {
      const base::Value* found = resource->Find(key);
      if (found == nullptr) {
        continue;
      }
      std::optional<std::vector<std::string>> strings =
          found->is_list() ? StringsIn(found->GetList()) : std::nullopt;
      if (!strings.has_value()) {
        return std::nullopt;
      }
      *into = *std::move(strings);
    }
    scriptlets.push_back(std::move(scriptlet));
  }
  return scriptlets;
}

// static
std::unique_ptr<AdBlocker> AdBlocker::Build(
    const std::vector<List>& lists,
    const std::vector<std::string>& rules,
    const std::vector<List>& cookie_banner_lists,
    const std::vector<Scriptlet>& scriptlets) {
  std::string own;
  for (const std::string& rule : rules) {
    own += rule;
    own += '\n';
  }
  rust::Vec<ad_blocking::Scriptlet> rust_scriptlets;
  rust_scriptlets.reserve(scriptlets.size());
  for (const Scriptlet& scriptlet : scriptlets) {
    // ScriptletsIn checked: rust strings must be UTF-8.
    rust_scriptlets.push_back(ad_blocking::Scriptlet{
        .name = rust::String(scriptlet.name),
        .aliases = RustStringsOf(scriptlet.aliases),
        .kind = rust::String(scriptlet.kind),
        .content = rust::String(scriptlet.content),
        .dependencies = RustStringsOf(scriptlet.dependencies),
        .permission = scriptlet.permission});
  }
  return base::WrapUnique(new AdBlocker(std::make_unique<Engines>(Engines{
      .lists = EngineOf(lists, rust_scriptlets),
      .rules = EngineOf({List{.text = own}}, rust_scriptlets),
      .cookie_banners = EngineOf(cookie_banner_lists, rust_scriptlets)})));
}

AdBlocker::Cosmetics::Cosmetics() = default;
AdBlocker::Cosmetics::Cosmetics(Cosmetics&&) = default;
AdBlocker::Cosmetics& AdBlocker::Cosmetics::operator=(Cosmetics&&) = default;
AdBlocker::Cosmetics::~Cosmetics() = default;

AdBlocker::AdBlocker(std::unique_ptr<Engines> engines)
    : engines_(std::move(engines)) {}

AdBlocker::~AdBlocker() = default;

bool AdBlocker::ShouldBlock(const GURL& url,
                            const GURL& page,
                            std::string_view type,
                            std::string_view method,
                            bool block_first_party,
                            bool hide_cookie_banners) const {
  return Decide(url, page, type, method, block_first_party, hide_cookie_banners)
      .blocks();
}

AdBlocker::Decision AdBlocker::Decide(const GURL& url,
                                      const GURL& page,
                                      std::string_view type,
                                      std::string_view method,
                                      bool block_first_party,
                                      bool hide_cookie_banners) const {
  // The method is the renderer's text, and rust::Str aborts on what is not
  // UTF-8.
  if (!base::IsStringUTF8(method)) {
    return Decision{};
  }
  const bool third_party = IsThirdParty(url, page);
  const auto check = [&](const ad_blocking::FilterEngine& engine) {
    return engine.check(Str(url.spec()), Str(url.host()), Str(page.host()),
                        Str(type), third_party, Str(method));
  };
  const ad_blocking::Verdict mine = check(*engines_->rules);
  const ad_blocking::Verdict listed = check(*engines_->lists);
  // Each list engine's exceptions are its own: one names what its own rules
  // went too far on.
  const ad_blocking::Verdict cookies = hide_cookie_banners
                                           ? check(*engines_->cookie_banners)
                                           : ad_blocking::Verdict{};
  const auto blocked = [](const ad_blocking::Verdict& verdict) {
    if (verdict.redirect.empty()) {
      return Decision{.kind = Decision::Kind::kBlock};
    }
    return Decision{.kind = Decision::Kind::kRedirect,
                    .url = GURL(std::string(verdict.redirect))};
  };
  const auto rewritten = [&](const ad_blocking::Verdict& verdict) {
    const GURL to(std::string(verdict.rewritten_url));
    if (verdict.rewritten_url.empty() || !to.is_valid() || to == url ||
        !(method == "GET" || method == "HEAD")) {
      return Decision{};
    }
    return Decision{.kind = Decision::Kind::kRewrite, .url = to};
  };
  for (const ad_blocking::Verdict* verdict : {&mine, &listed, &cookies}) {
    if (verdict->important) {
      return blocked(*verdict);
    }
  }
  if (mine.exception) {
    return rewritten(mine);
  }
  if (mine.matched) {
    return blocked(mine);
  }
  const Decision own = rewritten(mine);
  if (!third_party && !block_first_party) {
    return own;
  }
  for (const ad_blocking::Verdict* verdict : {&listed, &cookies}) {
    if (verdict->matched && !verdict->exception) {
      return blocked(*verdict);
    }
  }
  if (own.kind == Decision::Kind::kRewrite) {
    return own;
  }
  const Decision list_own = rewritten(listed);
  return list_own.kind == Decision::Kind::kRewrite ? list_own
                                                   : rewritten(cookies);
}

std::string AdBlocker::CspDirectives(const GURL& url,
                                     const GURL& page,
                                     std::string_view type,
                                     std::string_view method,
                                     bool hide_cookie_banners) const {
  // As in Decide.
  if (!base::IsStringUTF8(method)) {
    return std::string();
  }
  const bool third_party = IsThirdParty(url, page);
  std::vector<std::string> policies;
  const auto add = [&](const ad_blocking::FilterEngine& engine) {
    std::string policy(engine.csp_directives(Str(url.spec()), Str(url.host()),
                                             Str(page.host()), Str(type),
                                             third_party, Str(method)));
    if (!policy.empty()) {
      policies.push_back(std::move(policy));
    }
  };
  add(*engines_->lists);
  if (hide_cookie_banners) {
    add(*engines_->cookie_banners);
  }
  add(*engines_->rules);
  // Two policies in one header, each enforced, as two headers would be.
  return base::JoinString(policies, ",");
}

namespace {

// BlocksPopup's and BlocksPopunder's verdict from the user's rules' and the
// lists', as Decide orders them, in any mode.
bool PopupVerdict(const ad_blocking::Verdict& mine,
                  const ad_blocking::Verdict& listed) {
  if (mine.important || listed.important) {
    return true;
  }
  if (mine.exception) {
    return false;
  }
  return mine.matched || (listed.matched && !listed.exception);
}

}  // namespace

bool AdBlocker::BlocksPopup(const GURL& url, const GURL& opener) const {
  const bool third_party = IsThirdParty(url, opener);
  const auto check = [&](const ad_blocking::FilterEngine& engine) {
    return engine.check_popup(Str(url.spec()), Str(url.host()),
                              Str(opener.host()), third_party,
                              /*popunder=*/false);
  };
  return PopupVerdict(check(*engines_->rules), check(*engines_->lists));
}

bool AdBlocker::BlocksPopunder(const GURL& url, const GURL& popup) const {
  const bool third_party = IsThirdParty(url, popup);
  const auto check = [&](const ad_blocking::FilterEngine& engine) {
    return engine.check_popup(Str(url.spec()), Str(url.host()),
                              Str(popup.host()), third_party,
                              /*popunder=*/true);
  };
  return PopupVerdict(check(*engines_->rules), check(*engines_->lists));
}

// static
std::optional<base::TimeDelta> AdBlocker::ListExpiry(std::string_view text) {
  if (!base::IsStringUTF8(text)) {
    return std::nullopt;
  }
  const uint32_t hours = ad_blocking::list_expires_hours(Str(text));
  if (hours == 0) {
    return std::nullopt;
  }
  return base::Hours(hours);
}

std::vector<std::string> AdBlocker::IncludesIn(std::string_view text) {
  CHECK(base::IsStringUTF8(text));
  std::vector<std::string> paths;
  for (const rust::String& path : ad_blocking::list_includes(Str(text))) {
    paths.push_back(std::string(path));
  }
  return paths;
}

std::optional<std::string> AdBlocker::IncludedFrom(std::string_view list,
                                                   std::string_view path) {
  if (path.empty() || path.front() == '/' ||
      path.find_first_of(":\\?#%") != std::string_view::npos) {
    return std::nullopt;
  }
  for (std::string_view segment : base::SplitStringPiece(
           path, "/", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL)) {
    if (segment.empty() || segment == "." || segment == "..") {
      return std::nullopt;
    }
  }
  if (base::StartsWith(list, "https://")) {
    const GURL at = GURL(list).Resolve(path);
    if (!at.is_valid()) {
      return std::nullopt;
    }
    return at.spec();
  }
  return base::FilePath(std::string(list))
      .DirName()
      .Append(std::string(path))
      .value();
}

namespace {

constexpr std::string_view kHostsOnly = "#hosts-only";
constexpr std::string_view kUblockOriginHost = "ublockorigin.github.io";
// The paths of uBlock Origin's own lists, those its assets.json keys
// `ublock-`, which it trusts (`trustedListPrefixes`). Others in the same
// folder, such as `privacy-removeparam.txt`, are not its own.
constexpr std::string_view kUblockOriginListPaths[] = {
    "/uAssets/filters/annoyances-cookies.txt",
    "/uAssets/filters/annoyances.txt",
    "/uAssets/filters/badlists.txt",
    "/uAssets/filters/badware.txt",
    "/uAssets/filters/experimental.txt",
    "/uAssets/filters/filters.txt",
    "/uAssets/filters/privacy.txt",
    "/uAssets/filters/quick-fixes.txt",
    "/uAssets/filters/unbreak.txt"};

bool IsHost(std::string_view host) {
  if (host.empty()) {
    return false;
  }
  for (std::string_view label : base::SplitStringPiece(
           host, ".", base::KEEP_WHITESPACE, base::SPLIT_WANT_ALL)) {
    if (label.empty() || !std::ranges::all_of(label, [](char c) {
          return base::IsAsciiLower(c) || base::IsAsciiDigit(c) || c == '-' ||
                 c == '_';
        })) {
      return false;
    }
  }
  return true;
}

}  // namespace

// static
bool AdBlocker::IsHostsOnly(std::string_view list) {
  return base::StartsWith(list, "https://") && base::EndsWith(list, kHostsOnly);
}

// static
bool AdBlocker::IsTrusted(std::string_view list) {
  // Read as a URL, so `..`, a user name or a longer host can't pass as it.
  const GURL at(list);
  // As written `https://`, as IsFetched reads it: GURL also takes
  // `HTTPS://` or leading spaces, which IsFetched reads as a local path.
  return base::StartsWith(list, "https://") && at.is_valid() &&
         at.SchemeIs(url::kHttpsScheme) &&
         at.host() == kUblockOriginHost &&
         std::ranges::find(kUblockOriginListPaths, at.path()) !=
             std::end(kUblockOriginListPaths);
}

// static
std::string AdBlocker::HostsOnly(std::string_view text) {
  std::string kept;
  for (std::string_view line : base::SplitStringPiece(
           text, "\n", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    if (line.size() < 3 || !base::StartsWith(line, "||") ||
        !base::EndsWith(line, "^") ||
        !IsHost(line.substr(2, line.size() - 3))) {
      continue;
    }
    kept.append(line);
    kept.push_back('\n');
  }
  return kept;
}

std::string AdBlocker::Assembled(
    std::string_view text,
    const std::map<std::string, std::string>& included) {
  CHECK(base::IsStringUTF8(text));
  rust::Vec<rust::String> paths;
  rust::Vec<rust::String> texts;
  for (const auto& [path, each] : included) {
    CHECK(base::IsStringUTF8(each));
    paths.push_back(rust::String(path));
    texts.push_back(rust::String(each));
  }
  return std::string(ad_blocking::assembled_list(Str(text), paths, texts));
}

AdBlocker::Cosmetics AdBlocker::CosmeticsFor(const GURL& page,
                                             bool hide_cookie_banners) const {
  Cosmetics cosmetics;
  if (!page.SchemeIsHTTPOrHTTPS()) {
    return cosmetics;
  }
  std::set<std::string> hide;
  std::set<std::string> exceptions;
  std::set<std::string> procedural;
  const auto add = [&](const ad_blocking::FilterEngine& engine) {
    const ad_blocking::Cosmetics found = engine.cosmetics(Str(page.spec()));
    AddAll(hide, found.hide_selectors);
    AddAll(exceptions, found.exceptions);
    AddAll(procedural, found.procedural_actions);
    cosmetics.generichide = cosmetics.generichide || found.generichide;
    // Each engine's on its own: one's may define what it runs, and two
    // engines running the same scriptlet run it twice, as two rules would.
    cosmetics.script += std::string(found.injected_script);
  };
  add(*engines_->rules);
  add(*engines_->lists);
  if (hide_cookie_banners) {
    add(*engines_->cookie_banners);
  }
  cosmetics.hide_selectors.assign(hide.begin(), hide.end());
  cosmetics.exceptions.assign(exceptions.begin(), exceptions.end());
  cosmetics.procedural_filters.assign(procedural.begin(), procedural.end());
  return cosmetics;
}

std::vector<std::string> AdBlocker::HiddenClassIdSelectors(
    const std::vector<std::string>& classes,
    const std::vector<std::string>& ids,
    const std::vector<std::string>& exceptions,
    bool hide_cookie_banners) const {
  const rust::Vec<rust::String> rust_classes = RustStrings(classes);
  const rust::Vec<rust::String> rust_ids = RustStrings(ids);
  const rust::Vec<rust::String> rust_exceptions = RustStrings(exceptions);
  std::set<std::string> selectors;
  const auto add = [&](const ad_blocking::FilterEngine& engine) {
    AddAll(selectors, engine.hidden_class_id_selectors(rust_classes, rust_ids,
                                                       rust_exceptions));
  };
  add(*engines_->rules);
  add(*engines_->lists);
  if (hide_cookie_banners) {
    add(*engines_->cookie_banners);
  }
  return std::vector<std::string>(selectors.begin(), selectors.end());
}

}  // namespace domicile
