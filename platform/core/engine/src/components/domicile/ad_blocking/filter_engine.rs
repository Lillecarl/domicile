// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

//! Brave's filter engine, adblock-rust, as `domicile::AdBlocker` asks it. See
//! docs/architecture/AD-BLOCKING.md.
//!
//! adblock-rust leaves out every rule with a `$popup` or `$popunder` option,
//! which uBlock Origin's lists have thousands of, and with them a rule's other
//! types (`$script,popup`). So each list is split before adblock-rust reads
//! it (`split_popup_rules`): a rule's other types go to the engine for
//! requests, and its popup types to an engine of their own each, as
//! `$document` rules, which adblock-rust reads and which a popup's address is
//! checked as.

use std::collections::HashSet;

use adblock::lists::{ExpiresInterval, FilterSet, ParseOptions, RuleTypes};
use adblock::request::Request;
use adblock::resources::{MimeType, PermissionMask, Resource, ResourceType};
use adblock::url_parser::{set_domain_resolver, ResolvesDomain};
use adblock::Engine;

#[cxx::bridge(namespace = "domicile::ad_blocking")]
mod ffi {
    /// What one engine says of one request.
    struct Verdict {
        /// A blocking rule matched.
        matched: bool,
        /// The rule is `$important`, which no exception lifts.
        important: bool,
        /// An exception rule (`@@`) matched.
        exception: bool,
        /// The `data:` URL a matched `$redirect` rule answers with instead,
        /// or empty: empty too when the engine has no such stand-in.
        redirect: String,
        /// The URL less what `$removeparam` rules remove, or empty when they
        /// remove nothing.
        rewritten_url: String,
    }

    /// What one engine hides on a page at one address, before the page's
    /// classes and ids are known.
    struct Cosmetics {
        /// CSS selectors to hide, as `display: none !important`: the site's
        /// own rules and the generic ones that aren't a bare class or id.
        hide_selectors: Vec<String>,
        /// Class and id selectors (`.ad`, `#ad`) the site's rules except from
        /// the generic ones. For `hidden_class_id_selectors`.
        exceptions: Vec<String>,
        /// A `$generichide` exception matched: no generic rule applies.
        generichide: bool,
        /// The scriptlets the page's `##+js(...)` rules run, with those they
        /// need, as one script: empty when none do.
        injected_script: String,
        /// The page's procedural filters (`:has-text()`, `:upward()`, and
        /// those with an action such as `:style()` or `:remove()`), each as
        /// adblock-rust's JSON for content_cosmetic.ts. In order.
        procedural_actions: Vec<String>,
    }

    /// One of adblock-rust's resources, as its resources file holds it.
    struct Scriptlet {
        name: String,
        aliases: Vec<String>,
        /// Its MIME type, `application/javascript` or `fn/javascript`.
        kind: String,
        /// Its text, in base64.
        content: String,
        dependencies: Vec<String>,
        /// The permission a list needs for its rules to run it, as
        /// adblock-rust's mask: 0 for none.
        permission: u8,
    }

    unsafe extern "C++" {
        include!("components/domicile/ad_blocking/domains.h");

        /// How long `host`'s registrable domain is, counted from its end:
        /// all of `host` when it has none, as an IP address does.
        fn domain_length(host: &str) -> usize;
        /// Whether `domain` is a public suffix, such as `co.uk`.
        fn is_public_suffix(domain: &str) -> bool;
    }

