//! `org.freedesktop.impl.portal.FileChooser`: the files an application opens,
//! or where it saves.
//!
//! The shell's picker matches extensions and answers with paths. This turns
//! the portal's globs, MIME types and byte-string paths into those, and the
//! answer back into `file://` URIs. See `docs/PORTALS.md`.

use std::collections::HashMap;
use std::ffi::OsStr;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use domicile_host::file_filters::{extensions, MimeTypes};
use domicile_host::uri::file_uri;
use domicile_protocol::{
    FileChoice, FileChoiceOption, FileChooserAnswer, FileChooserDialog, FileChooserMode,
    FileFilter, PortalAnswer, PortalKind,
};
use tracing::warn;
use zbus::message::Header;
use zbus::object_server::ObjectServer;
use zbus::{OwnedObjectPath, OwnedVariant, Variant};

use domicile_portal::queue::{Call, Queue};
use domicile_portal::value;

/// A portal filter: its name and `(type, pattern)` pairs.
type PortalFilter = (String, Vec<(u32, String)>);

/// A portal choice: id, label, `(id, label)` options and the initial option.
type PortalChoice = (String, String, Vec<(String, String)>, String);

/// The `FileChooser` backend object.
pub struct FileChooser {
    pub queue: Arc<Queue>,
    /// Where shared-mime-info's `globs2` files are, for MIME type filters.
    pub data_dirs: Vec<PathBuf>,
    /// The user's home directory, for the picker's places.
    pub home: String,
}

/// A call's options, or its results.
type Values = HashMap<String, OwnedVariant>;

#[zbus::interface(name = "org.freedesktop.impl.portal.FileChooser")]
impl FileChooser {
    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn open_file(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(header)] header: Header<'_>,
        handle: OwnedObjectPath,
        app_id: String,
        parent_window: String,
        title: String,
        options: Values,
    ) -> (u32, Values) {
        let mode = FileChooserMode::Open;
        let call = Call::open(&self.queue, server, &header, handle).await;
        self.choose(call, app_id, &parent_window, mode, title, options)
            .await
    }

    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn save_file(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(header)] header: Header<'_>,
        handle: OwnedObjectPath,
        app_id: String,
        parent_window: String,
        title: String,
        options: Values,
    ) -> (u32, Values) {
        let mode = FileChooserMode::Save;
        let call = Call::open(&self.queue, server, &header, handle).await;
        self.choose(call, app_id, &parent_window, mode, title, options)
            .await
    }

    #[allow(clippy::too_many_arguments)] // The spec's own signature.
    async fn save_files(
        &self,
        #[zbus(object_server)] server: &ObjectServer,
        #[zbus(header)] header: Header<'_>,
        handle: OwnedObjectPath,
        app_id: String,
        parent_window: String,
        title: String,
        options: Values,
    ) -> (u32, Values) {
        let mode = FileChooserMode::SaveFiles;
        let call = Call::open(&self.queue, server, &header, handle).await;
        self.choose(call, app_id, &parent_window, mode, title, options)
            .await
    }
}

impl FileChooser {
    async fn choose(
        &self,
        call: Call<'_>,
        app_id: String,
        parent_window: &str,
        mode: FileChooserMode,
        title: String,
        options: Values,
    ) -> (u32, Values) {
        let types = MimeTypes::read(&self.data_dirs).unwrap_or_else(|why| {
            tracing::error!(%why, "MIME types are unreadable; file filters by type match nothing");
            MimeTypes::default()
        });
        let asked = Asked::new(mode, title, options, &types, &self.home);
        if !asked.files.iter().all(|name| is_file_name(name)) {
            warn!(%app_id, "an application asked to save a file under a path, not a name");
            call.end().await;
            return (2, HashMap::new());
        }
        let kind = PortalKind::FileChooser(asked.dialog.clone());
        let answer = call.ask(app_id, parent_window, kind).await;
        asked.respond(answer)
    }
}

/// A request as sent to the shell, and the portal filters its indices name.
struct Asked {
    dialog: FileChooserDialog,
    /// The portal's own filter for each of `dialog.filters`.
    filters: Vec<PortalFilter>,
    /// The name each of `dialog.files` shows, as sent: it may not be UTF-8.
    files: Vec<Vec<u8>>,
}

