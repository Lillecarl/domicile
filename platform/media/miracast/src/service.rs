//! `com.domicile_desktop.Miracast1` at `/com/domicile_desktop/Miracast`: the
//! TVs found, and casts to them. The shell reaches it through `domicile.dbus`; see
//! `miracastCast` in `@domicile-desktop/sdk/cast`.
//!
//! - `Sinks() -> a(ss)`: each TV's id and name. `SinksChanged` says to ask
//!   again.
//! - `Cast(id) -> s`: starts a cast, returning its id at once. `Started(cast)`
//!   follows once the TV plays, or `Ended(cast, reason)` if it never does.
//!   Only the desktop may ask, for its shell: a cast's share picker can't
//!   always say where the picture goes, so the TV is picked in the shell.
//! - `Casts() -> a(sss)`: each cast that has not ended, by its id and its TV's
//!   id and name, for a shell that reloaded.
//! - `Stop(cast)`: ends it; `Ended(cast, "")` follows.
//! - `Ended(cast, reason)`: a cast ended, `reason` empty unless it failed.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use zbus::fdo::DBusProxy;
use zbus::message::Header;
use zbus::names::BusName;
use zbus::Connection;

use crate::cast::{self, Buses, Tv};
use crate::mice::Display;
use crate::p2p::Peer;

pub const NAME: &str = "com.domicile_desktop.Miracast";
pub const PATH: &str = "/com/domicile_desktop/Miracast";
pub const INTERFACE: &str = "com.domicile_desktop.Miracast1";

/// The name the running desktop's portal backend owns, from the process its
/// shell's calls come from.
const DESKTOP: &str = "org.freedesktop.impl.portal.desktop.domicile";

/// What the finders saw, and the casts running.
#[derive(Default)]
pub struct State {
    peers: Vec<Peer>,
    displays: Vec<Display>,
    casts: HashMap<String, Running>,
}

/// A cast, from `Cast` to `Ended`.
struct Running {
    stop: Arc<AtomicBool>,
    /// Its TV's id and name, as `Sinks` gave them.
    sink: (String, String),
}

/// The served object.
pub struct Miracast {
    pub state: Arc<Mutex<State>>,
    pub buses: Arc<Buses>,
    /// What LAN TVs are told this computer is called.
    pub name: String,
}

const P2P_PREFIX: &str = "p2p:";
const LAN_PREFIX: &str = "lan:";

impl State {
    fn sinks(&self) -> Vec<(String, String)> {
        let peers = self
            .peers
            .iter()
            .map(|peer| (format!("{P2P_PREFIX}{}", peer.path), peer.name.clone()));
        let displays = self.displays.iter().map(|display| {
            (
                format!("{LAN_PREFIX}{}", display.name),
                display.name.clone(),
            )
        });
        peers.chain(displays).collect()
    }

    fn casts(&self) -> Vec<(String, String, String)> {
        self.casts
            .iter()
            .map(|(cast, running)| {
                let (id, name) = running.sink.clone();
                (cast.clone(), id, name)
            })
            .collect()
    }

    fn tv(&self, id: &str) -> Option<Tv> {
        if let Some(path) = id.strip_prefix(P2P_PREFIX) {
            return self
                .peers
                .iter()
                .any(|peer| peer.path == path)
                .then(|| Tv::P2p(path.to_string()));
        }
        let name = id.strip_prefix(LAN_PREFIX)?;
        self.displays
            .iter()
            .find(|display| display.name == name)
            .cloned()
            .map(Tv::Lan)
    }
}

/// Whether `asker` is the desktop, or why the bus did not say. The desktop's
/// connections are one process's.
async fn is_the_desktop(connection: &Connection, asker: BusName<'_>) -> zbus::fdo::Result<bool> {
    let bus = DBusProxy::new(connection).await?;
    let desktop = match bus
        .get_connection_unix_process_id(DESKTOP.try_into()?)
        .await
    {
        Err(zbus::fdo::Error::NameHasNoOwner(_)) => return Ok(false),
        desktop => desktop?,
    };
    Ok(bus.get_connection_unix_process_id(asker).await? == desktop)
}

/// Says the TVs changed.
fn sinks_changed(connection: &Connection) {
    let _ =
        zbus::block_on(connection.emit_signal(None::<()>, PATH, INTERFACE, "SinksChanged", &()));
}