    extern "Rust" {
        type FilterSetBuilder;
        type FilterEngine;

        fn new_filter_set() -> Box<FilterSetBuilder>;
        /// Adds a filter list's text, in Adblock Plus and uBlock Origin
        /// syntax. Rules it cannot read are left out, as Brave leaves them.
        /// `permission` is what the list is granted, as adblock-rust's mask:
        /// its `##+js(...)` rules run only the scriptlets that need no more.
        fn add_list(self: &mut FilterSetBuilder, text: &str, permission: u8);
        /// The engine for every list added. Slow: a few hundred milliseconds
        /// for EasyList and EasyPrivacy.
        fn build(builder: Box<FilterSetBuilder>) -> Box<FilterEngine>;
        /// How long a list says to keep it before fetching it again, by its
        /// `! Expires:`, in hours: 0 when it names none.
        fn list_expires_hours(text: &str) -> u32;
        /// The paths of the lists `text` includes (`!#include
        /// filters-2024.txt`), in the `!#if` branches that hold for
        /// Domicile, as written: each once, and at most `MOST_INCLUDES`.
        fn list_includes(text: &str) -> Vec<String>;
        /// `text` with only the `!#if` branches that hold for Domicile, and
        /// each `!#include` of one of `paths` replaced by the matching one of
        /// `texts`, read the same way, once, while the whole stays within
        /// `MOST_ASSEMBLED` bytes. An include of any other path, or one inside
        /// an included list, is left a comment: one level is followed.
        fn assembled_list(text: &str, paths: &Vec<String>, texts: &Vec<String>) -> String;
        /// Gives the engine `scriptlets` for its `##+js(...)` rules to run,
        /// in place of any it had.
        fn use_scriptlets(self: &mut FilterEngine, scriptlets: &Vec<Scriptlet>);

        /// Checks a request for `url`, at host `hostname`, of adblock-rust's
        /// type `request_type`, from the page at `page_hostname`.
        /// `third_party` is whether the two are different sites. An exception
        /// is reported even when no blocking rule matched, so another
        /// engine's match can be lifted by it.
        fn check(
            self: &FilterEngine,
            url: &str,
            hostname: &str,
            page_hostname: &str,
            request_type: &str,
            third_party: bool,
            method: &str,
        ) -> Verdict;

        /// The `Content-Security-Policy` the engine's `$csp` rules add to the
        /// response for a document or frame, as `check` takes it, or empty
        /// for none.
        fn csp_directives(
            self: &FilterEngine,
            url: &str,
            hostname: &str,
            page_hostname: &str,
            request_type: &str,
            third_party: bool,
            method: &str,
        ) -> String;

        /// Whether a window a page opens at `url`, at `hostname`, is blocked
        /// by the engine's `$popup` rules (`popunder` false), from the page at
        /// `page_hostname`; or, `popunder` true, whether the page at `url`,
        /// which just opened a window and is now leaving for `url`, is a
        /// popunder by its `$popunder` rules, from the window's page at
        /// `page_hostname`, as uBlock Origin checks the two. `redirect` and
        /// `rewritten_url` are empty.
        fn check_popup(
            self: &FilterEngine,
            url: &str,
            hostname: &str,
            page_hostname: &str,
            third_party: bool,
            popunder: bool,
        ) -> Verdict;

        /// What the engine hides on the page at `url`.
        fn cosmetics(self: &FilterEngine, url: &str) -> Cosmetics;
        /// The generic rules' selectors for the page's `classes` and `ids`
        /// (without `.` or `#`), but those in `exceptions`.
        fn hidden_class_id_selectors(
            self: &FilterEngine,
            classes: &Vec<String>,
            ids: &Vec<String>,
            exceptions: &Vec<String>,
        ) -> Vec<String>;
    }
}

/// A list's rules for requests, and its `$popup` and `$popunder` rules, each
/// as adblock-rust reads them. See `split_popup_rules`.
pub struct FilterSetBuilder {
    requests: FilterSet,
    popups: FilterSet,
    popunders: FilterSet,
}

pub struct FilterEngine {
    requests: Engine,
    popups: Engine,
    popunders: Engine,
}

/// Domains from Chromium's copy of the public suffix list, which updates with
/// the engine, rather than the `addr` crate's.
struct ChromiumDomains;

impl ResolvesDomain for ChromiumDomains {
    fn get_host_domain(&self, host: &str) -> (usize, usize) {
        let length = ffi::domain_length(host).min(host.len());
        (host.len() - length, host.len())
    }

    fn is_public_suffix(&self, domain: &str) -> bool {
        ffi::is_public_suffix(domain)
    }
}

fn new_filter_set() -> Box<FilterSetBuilder> {
    // Once per process; a later call hands the new resolver back, unused.
    let _ = set_domain_resolver(Box::new(ChromiumDomains));
    Box::new(FilterSetBuilder {
        requests: FilterSet::new(false),
        popups: FilterSet::new(false),
        popunders: FilterSet::new(false),
    })
}

