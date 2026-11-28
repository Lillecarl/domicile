//! The engine's C ABI, `domicile_engine.h`, as the compositor reads it.
//!
//! [`builder`] is the one bindgen configuration: `domicile-compositor`'s
//! build script generates its bindings with it, and
//! `domicile-engine-abi-diff` reads two headers with it. [`regressions`]
//! compares two trees' bindings and names every change a released engine
//! could not take.
//!
//! The compositor and the engine ship separately, and a compositor must work
//! with the engine released before it: the engine reads the prefix of
//! [`GROWS_AT_THE_END`] it knows, and every other struct, constant, type and
//! function it shares with the compositor keeps its meaning. Removing an item
//! is fine, since a newer compositor no longer uses it and an older engine
//! keeps it.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The engine's source tree, from the repository's root. The headers include
/// each other from it.
pub const SOURCE: &str = "packages/domicile-engine/src";

/// The headers that make up the ABI, from [`SOURCE`]: the library's, and the
/// test probes kept apart from it.
pub const HEADERS: &[&str] = &[
    "components/domicile/engine/domicile_engine.h",
    "components/domicile/engine/domicile_engine_spike.h",
];

/// The structs an engine reads only the prefix of, so a newer compositor may
/// append fields to them. Every other struct is fixed once released.
pub const GROWS_AT_THE_END: &[&str] = &["DomicileEngineCallbacks"];

/// bindgen, configured for [`HEADERS`] under `source`: every `Domicile*`,
/// `domicile_*` and `DOMICILE_*` item, with the headers' comments as docs.
pub fn builder(source: &Path) -> bindgen::Builder {
    HEADERS
        .iter()
        .fold(bindgen::Builder::default(), |builder, header| {
            builder.header(source.join(header).to_string_lossy())
        })
        .clang_arg(format!("-I{}", source.display()))
        // As the engine compiles them: the probes' header uses `bool` without
        // `<stdbool.h>`.
        .clang_args(["-x", "c++", "-std=c++20"])
        // The headers' `//` comments are their docs.
        .clang_arg("-fparse-all-comments")
        .allowlist_item("(Domicile|domicile_|DOMICILE_).*")
        .ctypes_prefix("::std::ffi")
        .prepend_enum_name(false)
        .derive_default(true)
        .derive_partialeq(true)
        .derive_eq(true)
        // Function pointers compare by address, which is not meaningful.
        .no_partialeq("DomicileEngineCallbacks")
        .merge_extern_blocks(true)
        // The same text with or without rustfmt installed, so the build
        // script's one edit finds what it edits everywhere.
        .formatter(bindgen::Formatter::None)
}

/// Every file under `source` that [`builder`] reads.
pub fn inputs(source: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    HEADERS.iter().map(move |header| source.join(header))
}

/// Generates the bindings for the headers under `source`, as [`regressions`]
/// reads them: without docs or layout tests, so a reworded comment changes
/// nothing.
pub fn bindings_to_compare(source: &Path) -> Result<String, bindgen::BindgenError> {
    builder(source)
        .generate_comments(false)
        .layout_tests(false)
        .generate()
        .map(|bindings| bindings.to_string())
}

/// What a released engine could not take in a newer header.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Regression {
    /// The item, as the header names it.
    pub item: String,
    /// What changed and what to do instead.
    pub why: String,
}

impl std::fmt::Display for Regression {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.item, self.why)
    }
}

/// Why two bindings cannot be compared.
#[derive(Debug)]
pub struct Unreadable {
    /// Which of the two.
    pub which: &'static str,
    pub error: syn::Error,
}

impl std::fmt::Display for Unreadable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "the {} bindings are not Rust: {}",
            self.which, self.error
        )
    }
}

impl std::error::Error for Unreadable {}

/// Every change in `current` that an engine built from `released` could not
/// take. Both are bindgen's output for a header, from
/// [`bindings_to_compare`].
pub fn regressions(released: &str, current: &str) -> Result<Vec<Regression>, Unreadable> {
    let released = items(released).map_err(|error| Unreadable {
        which: "released",
        error,
    })?;
    let current = items(current).map_err(|error| Unreadable {
        which: "current",
        error,
    })?;
    Ok(released
        .iter()
        .filter_map(|(name, before)| match current.get(name) {
            // Removed: a newer compositor no longer uses it.
            None => None,
            Some(after) => regression(name, before, after),
        })
        .collect())
}