/// Records what the Wi-Fi Direct finder saw.
pub fn peers_found(state: &Mutex<State>, connection: &Connection, peers: Vec<Peer>) {
    if let Ok(mut state) = state.lock() {
        state.peers = peers;
    }
    sinks_changed(connection);
}

/// Records what the LAN finder saw.
pub fn displays_found(state: &Mutex<State>, connection: &Connection, displays: Vec<Display>) {
    if let Ok(mut state) = state.lock() {
        state.displays = displays;
    }
    sinks_changed(connection);
}

#[zbus::interface(name = "com.domicile_desktop.Miracast1")]
impl Miracast {
    fn sinks(&self) -> Vec<(String, String)> {
        self.state
            .lock()
            .map(|state| state.sinks())
            .unwrap_or_default()
    }

    fn casts(&self) -> Vec<(String, String, String)> {
        self.state
            .lock()
            .map(|state| state.casts())
            .unwrap_or_default()
    }

    async fn cast(
        &self,
        #[zbus(header)] header: Header<'_>,
        #[zbus(connection)] connection: &zbus::Connection,
        id: String,
    ) -> zbus::fdo::Result<String> {
        let from_the_desktop = match header.sender() {
            Some(sender) => is_the_desktop(connection, sender.into()).await?,
            None => false,
        };
        if !from_the_desktop {
            return Err(zbus::fdo::Error::AccessDenied(
                "only the desktop's shell starts a cast".into(),
            ));
        }
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let cast = format!("cast-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let stop = Arc::new(AtomicBool::new(false));
        let gone = || zbus::fdo::Error::InvalidArgs("the TV is gone".into());
        let tv = {
            let mut state = self
                .state
                .lock()
                .map_err(|_| zbus::fdo::Error::Failed("the service broke".into()))?;
            let tv = state.tv(&id).ok_or_else(gone)?;
            let sink = state.sinks().into_iter().find(|(sink, _)| *sink == id);
            let sink = sink.ok_or_else(gone)?;
            let stop = stop.clone();
            state.casts.insert(cast.clone(), Running { stop, sink });
            tv
        };
        let connection = connection.clone();
        let (state, buses, name, id) = (
            self.state.clone(),
            self.buses.clone(),
            self.name.clone(),
            cast.clone(),
        );
        thread::spawn(move || {
            let started = || {
                let _ = zbus::block_on(connection.emit_signal(
                    None::<()>,
                    PATH,
                    INTERFACE,
                    "Started",
                    &(id.as_str(),),
                ));
            };
            let ended = cast::run(&buses, &tv, &name, &stop, started);
            let reason = ended
                .err()
                .map(|error| error.to_string())
                .unwrap_or_default();
            if let Ok(mut state) = state.lock() {
                state.casts.remove(&id);
            }
            let _ = zbus::block_on(connection.emit_signal(
                None::<()>,
                PATH,
                INTERFACE,
                "Ended",
                &(id.as_str(), reason.as_str()),
            ));
        });
        Ok(cast)
    }

    fn stop(&self, cast: String) {
        if let Some(stop) = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.casts.get(&cast).map(|cast| cast.stop.clone()))
        {
            stop.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_which_casts_run_and_to_which_tvs() {
        let mut state = State {
            peers: vec![Peer {
                path: "/p/1".into(),
                name: "Fire TV".into(),
            }],
            ..State::default()
        };
        state.casts.insert(
            "cast-0".into(),
            Running {
                stop: Arc::default(),
                sink: ("p2p:/p/1".into(), "Fire TV".into()),
            },
        );
        // A TV that is out of the list still plays its cast.
        state.peers.clear();

        assert_eq!(
            state.casts(),
            vec![(
                "cast-0".to_string(),
                "p2p:/p/1".to_string(),
                "Fire TV".to_string()
            )]
        );
    }

    #[test]
    fn names_tvs_by_how_they_are_reached() {
        let state = State {
            peers: vec![Peer {
                path: "/p/1".into(),
                name: "Fire TV".into(),
            }],
            ..State::default()
        };

        assert_eq!(
            state.sinks(),
            vec![("p2p:/p/1".to_string(), "Fire TV".to_string())]
        );
        assert!(matches!(state.tv("p2p:/p/1"), Some(Tv::P2p(path)) if path == "/p/1"));
        assert!(state.tv("p2p:/p/2").is_none());
        assert!(state.tv("lan:Fire TV").is_none());
    }
}