impl FilterSetBuilder {
    fn add_list(&mut self, text: &str, permission: u8) {
        let split = split_popup_rules(text);
        let options = ParseOptions {
            rule_types: RuleTypes::All,
            permissions: PermissionMask::from_bits(permission),
            ..ParseOptions::default()
        };
        self.requests.add_filter_list(split.requests, options);
        let network = ParseOptions { rule_types: RuleTypes::NetworkOnly, ..ParseOptions::default() };
        self.popups.add_filter_list(split.popups, network);
        self.popunders.add_filter_list(split.popunders, network);
    }
}

fn build(builder: Box<FilterSetBuilder>) -> Box<FilterEngine> {
    let FilterSetBuilder { requests, popups, popunders } = *builder;
    Box::new(FilterEngine {
        requests: Engine::new_with_filter_set(requests),
        popups: Engine::new_with_filter_set(popups),
        popunders: Engine::new_with_filter_set(popunders),
    })
}

/// A list's text split three ways by `split_popup_rules`.
struct PopupSplit {
    /// Every line but what only names popups, less its popup types.
    requests: String,
    /// The `$popup` (or `$all`) rules, each as a `$document` rule.
    popups: String,
    /// The `$popunder` rules, the same way.
    popunders: String,
}

/// The types a network rule's options can name, as uBlock Origin has them,
/// beside `popup`, `popunder` and `all`.
const REQUEST_TYPES: [&str; 22] = [
    "document",
    "doc",
    "image",
    "media",
    "object",
    "object-subrequest",
    "other",
    "ping",
    "beacon",
    "script",
    "stylesheet",
    "css",
    "subdocument",
    "frame",
    "xmlhttprequest",
    "xhr",
    "websocket",
    "font",
    "inline-script",
    "inline-font",
    "webrtc",
    "genericblock",
];

/// Options that change what a matched request gets rather than whether it is
/// blocked, or apply to a page's elements: a rule with one names no popup.
const NOT_FOR_POPUPS: [&str; 16] = [
    "redirect",
    "redirect-rule",
    "rewrite",
    "csp",
    "removeparam",
    "generichide",
    "ghide",
    "specifichide",
    "shide",
    "elemhide",
    "ehide",
    "permissions",
    "header",
    "replace",
    "urltransform",
    "uritransform",
];

/// Whether `line` is an element rule (`##`, `#@#`, `#?#`, `#$#`, `#%#`, and
/// their exceptions) or an HTML one (`$$`), which name no popup.
fn is_element_rule(line: &str) -> bool {
    ["##", "#@#", "#?#", "#@?#", "#$#", "#@$#", "#%#", "#@%#", "$$", "$@$"]
        .iter()
        .any(|separator| line.contains(separator))
}

/// A network rule's pattern and options (`||ads.example^` and
/// `popup,third-party`), or nothing for a line with none, or whose last `$`
/// starts no options, as in `/ad$/`.
fn pattern_and_options(line: &str) -> Option<(&str, Vec<&str>)> {
    let at = line.rfind('$')?;
    let options: Vec<&str> = line[at + 1..].split(',').collect();
    let readable = options.iter().all(|option| {
        let name = option.strip_prefix('~').unwrap_or(option);
        let name = name.split('=').next().unwrap_or_default();
        !name.is_empty()
            && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
    });
    readable.then(|| (&line[..at], options))
}

/// An option's name, without `~` and any `=value`.
fn option_name(option: &str) -> &str {
    let name = option.strip_prefix('~').unwrap_or(option);
    name.split('=').next().unwrap_or_default()
}