impl Asked {
    /// The dialog `options` describe. An option of the wrong type reads as
    /// absent.
    fn new(
        mode: FileChooserMode,
        title: String,
        mut options: HashMap<String, OwnedVariant>,
        types: &MimeTypes,
        home: &str,
    ) -> Self {
        let mut take = |name: &str| options.remove(name);
        let flag = |value: Option<OwnedVariant>| value.and_then(|value| bool::try_from(value).ok());
        let text =
            |value: Option<OwnedVariant>| value.and_then(|value| String::try_from(value).ok());
        let path = |value: Option<OwnedVariant>| {
            value
                .and_then(|value| Vec::<u8>::try_from(value).ok())
                .map(|bytes| byte_string(&bytes))
        };

        let accept_label = text(take("accept_label"));
        let multiple = flag(take("multiple")).unwrap_or(false);
        let directory = flag(take("directory")).unwrap_or(false);
        let mut portal_filters: Vec<PortalFilter> =
            take("filters").and_then(value::read).unwrap_or_default();
        let current: Option<PortalFilter> = take("current_filter").and_then(value::read);
        if let Some(current) = &current {
            if !portal_filters.contains(current) {
                portal_filters.push(current.clone());
            }
        }
        let (filters, sent): (Vec<PortalFilter>, Vec<FileFilter>) = portal_filters
            .into_iter()
            .filter_map(|(name, patterns)| {
                let extensions = extensions(&patterns, types)?;
                Some(((name.clone(), patterns), FileFilter { name, extensions }))
            })
            .unzip();
        let current_filter = current
            .and_then(|current| filters.iter().position(|kept| *kept == current))
            .map(|index| index as u32);
        let choices: Vec<PortalChoice> = take("choices").and_then(value::read).unwrap_or_default();
        let files: Vec<Vec<u8>> = take("files")
            .and_then(|value| Vec::<Vec<u8>>::try_from(value).ok())
            .unwrap_or_default()
            .iter()
            .map(|name| unterminated(name).to_vec())
            .collect();
        let mut current_folder =
            path(take("current_folder")).and_then(|sent| folder(Path::new(&sent)));
        let mut current_name = text(take("current_name"));
        if let Some(file) = path(take("current_file")) {
            let file = PathBuf::from(file);
            current_folder = file.parent().and_then(folder);
            current_name = file
                .file_name()
                .map(|name| name.to_string_lossy().into_owned());
        }

        Asked {
            dialog: FileChooserDialog {
                mode,
                title,
                accept_label,
                multiple,
                directory,
                filters: sent,
                current_filter,
                current_folder,
                home: home.to_string(),
                current_name,
                files: files
                    .iter()
                    .map(|name| String::from_utf8_lossy(name).into_owned())
                    .collect(),
                choices: choices
                    .into_iter()
                    .map(|(id, label, options, initial)| FileChoice {
                        id,
                        label,
                        initial: starting(initial, &options),
                        options: options
                            .into_iter()
                            .map(|(id, label)| FileChoiceOption { id, label })
                            .collect(),
                    })
                    .collect(),
            },
            filters,
            files,
        }
    }

    /// The portal's response and results for the shell's `answer`.
    fn respond(&self, answer: PortalAnswer) -> (u32, HashMap<String, OwnedVariant>) {
        match answer {
            PortalAnswer::FileChooser(chosen) => match self.results(chosen) {
                Ok(results) => (0, results),
                Err(why) => {
                    warn!(why, "the shell's file choice is not one the dialog offered");
                    (2, HashMap::new())
                }
            },
            PortalAnswer::Canceled => (1, HashMap::new()),
            // The queue takes no other kind's answer; see `PortalKind::accepts`.
            _ => (2, HashMap::new()),
        }
    }