/// One item of the ABI, reduced to what an engine depends on.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Item {
    /// A struct's fields in order, each as `name: type`.
    Struct(Vec<String>),
    /// A typedef's type.
    Type(String),
    /// A constant's type and value.
    Const(String),
    /// A function's parameter types and its return type.
    Function(String),
    /// Anything else bindgen writes, such as a union, whole.
    Other(String),
}

impl Item {
    fn describe(&self) -> String {
        match self {
            Item::Struct(fields) => format!("{{ {} }}", fields.join(", ")),
            Item::Type(it) | Item::Const(it) | Item::Function(it) | Item::Other(it) => it.clone(),
        }
    }
}

fn regression(name: &str, before: &Item, after: &Item) -> Option<Regression> {
    if before == after {
        return None;
    }
    let why = match (before, after) {
        (Item::Struct(old), Item::Struct(new)) if GROWS_AT_THE_END.contains(&name) => {
            let kept = old.iter().zip(new).take_while(|(a, b)| a == b).count();
            if kept == old.len() {
                return None;
            }
            format!(
                "a released engine reads its first {} fields, so they must stay first and \
                 unchanged; field {} was `{}` and is now {}. Append new fields at the end",
                old.len(),
                kept + 1,
                old[kept],
                new.get(kept)
                    .map_or_else(|| "gone".to_owned(), |field| format!("`{field}`")),
            )
        }
        (Item::Struct(_), _) => format!(
            "a released engine lays it out as {}, and this header as {}. Leave it as it was \
             and add a new struct, with a new function or callback that takes it",
            before.describe(),
            after.describe(),
        ),
        (Item::Function(_), _) => format!(
            "a released engine takes {}, and this header {}. Leave it as it was and add a new \
             function",
            before.describe(),
            after.describe(),
        ),
        _ => format!(
            "a released engine reads it as {}, and this header as {}. Leave it as it was and \
             add a new name",
            before.describe(),
            after.describe(),
        ),
    };
    Some(Regression {
        item: name.to_owned(),
        why,
    })
}

/// The items of bindgen's output, by name.
fn items(bindings: &str) -> Result<BTreeMap<String, Item>, syn::Error> {
    let file = syn::parse_file(bindings)?;
    let mut items = BTreeMap::new();
    for item in file.items {
        match item {
            syn::Item::Struct(it) => {
                let fields = it
                    .fields
                    .iter()
                    .map(|field| {
                        let name = field
                            .ident
                            .as_ref()
                            .map_or_else(String::new, ToString::to_string);
                        format!("{name}: {}", tokens(&field.ty))
                    })
                    .collect();
                items.insert(it.ident.to_string(), Item::Struct(fields));
            }
            syn::Item::Type(it) => {
                items.insert(it.ident.to_string(), Item::Type(tokens(&it.ty)));
            }
            syn::Item::Const(it) if it.ident != "_" => {
                items.insert(
                    it.ident.to_string(),
                    Item::Const(format!("{} = {}", tokens(&it.ty), tokens(&it.expr))),
                );
            }
            syn::Item::ForeignMod(block) => {
                for foreign in block.items {
                    if let syn::ForeignItem::Fn(function) = foreign {
                        items.insert(
                            function.sig.ident.to_string(),
                            Item::Function(signature(&function.sig)),
                        );
                    }
                }
            }
            syn::Item::Union(it) => {
                let mut it = it;
                it.attrs.clear();
                items.insert(it.ident.to_string(), Item::Other(tokens(&it)));
            }
            // Trait impls, such as `Default`, follow from the items above.
            _ => {}
        }
    }
    Ok(items)
}

/// A function's parameter types and return type. Parameter names may change.
fn signature(sig: &syn::Signature) -> String {
    let inputs: Vec<String> = sig
        .inputs
        .iter()
        .map(|input| match input {
            syn::FnArg::Typed(typed) => tokens(&typed.ty),
            syn::FnArg::Receiver(receiver) => tokens(receiver),
        })
        .collect();
    let variadic = if sig.variadic.is_some() { ", ..." } else { "" };
    format!(
        "fn({}{variadic}){}",
        inputs.join(", "),
        match &sig.output {
            syn::ReturnType::Default => String::new(),
            syn::ReturnType::Type(_, ty) => format!(" -> {}", tokens(ty)),
        }
    )
}

