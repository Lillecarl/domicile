//! Whether each state type is one cluster: whether a struct's fields fall
//! into groups that no method joins. A method joins the fields it reads or
//! writes through `self`; fields joined by no method are separate
//! subsystems, which belong in types of their own.
//!
//! A field that only methods touching it alone use, such as an accessor's, is
//! a leaf rather than a subsystem, so it is no group. See the README's
//! "Clusters".

use std::collections::{BTreeMap, BTreeSet};

use syn::visit::Visit;

/// A struct whose fields fall into more than one group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Split {
    /// The struct's name.
    pub name: String,
    /// Its groups, each its fields' names, sorted.
    pub groups: Vec<Vec<String>>,
}

/// The fields of a struct a block reaches through `self`.
struct SelfFields<'a> {
    fields: &'a BTreeSet<String>,
    found: BTreeSet<String>,
}

impl<'ast> Visit<'ast> for SelfFields<'_> {
    fn visit_expr_field(&mut self, field: &'ast syn::ExprField) {
        if let (syn::Expr::Path(base), syn::Member::Named(member)) = (&*field.base, &field.member) {
            let member = member.to_string();
            if base.path.is_ident("self") && self.fields.contains(&member) {
                self.found.insert(member);
            }
        }
        syn::visit::visit_expr_field(self, field);
    }
}

/// Every item of `items`, and of the inline modules among them.
fn every_item<'a>(items: &'a [syn::Item], out: &mut Vec<&'a syn::Item>) {
    for item in items {
        out.push(item);
        if let syn::Item::Mod(module) = item {
            if let Some((_, inner)) = &module.content {
                every_item(inner, out);
            }
        }
    }
}

/// The structs of one crate, `files` being its parsed sources, whose fields
/// fall into more than one group.
///
/// A struct's methods are those of its `impl` blocks in the crate, trait
/// impls included. An `impl` is of the struct of its name in its own file,
/// else of the crate's only struct of that name; with several elsewhere it is
/// left out, since which one it means is not read here.
pub fn splits(files: &[syn::File]) -> Vec<Split> {
    // Each struct by its file and name: two modules may each have a `Frame`.
    let mut structs: BTreeMap<(usize, String), BTreeSet<String>> = BTreeMap::new();
    let mut impls: Vec<(usize, &syn::ItemImpl)> = Vec::new();
    for (index, file) in files.iter().enumerate() {
        let mut items = Vec::new();
        every_item(&file.items, &mut items);
        for item in items {
            match item {
                syn::Item::Struct(declared) => {
                    structs
                        .entry((index, declared.ident.to_string()))
                        .or_default()
                        .extend(
                            declared
                                .fields
                                .iter()
                                .filter_map(|field| field.ident.as_ref().map(ToString::to_string)),
                        );
                }
                syn::Item::Impl(block) => impls.push((index, block)),
                _ => {}
            }
        }
    }
    let mut touched: BTreeMap<(usize, String), Vec<BTreeSet<String>>> = BTreeMap::new();
    for (index, block) in impls {
        let syn::Type::Path(of) = &*block.self_ty else {
            continue;
        };
        let Some(name) = of
            .path
            .segments
            .last()
            .map(|segment| segment.ident.to_string())
        else {
            continue;
        };
        let key = if structs.contains_key(&(index, name.clone())) {
            (index, name)
        } else {
            let mut named = structs.keys().filter(|(_, other)| *other == name);
            match (named.next(), named.next()) {
                (Some(only), None) => only.clone(),
                _ => continue,
            }
        };
        let fields = &structs[&key];
        for inner in &block.items {
            if let syn::ImplItem::Fn(method) = inner {
                let mut visit = SelfFields {
                    fields,
                    found: BTreeSet::new(),
                };
                visit.visit_block(&method.block);
                if !visit.found.is_empty() {
                    touched.entry(key.clone()).or_default().push(visit.found);
                }
            }
        }
    }
    touched
        .into_iter()
        .filter_map(|((_, name), methods)| {
            let groups = groups(&methods);
            (groups.len() > 1).then_some(Split { name, groups })
        })
        .collect()
}

/// The groups of fields `methods` join, each method being the fields it
/// touches, leaves left out.
pub fn groups(methods: &[BTreeSet<String>]) -> Vec<Vec<String>> {
    let mut parent: BTreeMap<&str, &str> = BTreeMap::new();
    fn root<'a>(parent: &BTreeMap<&'a str, &'a str>, field: &'a str) -> &'a str {
        let mut at = field;
        while let Some(&up) = parent.get(at) {
            if up == at {
                break;
            }
            at = up;
        }
        at
    }
    for method in methods {
        for field in method {
            parent.entry(field.as_str()).or_insert(field.as_str());
        }
        let mut fields = method.iter();
        if let Some(first) = fields.next() {
            for other in fields {
                let (one, two) = (root(&parent, first), root(&parent, other));
                parent.insert(one, two);
            }
        }
    }
    let mut grouped: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for &field in parent.keys() {
        grouped
            .entry(root(&parent, field))
            .or_default()
            .push(field.to_string());
    }
    let mut groups: Vec<Vec<String>> = grouped
        .into_values()
        .filter(|group| group.len() > 1)
        .collect();
    groups.sort();
    groups
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(source: &str) -> Vec<syn::File> {
        vec![syn::parse_file(source).expect("parses")]
    }

    #[test]
    fn fields_a_method_joins_are_one_group() {
        let files = parsed(
            "struct Desk { windows: u8, focus: u8, displays: u8, scale: u8 }
             impl Desk {
                 fn focus(&mut self) { self.focus = self.windows; }
                 fn scale(&self) -> u8 { self.displays * self.scale }
                 fn place(&mut self) { self.windows = self.displays; }
             }",
        );
        assert_eq!(splits(&files), []);
    }

    #[test]
    fn fields_no_method_joins_are_separate_groups() {
        let files = parsed(
            "struct Desk { windows: u8, focus: u8, displays: u8, scale: u8 }
             impl Desk {
                 fn focus(&mut self) { self.focus = self.windows; }
                 fn scale(&self) -> u8 { self.displays * self.scale }
             }",
        );
        assert_eq!(
            splits(&files),
            [Split {
                name: "Desk".to_string(),
                groups: vec![
                    vec!["displays".to_string(), "scale".to_string()],
                    vec!["focus".to_string(), "windows".to_string()],
                ],
            }]
        );
    }

    #[test]
    fn two_structs_of_one_name_are_two_types() {
        let files = vec![
            syn::parse_file(
                "struct Frame { buffer: u8, fence: u8 }
                 impl Frame { fn wait(&self) -> u8 { self.buffer + self.fence } }",
            )
            .expect("parses"),
            syn::parse_file(
                "struct Frame { at: u8, sampled: u8 }
                 impl Frame { fn sample(&self) -> u8 { self.at + self.sampled } }",
            )
            .expect("parses"),
        ];
        assert_eq!(splits(&files), []);
    }

    #[test]
    fn a_field_only_its_own_accessors_touch_is_a_leaf() {
        let files = parsed(
            "struct Desk { windows: u8, focus: u8, seat: u8 }
             impl Desk { fn focus(&mut self) { self.focus = self.windows; } }
             impl SeatHandler for Desk { fn seat(&mut self) -> &mut u8 { &mut self.seat } }",
        );
        assert_eq!(splits(&files), []);
    }
}