/// Splits a list's text for `FilterSetBuilder::add_list`, as uBlock Origin
/// reads `$popup` and `$popunder`:
///
/// - A rule that names neither stays as it is, for requests.
/// - One that names them beside other types (`$script,popup`) keeps those
///   for requests; one that names no other type is for popups only, as
///   uBlock Origin's `$popup` applies to nothing else.
/// - Its `$popup`, or `$all`, makes it a popup rule, and its `$popunder` a
///   popunder rule: the rule's other options but its types, with
///   `$document`, which is what a window's address is checked as. A rule
///   that changes a request (`$redirect`, `$csp`, ...) is no popup rule.
fn split_popup_rules(text: &str) -> PopupSplit {
    let mut split =
        PopupSplit { requests: String::new(), popups: String::new(), popunders: String::new() };
    let push = |into: &mut String, line: &str| {
        into.push_str(line);
        into.push('\n');
    };
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('!') || trimmed.starts_with('[') {
            push(&mut split.requests, line);
            continue;
        }
        let parsed = if is_element_rule(trimmed) { None } else { pattern_and_options(trimmed) };
        let Some((pattern, options)) = parsed else {
            push(&mut split.requests, line);
            continue;
        };
        let is_popup = |option: &&str| matches!(option_name(option), "popup" | "popunder");
        if options.iter().any(is_popup) {
            // For requests: its other options, if they name a type of their
            // own.
            let rest: Vec<&str> =
                options.iter().copied().filter(|option| !is_popup(option)).collect();
            let names_type = rest.iter().any(|option| {
                !option.starts_with('~')
                    && (REQUEST_TYPES.contains(&option_name(option)) || option_name(option) == "all")
            });
            // Only `~popup`: every type but popups, which is what a rule with
            // no type names for requests.
            let only_negated = options
                .iter()
                .filter(|option| is_popup(option))
                .all(|option| option.starts_with('~'));
            if names_type || only_negated {
                if rest.is_empty() {
                    push(&mut split.requests, pattern);
                } else {
                    push(&mut split.requests, &format!("{}${}", pattern, rest.join(",")));
                }
            }
        } else {
            push(&mut split.requests, line);
        }

        let names = |name: &str| options.iter().any(|option| *option == name);
        if !(names("popup") || names("popunder") || names("all"))
            || options.iter().any(|option| NOT_FOR_POPUPS.contains(&option_name(option)))
        {
            continue;
        }
        let mut kept: Vec<&str> = options
            .iter()
            .copied()
            .filter(|option| {
                let name = option_name(option);
                !(REQUEST_TYPES.contains(&name) || matches!(name, "popup" | "popunder" | "all"))
            })
            .collect();
        kept.push("document");
        let rule = format!("{}${}", pattern, kept.join(","));
        if names("popup") || names("all") {
            push(&mut split.popups, &rule);
        }
        if names("popunder") {
            push(&mut split.popunders, &rule);
        }
    }
    split
}

fn list_expires_hours(text: &str) -> u32 {
    match adblock::lists::read_list_metadata(text).expires {
        Some(ExpiresInterval::Hours(hours)) => hours.into(),
        Some(ExpiresInterval::Days(days)) => u32::from(days) * 24,
        None => 0,
    }
}

/// The names uBlock Origin's `!#if` tests that hold for Domicile: a Chromium
/// browser that runs uBlock Origin's scriptlets and styles pages with user
/// stylesheets. Any other, such as `env_firefox`, `env_mobile`, `ext_ubol` or
/// `cap_html_filtering`, is false, as uBlock Origin takes a name it doesn't
/// know.
const PREPROCESSOR_NAMES: [&str; 3] = ["env_chromium", "ext_ublock", "cap_user_stylesheet"];

/// The most tokens of an `!#if` condition that are read. The parser recurses
/// for each `!` and `(`, and a list from the network must not be able to run it
/// out of stack.
const MOST_TOKENS: usize = 100;

/// The most lists one list includes. uBlock Origin's include fewer than ten.
const MOST_INCLUDES: usize = 64;

/// The most bytes a list and what it includes come to.
const MOST_ASSEMBLED: usize = 32 * 1024 * 1024;

/// `text`'s lines in the `!#if` branches that hold, without the directives.
/// An `!#if` left open runs to the end, and a stray `!#else` or `!#endif` is
/// dropped, as uBlock Origin's preparser does.
fn holding_lines(text: &str) -> Vec<&str> {
    // Whether each open `!#if`'s current branch holds, innermost last.
    let mut open: Vec<bool> = Vec::new();
    // How many of them do not.
    let mut closed = 0;
    let mut lines = Vec::new();
    for line in text.lines() {
        let directive = line.trim();
        if let Some(condition) = directive.strip_prefix("!#if ") {
            let branch = holds(condition);
            closed += usize::from(!branch);
            open.push(branch);
        } else if directive == "!#else" {
            if let Some(branch) = open.last_mut() {
                *branch = !*branch;
                if *branch {
                    closed -= 1;
                } else {
                    closed += 1;
                }
            }
        } else if directive == "!#endif" {
            if open.pop() == Some(false) {
                closed -= 1;
            }
        } else if closed == 0 {
            lines.push(line);
        }
    }
    lines
}