    /// `uris`, `choices` and `current_filter` for what the shell chose, and
    /// that a file opened may be written: a sandboxed editor saves to it.
    fn results(
        &self,
        chosen: FileChooserAnswer,
    ) -> Result<HashMap<String, OwnedVariant>, &'static str> {
        if !chosen.paths.iter().all(|path| path.starts_with('/')) {
            return Err("a path is not absolute");
        }
        let paths: Vec<Vec<u8>> = match self.dialog.mode {
            FileChooserMode::SaveFiles => chosen
                .paths
                .iter()
                .flat_map(|folder| new_paths(folder.trim_end_matches('/'), &self.files))
                .collect(),
            FileChooserMode::Open | FileChooserMode::Save => {
                chosen.paths.into_iter().map(String::into_bytes).collect()
            }
        };
        let uris: Vec<String> = paths.iter().map(file_uri).collect();
        let choices: Vec<(String, String)> = chosen.choices.into_iter().collect();
        let mut results = HashMap::from([
            ("uris".to_string(), owned(Variant::from(uris))),
            ("choices".to_string(), owned(Variant::from(choices))),
        ]);
        if self.dialog.mode == FileChooserMode::Open {
            results.insert("writable".to_string(), OwnedVariant::from(true));
        }
        if let Some(index) = chosen.current_filter {
            let filter = self
                .filters
                .get(index as usize)
                .ok_or("the filter is not one the dialog offered")?;
            results.insert(
                "current_filter".to_string(),
                owned(Variant::from(filter.clone())),
            );
        }
        Ok(results)
    }
}

/// The option a choice starts at: `initial`, or, when the application leaves
/// it to the portal with an empty one, the first. A choice without options is
/// a yes or no, and starts at no.
fn starting(initial: String, options: &[(String, String)]) -> String {
    if initial.is_empty() {
        options
            .first()
            .map_or_else(|| "false".to_string(), |(id, _)| id.clone())
    } else {
        initial
    }
}

/// Whether `name` names a file in whichever folder it is joined to. The
/// frontend passes on what the application sent, and gives it the file.
fn is_file_name(name: &[u8]) -> bool {
    !matches!(name, b"" | b"." | b"..") && !name.iter().any(|byte| matches!(byte, b'/' | b'\0'))
}

/// A path in `folder` for each of `names` that no file and no other name has:
/// `image.png` is `image(1).png` when it is taken. The application writes to
/// these without asking.
fn new_paths(folder: &str, names: &[Vec<u8>]) -> Vec<Vec<u8>> {
    let mut paths = Vec::new();
    for name in names {
        let path = std::iter::once(name.clone())
            .chain((1u32..).map(|copy| numbered(name, copy)))
            .map(|name| [folder.as_bytes(), b"/", &name].concat())
            // Not `exists`, which a dangling link is not.
            .find(|path| {
                !paths.contains(path) && std::fs::symlink_metadata(OsStr::from_bytes(path)).is_err()
            })
            .expect("a folder holds fewer files than there are numbers");
        paths.push(path);
    }
    paths
}

/// `name` with `(copy)` before its extension.
fn numbered(name: &[u8], copy: u32) -> Vec<u8> {
    let extension = name
        .iter()
        .rposition(|&byte| byte == b'.')
        .filter(|&dot| dot > 0)
        .unwrap_or(name.len());
    let (stem, extension) = name.split_at(extension);
    [stem, format!("({copy})").as_bytes(), extension].concat()
}

/// `sent` as a folder the picker can start in, without a trailing slash.
/// `None`, which starts it in the home, for one that is not absolute: Chromium
/// and Electron send `.` when the application suggests a name alone.
fn folder(sent: &Path) -> Option<String> {
    sent.is_absolute()
        .then(|| sent.components().collect::<PathBuf>().display().to_string())
}

/// A portal byte-string path as text.
fn byte_string(bytes: &[u8]) -> String {
    String::from_utf8_lossy(unterminated(bytes)).into_owned()
}

/// A portal byte string without its trailing NUL.
fn unterminated(bytes: &[u8]) -> &[u8] {
    bytes.strip_suffix(b"\0").unwrap_or(bytes)
}

