//! The freedesktop.org specifications the desk reads: desktop entries and the
//! names they give applications, `mimeapps.list` and the shared MIME info,
//! icon themes, autostart entries, the XDG base and user directories, the
//! terminal a desktop entry runs in, writing a file kept there whole, and reading
//! a small one another program wrote.

pub mod app_names;
pub mod autostart;
pub mod base_dirs;
pub mod data_dirs;
pub mod desk_terminal;
pub mod desktop_entry;
pub mod icon_theme;
pub mod mime_apps;
pub mod opening;
pub mod shared_mime_info;
pub mod small_file;
pub mod user_dirs;
pub mod whole_file;