/// A token of an `!#if` condition.
#[derive(Clone, Copy, PartialEq)]
enum Token<'a> {
    Not,
    And,
    Or,
    Open,
    Close,
    Name(&'a str),
}

/// The tokens of `condition`, or nothing if it holds anything else, or more
/// than `MOST_TOKENS`.
fn tokens_of(condition: &str) -> Option<Vec<Token<'_>>> {
    let mut tokens = Vec::new();
    let mut rest = condition.trim_start();
    while !rest.is_empty() {
        let (token, length) = if rest.starts_with("&&") {
            (Token::And, 2)
        } else if rest.starts_with("||") {
            (Token::Or, 2)
        } else if rest.starts_with('!') {
            (Token::Not, 1)
        } else if rest.starts_with('(') {
            (Token::Open, 1)
        } else if rest.starts_with(')') {
            (Token::Close, 1)
        } else {
            let length =
                rest.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).unwrap_or(rest.len());
            if length == 0 {
                return None;
            }
            (Token::Name(&rest[..length]), length)
        };
        if tokens.len() == MOST_TOKENS {
            return None;
        }
        tokens.push(token);
        rest = rest[length..].trim_start();
    }
    Some(tokens)
}

/// Whether an `!#if` condition, such as `env_chromium && !env_mobile`, holds
/// for Domicile. `!` binds tightest, then `&&`, then `||`, with parentheses,
/// as in uBlock Origin. A condition that can't be read is false.
fn holds(condition: &str) -> bool {
    let Some(tokens) = tokens_of(condition) else {
        return false;
    };
    let mut at = 0;
    match either(&tokens, &mut at) {
        Some(value) if at == tokens.len() => value,
        _ => false,
    }
}

/// `a || b || ...` from `at`.
fn either(tokens: &[Token], at: &mut usize) -> Option<bool> {
    let mut value = both(tokens, at)?;
    while tokens.get(*at) == Some(&Token::Or) {
        *at += 1;
        value = both(tokens, at)? || value;
    }
    Some(value)
}

/// `a && b && ...` from `at`.
fn both(tokens: &[Token], at: &mut usize) -> Option<bool> {
    let mut value = one(tokens, at)?;
    while tokens.get(*at) == Some(&Token::And) {
        *at += 1;
        value = one(tokens, at)? && value;
    }
    Some(value)
}

/// A name, `!` one, or a parenthesized condition, from `at`.
fn one(tokens: &[Token], at: &mut usize) -> Option<bool> {
    let token = *tokens.get(*at)?;
    *at += 1;
    match token {
        Token::Not => one(tokens, at).map(|value| !value),
        Token::Open => {
            let value = either(tokens, at)?;
            if tokens.get(*at) != Some(&Token::Close) {
                return None;
            }
            *at += 1;
            Some(value)
        }
        Token::Name(name) => Some(PREPROCESSOR_NAMES.contains(&name)),
        Token::And | Token::Or | Token::Close => None,
    }
}

/// The path an `!#include` line names.
fn include_of(line: &str) -> Option<&str> {
    line.trim().strip_prefix("!#include ").map(str::trim).filter(|path| !path.is_empty())
}

fn list_includes(text: &str) -> Vec<String> {
    let mut paths: Vec<String> = Vec::new();
    for path in holding_lines(text).into_iter().filter_map(include_of) {
        if paths.len() == MOST_INCLUDES {
            break;
        }
        if !paths.iter().any(|each| each == path) {
            paths.push(path.to_owned());
        }
    }
    paths
}