/// `value` owned, for a reply. Fails only for a file descriptor, which no
/// result here holds.
fn owned(value: Variant<'_>) -> OwnedVariant {
    OwnedVariant::try_from(value).expect("no file descriptors in a file chooser's results")
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use super::*;
    use domicile_portal::request::Request;
    use domicile_portal::testing::{call, connected, listened_queue, options, path, reply};
    use domicile_portal::OBJECT_PATH;

    fn filter(name: &str, patterns: &[(u32, &str)]) -> PortalFilter {
        (
            name.into(),
            patterns
                .iter()
                .map(|(kind, pattern)| (*kind, pattern.to_string()))
                .collect(),
        )
    }

    /// A path as the portal sends it: bytes ending in a NUL.
    fn bytes(path: &str) -> Variant<'static> {
        Variant::from([path.as_bytes(), b"\0"].concat())
    }

    fn images() -> PortalFilter {
        filter("Images", &[(0, "*.[pP][nN][gG]"), (1, "image/jpeg")])
    }

    fn types() -> MimeTypes {
        MimeTypes::parse("50:image/jpeg:*.jpg\n")
    }

    fn opened(sent: Vec<(&str, Variant<'static>)>) -> Asked {
        Asked::new(
            FileChooserMode::Open,
            "Open Image".into(),
            options(sent),
            &types(),
            "/home/me",
        )
    }

    fn chosen(paths: &[&str]) -> PortalAnswer {
        PortalAnswer::FileChooser(FileChooserAnswer {
            paths: paths.iter().map(|path| path.to_string()).collect(),
            choices: Default::default(),
            current_filter: None,
        })
    }

    fn uris(results: &HashMap<String, OwnedVariant>) -> Vec<String> {
        Vec::<String>::try_from(results["uris"].try_clone().expect("cloned")).expect("as")
    }

    #[test]
    fn an_open_dialog_reads_every_option() {
        let asked = opened(vec![
            ("accept_label", Variant::from("Pick")),
            ("multiple", Variant::from(true)),
            ("directory", Variant::from(false)),
            ("modal", Variant::from(true)),
            (
                "filters",
                Variant::from(vec![images(), filter("All", &[(0, "*")])]),
            ),
            ("current_filter", Variant::from(filter("All", &[(0, "*")]))),
            ("current_folder", bytes("/home/me/Pictures")),
            (
                "choices",
                Variant::from(vec![
                    (
                        "encoding".to_string(),
                        "Encoding".to_string(),
                        vec![("utf8".to_string(), "UTF-8".to_string())],
                        "utf8".to_string(),
                    ),
                    (
                        "readonly".to_string(),
                        "Read only".to_string(),
                        Vec::<(String, String)>::new(),
                        "false".to_string(),
                    ),
                ]),
            ),
        ]);

        assert_eq!(
            asked.dialog,
            FileChooserDialog {
                mode: FileChooserMode::Open,
                title: "Open Image".into(),
                accept_label: Some("Pick".into()),
                multiple: true,
                directory: false,
                filters: vec![
                    FileFilter {
                        name: "Images".into(),
                        extensions: vec!["png".into(), "jpg".into()],
                    },
                    FileFilter {
                        name: "All".into(),
                        extensions: vec![],
                    },
                ],
                current_filter: Some(1),
                current_folder: Some("/home/me/Pictures".into()),
                home: "/home/me".into(),
                current_name: None,
                files: vec![],
                choices: vec![
                    FileChoice {
                        id: "encoding".into(),
                        label: "Encoding".into(),
                        options: vec![FileChoiceOption {
                            id: "utf8".into(),
                            label: "UTF-8".into(),
                        }],
                        initial: "utf8".into(),
                    },
                    FileChoice {
                        id: "readonly".into(),
                        label: "Read only".into(),
                        options: vec![],
                        initial: "false".into(),
                    },
                ],
            }
        );
    }

    #[test]
    fn filters_and_choices_with_too_few_parts_are_left_out() {
        let asked = opened(vec![
            ("filters", Variant::from(vec![("All",)])),
            ("current_filter", Variant::from(("All",))),
            ("choices", Variant::from(vec![("encoding", "Encoding")])),
        ]);

        assert_eq!(asked.dialog.filters, []);
        assert_eq!(asked.dialog.current_filter, None);
        assert_eq!(asked.dialog.choices, []);
    }

    #[test]
    fn a_filter_the_picker_cannot_match_is_left_out() {
        let asked = opened(vec![(
            "filters",
            Variant::from(vec![filter("Makefiles", &[(0, "Makefile")]), images()]),
        )]);

        assert_eq!(
            asked
                .dialog
                .filters
                .iter()
                .map(|kept| kept.name.as_str())
                .collect::<Vec<_>>(),
            ["Images"]
        );
    }

    #[test]
    fn a_current_filter_outside_the_list_is_added_to_it() {
        // The spec applies it unconditionally when the list is empty.
        let asked = opened(vec![("current_filter", Variant::from(images()))]);

        assert_eq!(asked.dialog.filters.len(), 1);
        assert_eq!(asked.dialog.current_filter, Some(0));
    }

    #[test]
    fn a_current_file_is_where_a_save_starts_and_what_it_is_called() {
        let asked = Asked::new(
            FileChooserMode::Save,
            "Save".into(),
            options(vec![
                ("current_name", Variant::from("ignored.txt")),
                ("current_file", bytes("/home/me/notes.txt")),
            ]),
            &types(),
            "/home/me",
        );

        assert_eq!(
            (asked.dialog.current_folder, asked.dialog.current_name),
            (Some("/home/me".into()), Some("notes.txt".into()))
        );
    }

    #[test]
    fn a_save_with_no_full_path_starts_in_the_home() {
        // Chromium and Electron send `.` for a default path of `notes.txt`.
        let started = |option: &'static str, path: &str| {
            Asked::new(
                FileChooserMode::Save,
                "Save".into(),
                options(vec![(option, bytes(path))]),
                &types(),
                "/home/me",
            )
            .dialog
            .current_folder
        };

        assert_eq!(started("current_folder", "."), None);
        assert_eq!(started("current_folder", ""), None);
        assert_eq!(started("current_file", "notes.txt"), None);
    }

    #[test]
    fn a_folder_is_named_without_its_last_slash() {
        let folder = |path: &str| {
            opened(vec![("current_folder", bytes(path))])
                .dialog
                .current_folder
        };

        assert_eq!(
            folder("/home/me/Pictures/"),
            Some("/home/me/Pictures".into())
        );
        assert_eq!(folder("/"), Some("/".into()));
    }

    #[test]
    fn save_files_lists_the_names_it_saves() {
        let asked = Asked::new(
            FileChooserMode::SaveFiles,
            "Save".into(),
            options(vec![(
                "files",
                Variant::from(vec![b"a.txt\0".to_vec(), b"b c.txt\0".to_vec()]),
            )]),
            &types(),
            "/home/me",
        );

        assert_eq!(asked.dialog.files, ["a.txt", "b c.txt"]);
    }

    #[test]
    fn chosen_paths_are_answered_as_file_uris_with_the_choices_and_filter() {
        let asked = opened(vec![("filters", Variant::from(vec![images()]))]);

        let (response, results) = asked.respond(PortalAnswer::FileChooser(FileChooserAnswer {
            paths: vec!["/home/me/a b#1.png".into()],
            choices: [("encoding".to_string(), "utf8".to_string())].into(),
            current_filter: Some(0),
        }));

        assert_eq!(response, 0);
        assert_eq!(uris(&results), ["file:///home/me/a%20b%231.png"]);
        assert_eq!(results.get("writable"), Some(&OwnedVariant::from(true)));
        assert_eq!(
            Vec::<(String, String)>::try_from(results["choices"].try_clone().expect("cloned"))
                .expect("a(ss)"),
            [("encoding".to_string(), "utf8".to_string())]
        );
        assert_eq!(
            PortalFilter::try_from(results["current_filter"].try_clone().expect("cloned"))
                .expect("(sa(us))"),
            images()
        );
    }

    #[test]
    fn save_files_answers_a_uri_per_name_in_the_chosen_folder() {
        let asked = Asked::new(
            FileChooserMode::SaveFiles,
            "Save".into(),
            options(vec![(
                "files",
                Variant::from(vec![b"a.txt\0".to_vec(), b"b.txt\0".to_vec()]),
            )]),
            &types(),
            "/home/me",
        );

        let (_, results) = asked.respond(chosen(&["/tmp/out"]));

        assert_eq!(
            uris(&results),
            ["file:///tmp/out/a.txt", "file:///tmp/out/b.txt"]
        );
    }

    #[test]
    fn save_files_asks_nothing_for_a_name_that_is_a_path() {
        let (queue, published) = listened_queue();
        let chooser = FileChooser {
            queue,
            data_dirs: Vec::new(),
            home: "/home/me".into(),
        };
        let (server, client) = connected(move |builder| builder.serve_at(OBJECT_PATH, chooser));
        const REQUEST: &str = "/org/freedesktop/portal/desktop/request/1_7/t";

        for name in ["../a.txt", "/a.txt", "a/b.txt", "..", ".", "", "a\0b"] {
            let sent = (
                path(REQUEST),
                "org.example.Editor",
                "",
                "Save",
                options(vec![(
                    "files",
                    Variant::from(vec![b"b.txt\0".to_vec(), [name.as_bytes(), b"\0"].concat()]),
                )]),
            );
            let client = client.clone();
            let (told, heard) = channel();
            thread::spawn(move || {
                let interface = "org.freedesktop.impl.portal.FileChooser";
                let answer = call(&client, interface, "SaveFiles", &sent);
                told.send(reply(answer.expect("SaveFiles answered")))
            });

            assert_eq!(
                heard.recv_timeout(Duration::from_secs(10)),
                Ok((2, HashMap::new())),
                "{name:?}"
            );
            let request = zbus::block_on(server.object_server().interface::<_, Request>(REQUEST));
            assert!(request.is_err(), "{name:?} left its request behind");
        }
        assert!(published.try_iter().all(|(asked, _)| asked.is_empty()));
    }

    #[test]
    fn save_files_renames_what_would_replace_a_file() {
        let folder =
            std::env::temp_dir().join(format!("domicile-save-files-{}", std::process::id()));
        std::fs::create_dir(&folder).expect("a new folder");
        std::fs::write(folder.join("image.png"), "").expect("written");
        std::os::unix::fs::symlink("nowhere", folder.join("notes")).expect("a dangling link");
        let asked = Asked::new(
            FileChooserMode::SaveFiles,
            "Save".into(),
            options(vec![(
                "files",
                Variant::from(vec![
                    b"image.png\0".to_vec(),
                    b"image.png\0".to_vec(),
                    b"notes\0".to_vec(),
                    b"new.txt\0".to_vec(),
                ]),
            )]),
            &types(),
            "/home/me",
        );
        let folder_path = folder.display().to_string();

        let (_, results) = asked.respond(chosen(&[&folder_path]));

        std::fs::remove_dir_all(&folder).expect("removed");
        assert_eq!(
            uris(&results),
            ["image(1).png", "image(2).png", "notes(1)", "new.txt"]
                .map(|name| file_uri(&format!("{folder_path}/{name}")))
        );
    }

    #[test]
    fn an_answer_that_is_not_a_file_choice_chooses_nothing() {
        let asked = opened(vec![]);

        assert_eq!(asked.respond(PortalAnswer::Canceled), (1, HashMap::new()));
        assert_eq!(asked.respond(PortalAnswer::Access), (2, HashMap::new()));
        assert_eq!(asked.respond(PortalAnswer::Refused), (2, HashMap::new()));
    }

    #[test]
    fn a_relative_path_or_unknown_filter_from_the_shell_is_refused() {
        let asked = opened(vec![]);
        let unknown_filter = PortalAnswer::FileChooser(FileChooserAnswer {
            paths: vec!["/home/me/a.png".into()],
            choices: Default::default(),
            current_filter: Some(3),
        });

        assert_eq!(asked.respond(chosen(&["a.png"])).0, 2);
        assert_eq!(asked.respond(unknown_filter).0, 2);
    }

    #[test]
    fn save_files_keeps_a_name_that_is_not_utf_8() {
        let asked = Asked::new(
            FileChooserMode::SaveFiles,
            "Save".into(),
            options(vec![(
                "files",
                Variant::from(vec![b"caf\xe9 1.txt\0".to_vec()]),
            )]),
            &types(),
            "/home/me",
        );

        let (_, results) = asked.respond(chosen(&["/tmp/out"]));

        assert_eq!(asked.dialog.files, ["caf\u{fffd} 1.txt"]);
        assert_eq!(uris(&results), ["file:///tmp/out/caf%E9%201.txt"]);
    }

    #[test]
    fn a_choice_with_no_initial_option_starts_at_its_first() {
        let choice = |id: &str, options: &[&str]| -> PortalChoice {
            (
                id.into(),
                "Label".into(),
                options
                    .iter()
                    .map(|option| (option.to_string(), "Label".to_string()))
                    .collect(),
                String::new(),
            )
        };

        let asked = opened(vec![(
            "choices",
            Variant::from(vec![
                choice("encoding", &["utf8", "latin1"]),
                choice("readonly", &[]),
            ]),
        )]);

        assert_eq!(
            asked
                .dialog
                .choices
                .iter()
                .map(|choice| choice.initial.as_str())
                .collect::<Vec<_>>(),
            ["utf8", "false"]
        );
    }
}
