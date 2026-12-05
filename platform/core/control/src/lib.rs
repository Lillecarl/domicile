//! The control socket a running desktop answers: its requests and responses
//! ([`wire`]), the records they carry, and the client that asks them
//! ([`socket`]).
//!
//! `domicile` asks the desktop on it from a terminal, and
//! `domicile-app-host` on behalf of the desktop's apps; `domicile-launch`
//! answers it. Each side depends on this crate rather than on the other.

pub mod browser_profiles;
pub mod extensions;
pub mod history;
pub mod media_devices;
pub mod site_data;
pub mod site_permissions;
pub mod site_privacy;
pub mod socket;
pub mod wire;
pub mod wire_schema;

pub use wire::{
    parse_response, to_line, AppReuse, ExportTo, Request, Response, SettingsFiles, Switch,
    ThemeChange, EXPORT_WITHIN,
};
