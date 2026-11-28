//! A site's stored permission, as the engine reports and sets it.
//!
//! The same shape crosses three hops: the engine's command socket
//! ([`crate::command`]), the control socket ([`crate::control`]) and the
//! app host ([`crate::app_host`]). The names match
//! the shell's `WEBVIEW_PERMISSIONS` and the engine's
//! `components/domicile/browser/site_permissions.h`.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Every permission's default and every site's own setting.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SiteSettings {
    /// What a site with no setting of its own gets.
    pub defaults: BTreeMap<Permission, Setting>,
    pub sites: Vec<SitePermission>,
}

/// One permission one site has a stored setting for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SitePermission {
    /// The site's origin, such as `https://meet.example`.
    pub origin: String,
    pub permission: Permission,
    pub setting: Setting,
}

/// A permission a site can be granted.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "kebab-case")]
pub enum Permission {
    Camera,
    Microphone,
    Location,
    Notifications,
    Clipboard,
    Midi,
    WindowManagement,
    LocalFonts,
    IdleDetection,
    AutomaticDownloads,
}

/// What a site gets when it asks. Setting a permission's default removes the
/// site's own setting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Setting {
    Ask,
    Allow,
    Block,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_permission_has_the_engines_name() {
        let names: Vec<String> = [
            Permission::Midi,
            Permission::WindowManagement,
            Permission::LocalFonts,
            Permission::IdleDetection,
            Permission::AutomaticDownloads,
        ]
        .iter()
        .map(|permission| serde_json::to_string(permission).expect("serialized"))
        .collect();

        assert_eq!(
            names,
            [
                r#""midi""#,
                r#""window-management""#,
                r#""local-fonts""#,
                r#""idle-detection""#,
                r#""automatic-downloads""#
            ]
        );
    }
}