/// `it` as text, without the spaces `TokenStream` puts around `::` and after
/// `*`.
fn tokens(it: &impl quote::ToTokens) -> String {
    it.to_token_stream()
        .to_string()
        .replace(" :: ", "::")
        .replace(":: ", "::")
        .replace("* ", "*")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// bindgen's output for a small header, as [`bindings_to_compare`] writes
    /// it.
    const RELEASED: &str = r#"
        pub type DomicileSurfaceId = u32;
        pub const DOMICILE_CLIPBOARD_COPY: u32 = 0;
        #[repr(C)]
        #[derive(Debug, Default, Copy, Clone, PartialEq)]
        pub struct DomicileDisplay { pub id: i64, pub width: i32 }
        #[repr(C)]
        #[derive(Debug, Copy, Clone)]
        pub struct DomicileEngineCallbacks {
            pub user_data: *mut ::std::ffi::c_void,
            pub configure: ::std::option::Option<unsafe extern "C" fn(user_data: *mut ::std::ffi::c_void, surface: DomicileSurfaceId)>,
        }
        impl Default for DomicileEngineCallbacks { fn default() -> Self { unimplemented!() } }
        unsafe extern "C" {
            pub fn domicile_engine_fd(engine: *mut DomicileEngine) -> ::std::ffi::c_int;
        }
    "#;

    fn why(current: &str) -> Vec<String> {
        regressions(RELEASED, current)
            .expect("both parse")
            .into_iter()
            .map(|it| it.item)
            .collect()
    }

    #[test]
    fn the_same_header_has_no_regressions() {
        assert_eq!(why(RELEASED), Vec::<String>::new());
    }

    #[test]
    fn new_items_and_removed_ones_are_fine() {
        let current = RELEASED
            .replace("pub const DOMICILE_CLIPBOARD_COPY: u32 = 0;", "")
            .replace(
                "pub type DomicileSurfaceId = u32;",
                "pub type DomicileSurfaceId = u32; pub const DOMICILE_NEW: u32 = 7;",
            );
        assert_eq!(why(&current), Vec::<String>::new());
    }

    #[test]
    fn a_field_added_to_a_fixed_struct_is_refused() {
        let current = RELEASED.replace(
            "pub struct DomicileDisplay { pub id: i64, pub width: i32 }",
            "pub struct DomicileDisplay { pub id: i64, pub width: i32, pub height: i32 }",
        );
        assert_eq!(why(&current), ["DomicileDisplay"]);
    }

    #[test]
    fn a_retyped_field_is_refused() {
        let current = RELEASED.replace("pub width: i32", "pub width: u32");
        assert_eq!(why(&current), ["DomicileDisplay"]);
    }

    #[test]
    fn a_callback_appended_at_the_end_is_fine() {
        let current = RELEASED.replace(
            "surface: DomicileSurfaceId)>,\n        }",
            "surface: DomicileSurfaceId)>,\n            pub showing: ::std::option::Option<unsafe extern \"C\" fn(user_data: *mut ::std::ffi::c_void)>,\n        }",
        );
        assert_ne!(current, RELEASED);
        assert_eq!(why(&current), Vec::<String>::new());
    }

    #[test]
    fn a_callback_put_before_a_released_one_is_refused() {
        let current = RELEASED.replace(
            "pub user_data: *mut ::std::ffi::c_void,",
            "pub user_data: *mut ::std::ffi::c_void, pub early: u32,",
        );
        let found = regressions(RELEASED, &current).expect("both parse");
        assert_eq!(found.len(), 1);
        assert!(
            found[0].why.contains("field 2 was `configure"),
            "{}",
            found[0].why
        );
    }

    #[test]
    fn a_changed_constant_type_or_function_is_refused() {
        let current = RELEASED
            .replace(
                "DOMICILE_CLIPBOARD_COPY: u32 = 0",
                "DOMICILE_CLIPBOARD_COPY: u32 = 1",
            )
            .replace("DomicileSurfaceId = u32", "DomicileSurfaceId = u64")
            .replace("-> ::std::ffi::c_int", "-> u32");
        assert_eq!(
            why(&current),
            [
                "DOMICILE_CLIPBOARD_COPY",
                "DomicileSurfaceId",
                "domicile_engine_fd"
            ]
        );
    }

    #[test]
    fn a_renamed_parameter_is_fine() {
        let current = RELEASED.replace("fd(engine:", "fd(handle:");
        assert_eq!(why(&current), Vec::<String>::new());
    }
}