fn assembled_list(text: &str, paths: &Vec<String>, texts: &Vec<String>) -> String {
    let mut assembled = String::with_capacity(text.len());
    let push = |into: &mut String, line: &str| {
        into.push_str(line);
        into.push('\n');
    };
    let mut inserted = vec![false; paths.len()];
    for line in holding_lines(text) {
        let Some(path) = include_of(line) else {
            push(&mut assembled, line);
            continue;
        };
        match paths.iter().position(|each| each == path) {
            Some(index)
                if !inserted[index]
                    && assembled.len() + texts[index].len() <= MOST_ASSEMBLED =>
            {
                inserted[index] = true;
                for included in holding_lines(&texts[index]) {
                    if include_of(included).is_some() {
                        push(
                            &mut assembled,
                            &format!(
                                "! {} (not followed: included by an included list)",
                                included.trim()
                            ),
                        );
                    } else {
                        push(&mut assembled, included);
                    }
                }
            }
            _ => push(&mut assembled, &format!("! {} (not followed)", line.trim())),
        }
    }
    assembled
}

impl FilterEngine {
    fn use_scriptlets(&mut self, scriptlets: &Vec<ffi::Scriptlet>) {
        self.requests.use_resources(scriptlets.iter().map(|scriptlet| Resource {
            name: scriptlet.name.clone(),
            aliases: scriptlet.aliases.clone(),
            kind: ResourceType::Mime(MimeType::from(scriptlet.kind.as_str())),
            content: scriptlet.content.clone(),
            dependencies: scriptlet.dependencies.clone(),
            permission: PermissionMask::from_bits(scriptlet.permission),
        }));
    }

    fn check(
        &self,
        url: &str,
        hostname: &str,
        page_hostname: &str,
        request_type: &str,
        third_party: bool,
        method: &str,
    ) -> ffi::Verdict {
        let request =
            Request::preparsed(url, hostname, page_hostname, request_type, third_party, method);
        let result = self.requests.check_network_request_subset(&request, false, true);
        ffi::Verdict {
            matched: result.filter.is_some(),
            important: result.important,
            exception: result.exception.is_some(),
            redirect: result.redirect.unwrap_or_default(),
            rewritten_url: result.rewritten_url.unwrap_or_default(),
        }
    }

    fn csp_directives(
        &self,
        url: &str,
        hostname: &str,
        page_hostname: &str,
        request_type: &str,
        third_party: bool,
        method: &str,
    ) -> String {
        let request =
            Request::preparsed(url, hostname, page_hostname, request_type, third_party, method);
        self.requests.get_csp_directives(&request).unwrap_or_default()
    }

    fn check_popup(
        &self,
        url: &str,
        hostname: &str,
        page_hostname: &str,
        third_party: bool,
        popunder: bool,
    ) -> ffi::Verdict {
        let request =
            Request::preparsed(url, hostname, page_hostname, "document", third_party, "GET");
        let engine = if popunder { &self.popunders } else { &self.popups };
        let result = engine.check_network_request_subset(&request, false, true);
        ffi::Verdict {
            matched: result.filter.is_some(),
            important: result.important,
            exception: result.exception.is_some(),
            redirect: String::new(),
            rewritten_url: String::new(),
        }
    }

    fn cosmetics(&self, url: &str) -> ffi::Cosmetics {
        let resources = self.requests.url_cosmetic_resources(url);
        let mut hide_selectors: Vec<String> = resources.hide_selectors.into_iter().collect();
        let mut exceptions: Vec<String> = resources.exceptions.into_iter().collect();
        let mut procedural_actions: Vec<String> =
            resources.procedural_actions.into_iter().collect();
        // In order, so a page gets the same stylesheet each time.
        hide_selectors.sort_unstable();
        exceptions.sort_unstable();
        procedural_actions.sort_unstable();
        ffi::Cosmetics {
            hide_selectors,
            exceptions,
            generichide: resources.generichide,
            injected_script: resources.injected_script,
            procedural_actions,
        }
    }

    fn hidden_class_id_selectors(
        &self,
        classes: &Vec<String>,
        ids: &Vec<String>,
        exceptions: &Vec<String>,
    ) -> Vec<String> {
        let exceptions: HashSet<String> = exceptions.iter().cloned().collect();
        self.requests.hidden_class_id_selectors(classes, ids, &exceptions)
    }
}
