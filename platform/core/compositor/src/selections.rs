//! The clipboard and the primary selection: copies from Wayland clients, the
//! browser and portals, served back to all of them, and the clipboard history.
//! Transfers are `crate::clipboard`'s.

use std::collections::HashSet;
use std::io;
use std::os::fd::OwnedFd;
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use smithay::input::Seat;
use smithay::reexports::wayland_protocols::wp::primary_selection::zv1::server::{
    zwp_primary_selection_device_manager_v1::ZwpPrimarySelectionDeviceManagerV1,
    zwp_primary_selection_device_v1::{self, ZwpPrimarySelectionDeviceV1},
    zwp_primary_selection_source_v1::{self, ZwpPrimarySelectionSourceV1},
};
use smithay::reexports::wayland_server::backend::{ClientId, ObjectId};
use smithay::reexports::wayland_server::protocol::{
    wl_data_device::{self, WlDataDevice},
    wl_data_device_manager::WlDataDeviceManager,
    wl_data_source::WlDataSource,
};
use smithay::reexports::wayland_server::{
    delegate_dispatch, delegate_global_dispatch, Client, DataInit, Dispatch, DisplayHandle,
    Resource as _,
};
use smithay::wayland::{
    selection::data_device::{
        clear_data_device_selection, current_data_device_selection_userdata,
        request_data_device_client_selection, set_data_device_focus, set_data_device_selection,
        with_source_metadata, DataDeviceHandler, DataDeviceState, DataDeviceUserData,
        DataSourceUserData, SelectionRequestError,
    },
    selection::ext_data_control::{
        DataControlHandler as ExtDataControlHandler, DataControlState as ExtDataControlState,
    },
    selection::primary_selection::{
        clear_primary_selection, current_primary_selection_userdata,
        request_primary_client_selection, set_primary_focus, PrimaryDeviceManagerGlobalData,
        PrimaryDeviceUserData, PrimarySelectionHandler, PrimarySelectionState,
        PrimarySourceUserData, SelectionRequestError as PrimaryRequestError,
    },
    selection::wlr_data_control::{
        DataControlHandler as WlrDataControlHandler, DataControlState as WlrDataControlState,
    },
    selection::{SelectionHandler, SelectionSource, SelectionTarget},
};
use smithay::{delegate_data_control, delegate_ext_data_control};
use tracing::{debug, warn};
use zbus::OwnedObjectPath;

use domicile_host::clipboard::{image_mime, text_mime, Contents, History, LONGEST_PASTE};
use domicile_protocol::HostMessage;

use crate::client_requests::ClientRequest;
use crate::clients::ClientState;
use crate::clipboard;
use crate::engine::Clipboard;
use crate::portals::Selection;
use crate::transfers::Transfers;
use crate::DomicileCompositor;

/// The seat's two clipboards: the protocols that set and read them, what
/// each holds now, and the copy history.
pub struct Selections {
    /// Drag-and-drop and the clipboard.
    ///
    /// Required: without `wl_data_device_manager`, an HTML5 drag in a page
    /// starts a Wayland drag that never completes, and the engine's nested loop
    /// freezes the chrome.
    pub data_device: DataDeviceState,
    /// The primary selection (middle-click clipboard).
    ///
    /// Separate from `wl_data_device`. Passed between clients and never read
    /// here, since it changes on every text selection and its history would be
    /// noise.
    pub primary: PrimarySelectionState,
    /// `ext-data-control-v1`: clipboard managers, `wl-copy` and `wl-paste`
    /// read and set both selections with no window focused.
    ///
    /// Shares the seat's selections with `wl_data_device` and the primary
    /// selection, so its copies reach [`Selections::history`] through
    /// the same `SelectionHandler`.
    pub ext_data_control: ExtDataControlState,
    /// `zwlr_data_control_v1`, the same for clients that predate
    /// `ext-data-control-v1`.
    pub wlr_data_control: WlrDataControlState,
    /// Clipboard history, newest first.
    ///
    /// A Wayland clipboard disappears with the client that offered it. This
    /// history keeps copies after the client exits. The compositor holds it
    /// because `set_selection` arrives only here. Policy lives in
    /// `domicile_host::clipboard`.
    pub history: History,
    /// The mime types to read from a new selection, one slot per clipboard.
    ///
    /// Read one dispatch later because Smithay calls `new_selection` before
    /// storing the selection on the seat.
    /// [`DomicileCompositor::read_what_was_copied`] uses it at the end of the
    /// dispatch, before the flush. Empty means no text or image, which is not
    /// recorded.
    ///
    /// One slot per clipboard because a client can set both in one dispatch.
    pub copying: [Vec<String>; 2],
    /// What is on each clipboard now, whoever set it.
    ///
    /// Differs from the history: this is what a paste would produce now,
    /// including an old history entry the shell restored.
    ///
    /// Needed for the browser, which is not a Wayland client here and cannot be
    /// served by another client directly. It also serves Wayland clients
    /// pasting what the browser copied. See [`Clipboard`].
    pub holding: [Option<Arc<Contents>>; 2],
    /// How many times each clipboard was replaced. A copy is read on a thread,
    /// and one read after the count moved on is dropped.
    pub replaced: [u64; 2],
    /// The copies being read and written.
    pub transfers: Transfers,
    /// Who holds the seat's clipboard.
    pub copier: Copier,
    /// The client whose window set each clipboard last. `None` when a clipboard
    /// manager did, which needs no keyboard to clear it.
    pub holder: [Option<ClientId>; 2],
    /// Whether the `set_selection` being handled went onto this seat rather
    /// than an agent's. `None` when Smithay refused it.
    pub accepted: Option<bool>,
    /// Whether a client's copy on the primary selection [`is_secret`].
    pub primary_is_secret: bool,
    /// Each live primary selection source that offers a type.
    pub primary_offers: HashSet<ObjectId>,
    /// Set when a client disconnects, for
    /// [`DomicileCompositor::outlive_the_copier`].
    pub client_left: Arc<AtomicBool>,
}

/// Who holds the seat's clipboard, so a copy outlives the client it came from.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Copier {
    /// Nobody, or the compositor for the browser, the shell or a portal.
    #[default]
    NoClient,
    /// Nobody, since a client cleared it.
    Cleared,
    /// A client, whose copy is not read, or not yet.
    Unread,
    /// A client, whose copy [`Selections::holding`] has.
    Read,
    /// A client or a portal session, whose copy [`is_secret`]: no row, and
    /// gone with its client.
    Secret,
}

/// The type an app adds to a copy that is a password, to keep it from lasting.
const SECRET: &str = "x-kde-passwordManagerHint";

/// Whether an app that offers `mime_types` says its copy is a password.
fn is_secret(mime_types: &[String]) -> bool {
    mime_types.iter().any(|offered| offered == SECRET)
}

/// Both clipboards, in slot order.
const BOTH: [Clipboard; 2] = [Clipboard::Copy, Clipboard::Primary];

/// Who serves a selection the compositor set.
#[derive(Debug, Clone)]
pub enum Holder {
    /// A restored history entry, or anything copied in the browser (not our
    /// Wayland client), on this clipboard. Served from
    /// [`Selections::holding`].
    Desk(Clipboard),
    /// A RemoteDesktop session's offer, which its application writes. See
    /// `crate::portals`.
    Portal(OwnedObjectPath),
}

impl SelectionHandler for DomicileCompositor {
    type SelectionUserData = Holder;

    /// A client set a selection. Only records the mime type to read; see
    /// [`Selections::copying`].
    ///
    /// Both clipboards are read; the primary only so the browser can paste it.
    /// It gets no history.
    ///
    /// An agent's copy stays on its seat: it is not read, so it reaches
    /// neither the history, the browser nor portals.
    fn new_selection(
        &mut self,
        target: SelectionTarget,
        source: Option<SelectionSource>,
        seat: Seat<Self>,
    ) {
        self.selections.accepted = Some(seat == self.seat);
        if seat != self.seat {
            debug!(
                ?target,
                seat = seat.name(),
                "an agent copied, onto its own clipboard"
            );
            return;
        }
        // A cleared selection (`None`) replaces nothing: its client may have
        // gone right after handing its copy over.
        if source.is_some() {
            self.selections.replaced[at(clipboard_of(target))] += 1;
        }
        self.selections.holder[at(clipboard_of(target))] = None;
        if target == SelectionTarget::Clipboard {
            match &source {
                None => self.a_client_cleared_the_clipboard(),
                Some(offered) if is_secret(&offered.mime_types()) => {
                    self.selections.copier = Copier::Secret;
                }
                Some(_) => self.selections.copier = Copier::Unread,
            }
        }
        // Neither it nor one with no text or image (a file) is read.
        self.selections.copying[at(clipboard_of(target))] = source
            .as_ref()
            .map(|offered| read_as(&offered.mime_types()))
            .unwrap_or_default();
        if target == SelectionTarget::Primary {
            self.selections.primary_is_secret = source
                .as_ref()
                .is_some_and(|offered| is_secret(&offered.mime_types()));
            if self.selections.copying[at(Clipboard::Primary)].is_empty() {
                // Browser windows don't paste the selection before it.
                self.drop_the_primary_selection();
            }
        }
        if target == SelectionTarget::Clipboard {
            if source.is_some() && self.selections.copying[at(Clipboard::Copy)].is_empty() {
                // Browser windows don't paste the copy before it.
                self.selections.holding[at(Clipboard::Copy)] = None;
                self.tell_the_engine_a_clipboard(Clipboard::Copy);
                self.the_clipboard_moved_on();
            }
            let offered = source
                .as_ref()
                .map(SelectionSource::mime_types)
                .unwrap_or_default();
            self.hub.portals.selection_changed(offered, None);
        }
    }

    /// A client is pasting a compositor-owned selection. See
    /// [`DomicileCompositor::serve_a_selection`].
    fn send_selection(
        &mut self,
        _target: SelectionTarget,
        mime_type: String,
        fd: OwnedFd,
        _seat: Seat<Self>,
        held: &Holder,
    ) {
        self.serve_a_selection(held, mime_type, fd);
    }
}

impl PrimarySelectionHandler for DomicileCompositor {
    fn primary_selection_state(&self) -> &PrimarySelectionState {
        &self.selections.primary
    }
}

// `delegate_primary_selection!`, but for the device, as for
// `delegate_data_device!` below, and the source, whose types Smithay does not
// share.
delegate_global_dispatch!(DomicileCompositor: [ZwpPrimarySelectionDeviceManagerV1: PrimaryDeviceManagerGlobalData] => PrimarySelectionState);
delegate_dispatch!(DomicileCompositor: [ZwpPrimarySelectionDeviceManagerV1: ()] => PrimarySelectionState);

impl Dispatch<ZwpPrimarySelectionDeviceV1, PrimaryDeviceUserData> for DomicileCompositor {
    fn request(
        state: &mut Self,
        client: &Client,
        resource: &ZwpPrimarySelectionDeviceV1,
        request: zwp_primary_selection_device_v1::Request,
        data: &PrimaryDeviceUserData,
        display: &DisplayHandle,
        init: &mut DataInit<'_, Self>,
    ) {
        let clears = match &request {
            zwp_primary_selection_device_v1::Request::SetSelection { source, .. } => {
                let offers = &state.selections.primary_offers;
                Some(
                    !source
                        .as_ref()
                        .is_some_and(|source| offers.contains(&source.id())),
                )
            }
            _ => None,
        };
        state.selections.accepted = None;
        <PrimarySelectionState as Dispatch<_, _, Self>>::request(
            state, client, resource, request, data, display, init,
        );
        if let Some(clears) = clears {
            state.a_window_set_a_clipboard(Clipboard::Primary, client, clears);
        }
    }
}

impl Dispatch<ZwpPrimarySelectionSourceV1, PrimarySourceUserData> for DomicileCompositor {
    fn request(
        state: &mut Self,
        client: &Client,
        resource: &ZwpPrimarySelectionSourceV1,
        request: zwp_primary_selection_source_v1::Request,
        data: &PrimarySourceUserData,
        display: &DisplayHandle,
        init: &mut DataInit<'_, Self>,
    ) {
        if let zwp_primary_selection_source_v1::Request::Offer { .. } = request {
            state.selections.primary_offers.insert(resource.id());
        }
        <PrimarySelectionState as Dispatch<_, _, Self>>::request(
            state, client, resource, request, data, display, init,
        );
    }

    fn destroyed(
        state: &mut Self,
        client: ClientId,
        resource: &ZwpPrimarySelectionSourceV1,
        data: &PrimarySourceUserData,
    ) {
        state.selections.primary_offers.remove(&resource.id());
        <PrimarySelectionState as Dispatch<_, _, Self>>::destroyed(state, client, resource, data);
    }
}

impl ExtDataControlHandler for DomicileCompositor {
    fn data_control_state(&self) -> &ExtDataControlState {
        &self.selections.ext_data_control
    }
}

delegate_ext_data_control!(DomicileCompositor);

impl WlrDataControlHandler for DomicileCompositor {
    fn data_control_state(&self) -> &WlrDataControlState {
        &self.selections.wlr_data_control
    }
}

delegate_data_control!(DomicileCompositor);

impl DataDeviceHandler for DomicileCompositor {
    fn data_device_state(&self) -> &DataDeviceState {
        &self.selections.data_device
    }
}

// `delegate_data_device!`, but for the device, whose refused requests Smithay
// does not report.
delegate_global_dispatch!(DomicileCompositor: [WlDataDeviceManager: ()] => DataDeviceState);
delegate_dispatch!(DomicileCompositor: [WlDataDeviceManager: ()] => DataDeviceState);
delegate_dispatch!(DomicileCompositor: [WlDataSource: DataSourceUserData] => DataDeviceState);

impl Dispatch<WlDataDevice, DataDeviceUserData> for DomicileCompositor {
    fn request(
        state: &mut Self,
        client: &Client,
        resource: &WlDataDevice,
        request: wl_data_device::Request,
        data: &DataDeviceUserData,
        display: &DisplayHandle,
        init: &mut DataInit<'_, Self>,
    ) {
        let clears = match &request {
            wl_data_device::Request::SetSelection { source, .. } => {
                Some(!source.as_ref().is_some_and(offers_a_type))
            }
            _ => None,
        };
        state.selections.accepted = None;
        <DataDeviceState as Dispatch<_, _, Self>>::request(
            state, client, resource, request, data, display, init,
        );
        if let Some(clears) = clears {
            state.a_window_set_a_clipboard(Clipboard::Copy, client, clears);
        }
    }
}

fn offers_a_type(source: &WlDataSource) -> bool {
    with_source_metadata(source, |copy| !copy.mime_types.is_empty())
        .expect("Smithay made every wl_data_source")
}

/// Map a Smithay selection target to the engine's clipboard type. A function so
/// it can be tested; swapped, Ctrl-C would land on the primary selection.
fn clipboard_of(target: SelectionTarget) -> Clipboard {
    match target {
        SelectionTarget::Clipboard => Clipboard::Copy,
        SelectionTarget::Primary => Clipboard::Primary,
    }
}

/// The mime types to read a copy offered as `offered` in: its text and its
/// image, if it has them.
fn read_as(offered: &[String]) -> Vec<String> {
    text_mime(offered)
        .into_iter()
        .chain(image_mime(offered))
        .collect()
}

/// Read each type of one copy from the pipe its client writes.
///
/// A type that can't be read is logged and left out, so a slow image does not
/// lose the text beside it. With none read the copy is empty, and the browser
/// pastes nothing rather than the copy before it.
fn read_offers(asked: Vec<(String, OwnedFd)>) -> Contents {
    let mut offers = Vec::new();
    for (mime, ours) in asked {
        let text = text_mime(std::slice::from_ref(&mime)).is_some();
        match clipboard::read_copy(ours, LONGEST_PASTE, clipboard::PATIENCE) {
            // The client offered UTF-8 text and sent something else.
            // Logged, not repaired: a repaired copy would differ from
            // what was copied.
            Ok(copied) if text && std::str::from_utf8(&copied).is_err() => {
                warn!("a client offered text that is not UTF-8, so it is not read");
            }
            Ok(copied) => offers.push((mime, copied)),
            Err(err) => {
                warn!(%err, %mime, "a client offered the clipboard and did not hand it over");
            }
        }
    }
    let mimes: Vec<String> = offers.iter().map(|(mime, _)| mime.clone()).collect();
    if image_mime(&mimes).is_some() {
        alone(|| Contents::from_offers(offers))
    } else {
        Contents::from_offers(offers)
    }
}

/// What `work` answers, run while no other copy's runs: shrinking the largest
/// image takes about a gigabyte, and applications may copy many at once. Only
/// for a transfer's thread, since the compositor's must not wait.
fn alone<T>(work: impl FnOnce() -> T) -> T {
    static WORKING: Mutex<()> = Mutex::new(());
    // It guards no data, so work that panicked left nothing half done.
    let _alone = WORKING.lock().unwrap_or_else(PoisonError::into_inner);
    work()
}

/// The slot index for `clipboard` in per-clipboard arrays.
pub fn at(clipboard: Clipboard) -> usize {
    match clipboard {
        Clipboard::Copy => 0,
        Clipboard::Primary => 1,
    }
}

impl DomicileCompositor {
    /// Do what the Clipboard portal asked of the seat's clipboard.
    pub fn select_for_a_portal(&mut self, selection: Selection) {
        match selection {
            Selection::Offer {
                session,
                mime_types,
            } => {
                set_data_device_selection(
                    &self.display_handle,
                    &self.seat,
                    mime_types.clone(),
                    Holder::Portal(session.clone()),
                );
                self.selections.copier = if is_secret(&mime_types) {
                    Copier::Secret
                } else {
                    Copier::NoClient
                };
                // Read like a client's copy, for the history and the browser.
                self.selections.holding[at(Clipboard::Copy)] = None;
                self.selections.replaced[at(Clipboard::Copy)] += 1;
                self.selections.copying[at(Clipboard::Copy)] = read_as(&mime_types);
                self.hub
                    .portals
                    .selection_changed(mime_types, Some(session));
            }
            Selection::Ended { session } => self.outlive_the_portal_session(&session),
            // A copied screenshot is a copy like any other, so it is a row.
            Selection::Hold { contents } => {
                if self.selections.history.record(contents.clone()) {
                    self.tell_the_chromes_the_clipboard();
                }
                self.hold_on_the_clipboard(contents);
            }
            Selection::Read { mime_type, into } => {
                let held =
                    current_data_device_selection_userdata(&self.seat).map(|held| held.clone());
                match held {
                    Some(held) => self.serve_a_selection(&held, mime_type, into),
                    None => {
                        if let Err(err) =
                            request_data_device_client_selection(&self.seat, mime_type, into)
                        {
                            debug!(%err, "a portal session read a clipboard nobody holds");
                        }
                    }
                }
            }
        }
    }

    /// Serve what `session` copied, now that its application can't. A copy
    /// that was not read goes with the session, and so does a password.
    fn outlive_the_portal_session(&mut self, session: &OwnedObjectPath) {
        let offered = current_data_device_selection_userdata(&self.seat)
            .is_some_and(|held| matches!(&*held, Holder::Portal(holder) if holder == session));
        if offered {
            match self.selections.holding[at(Clipboard::Copy)].clone() {
                Some(contents) if self.selections.copier != Copier::Secret => {
                    self.hold_on_the_clipboard(contents);
                }
                _ => {
                    debug!("a portal session has gone, and its copy with it");
                    self.empty_the_clipboard();
                }
            }
        }
    }

    /// Write a selection the compositor set into `fd`.
    ///
    /// The deadline in `crate::clipboard` bounds the transfer. A portal
    /// session's offer is written by its application.
    ///
    /// If nothing is held, the fd is dropped and the client reads EOF.
    fn serve_a_selection(&self, held: &Holder, mime_type: String, fd: OwnedFd) {
        match held {
            Holder::Desk(clipboard) => match self.selections.holding[at(*clipboard)]
                .as_ref()
                .filter(|held| held.bytes(&mime_type).is_some())
            {
                Some(held) => {
                    let held = Arc::clone(held);
                    let started = self.selections.transfers.start(move || {
                        let copy = held.bytes(&mime_type).expect("checked before the transfer");
                        if let Err(err) = clipboard::write_copy(fd, copy, clipboard::PATIENCE) {
                            warn!(%err, "a client asked for the clipboard and did not take it");
                        }
                    });
                    if let Err(err) = started {
                        warn!(%err, "a client is pasting, and gets nothing");
                    }
                }
                None => warn!(
                    ?clipboard,
                    %mime_type,
                    "a client is pasting something this desktop does not hold, so it gets nothing"
                ),
            },
            Holder::Portal(session) => self.hub.portals.transfer(session.clone(), mime_type, fd),
        }
    }

    /// Record a copy from a Wayland client or the browser.
    ///
    /// Callers handle the difference: a browser copy must be put on the seat, a
    /// client's is already there.
    ///
    /// Only the regular clipboard has history. The primary selection changes on
    /// every text selection.
    pub fn took_a_copy(&mut self, clipboard: Clipboard, contents: Contents) {
        if clipboard == Clipboard::Copy && self.selections.history.record(contents.clone()) {
            self.tell_the_chromes_the_clipboard();
        }
        self.hold(clipboard, Some(Arc::new(contents)));
    }

    /// Replace what `clipboard` holds.
    fn hold(&mut self, clipboard: Clipboard, contents: Option<Arc<Contents>>) {
        if clipboard == Clipboard::Copy {
            self.selections.copier = Copier::NoClient;
        }
        self.selections.replaced[at(clipboard)] += 1;
        self.selections.holding[at(clipboard)] = contents;
    }

    /// Take a client's copy, read since `clipboard` was replaced `replaced`
    /// times, and tell the browser. Dropped if a newer one replaced it
    /// meanwhile.
    pub fn read_a_copy(&mut self, clipboard: Clipboard, contents: Contents, replaced: u64) {
        if self.selections.replaced[at(clipboard)] == replaced {
            let copier = self.selections.copier;
            if (clipboard, copier) == (Clipboard::Copy, Copier::Cleared) {
                self.record_a_cleared_copy(contents);
            } else if (clipboard, copier) == (Clipboard::Copy, Copier::Secret) {
                self.hold_a_secret(contents);
            } else {
                self.took_a_copy(clipboard, contents);
                self.tell_the_engine_a_clipboard(clipboard);
                match (clipboard, copier) {
                    (Clipboard::Copy, Copier::Unread) => {
                        self.selections.copier = Copier::Read;
                        // The client may have gone while its copy was read.
                        self.selections.client_left.store(true, Ordering::Relaxed);
                    }
                    // A portal session's.
                    (Clipboard::Copy, copier) => self.selections.copier = copier,
                    (Clipboard::Primary, _) => {}
                }
            }
        } else {
            debug!(
                ?clipboard,
                "a copy was read after a newer one replaced it -> dropped"
            );
        }
    }

    /// Send every chrome the clipboard history.
    ///
    /// The whole list each time, since copies reorder it and a page applying
    /// deltas could drift. Also used to catch up a new chrome; an empty history
    /// is a valid answer.
    pub fn tell_the_chromes_the_clipboard(&self) {
        self.hub.broadcast(HostMessage::Clipboard {
            entries: self.selections.history.entries(),
        });
    }

    /// Put `contents` on the clipboard, served by the compositor: a restored
    /// history row or a copied screenshot. Wayland clients, portal sessions
    /// and the browser all paste it. The history is the caller's.
    pub fn hold_on_the_clipboard(&mut self, contents: impl Into<Arc<Contents>>) {
        let contents = contents.into();
        let mimes = contents.mimes();
        self.hold(Clipboard::Copy, Some(contents));
        set_data_device_selection(
            &self.display_handle,
            &self.seat,
            mimes.clone(),
            Holder::Desk(Clipboard::Copy),
        );
        self.hub.portals.selection_changed(mimes, None);
        self.tell_the_engine_a_clipboard(Clipboard::Copy);
    }

    /// Empty the clipboard, after the shell removed the copy on it, so nothing
    /// pastes it again: not Wayland clients, portal sessions or the browser.
    pub fn empty_the_clipboard(&mut self) {
        self.hold(Clipboard::Copy, None);
        clear_data_device_selection(&self.display_handle, &self.seat);
        self.hub.portals.selection_changed(Vec::new(), None);
        self.tell_the_engine_a_clipboard(Clipboard::Copy);
    }

    /// Note who holds `clipboard` after `client` asked to set it from its
    /// window, and empty it when the client that holds it was refused a clear.
    ///
    /// Smithay refuses a client without the keyboard. `clears` is whether it
    /// set no copy, as Qt and GTK 3 do to clear theirs, or one of no type, as
    /// GTK 4 does. A refused copy that offers something leaves the one before
    /// it. A copy destroyed with no request is not a clear: kitty destroys its
    /// own as it exits, and that copy outlives it.
    fn a_window_set_a_clipboard(&mut self, clipboard: Clipboard, client: &Client, clears: bool) {
        // The compositor serves a copy that outlived its client's.
        let compositors = match clipboard {
            Clipboard::Copy => current_data_device_selection_userdata(&self.seat).is_some(),
            Clipboard::Primary => current_primary_selection_userdata(&self.seat).is_some(),
        };
        let holds = !compositors && self.selections.holder[at(clipboard)] == Some(client.id());
        match self.selections.accepted {
            Some(true) => self.selections.holder[at(clipboard)] = Some(client.id()),
            // An agent's clipboard.
            Some(false) => {}
            None if holds && clears => {
                debug!(
                    ?clipboard,
                    "an app without the keyboard gave its copy up -> emptying the clipboard"
                );
                self.selections.holder[at(clipboard)] = None;
                match clipboard {
                    Clipboard::Copy => {
                        self.a_client_cleared_the_clipboard();
                        clear_data_device_selection(&self.display_handle, &self.seat);
                        self.hub.portals.selection_changed(Vec::new(), None);
                    }
                    Clipboard::Primary => {
                        self.drop_the_primary_selection();
                        clear_primary_selection(&self.display_handle, &self.seat);
                    }
                }
            }
            None => {}
        }
    }

    /// Stop holding the primary selection, which its client cleared or left
    /// with a password on, so browser windows don't paste it either.
    fn drop_the_primary_selection(&mut self) {
        self.selections.primary_is_secret = false;
        self.hold(Clipboard::Primary, None);
        self.tell_the_engine_a_clipboard(Clipboard::Primary);
    }

    /// Stop holding the copy a client cleared from the clipboard, as a password
    /// manager does after a while, so the browser doesn't paste it either. Its
    /// row stays, to be picked again.
    fn a_client_cleared_the_clipboard(&mut self) {
        if self.selections.copier == Copier::Secret {
            // Drops it when it is still being read, or it would become a row.
            self.selections.replaced[at(Clipboard::Copy)] += 1;
        }
        self.selections.copier = Copier::Cleared;
        self.selections.holding[at(Clipboard::Copy)] = None;
        self.the_clipboard_moved_on();
        self.tell_the_engine_a_clipboard(Clipboard::Copy);
    }

    /// Hold a client's copy that [`is_secret`], for the browser to paste. The
    /// history, which the shell shows, doesn't get it.
    fn hold_a_secret(&mut self, contents: Contents) {
        self.the_clipboard_moved_on();
        self.hold(Clipboard::Copy, Some(contents.into()));
        self.selections.copier = Copier::Secret;
        self.tell_the_engine_a_clipboard(Clipboard::Copy);
    }

    /// Record a copy its client cleared while it was read: a row, but not what
    /// the clipboard holds.
    fn record_a_cleared_copy(&mut self, contents: Contents) {
        let recorded = self.selections.history.record(contents);
        self.selections.history.moves_on();
        if recorded {
            self.tell_the_chromes_the_clipboard();
        }
    }

    /// Tell a newly connected browser what is on both clipboards, so earlier
    /// copies can be pasted into it.
    pub fn tell_the_engine_the_copies(&self) {
        for clipboard in BOTH {
            self.tell_the_engine_a_clipboard(clipboard);
        }
    }

    /// Tell the browser what is on one clipboard.
    ///
    /// Without an engine, nothing to do: a new one gets both clipboards via
    /// [`DomicileCompositor::tell_the_engine_the_copies`]. An empty clipboard
    /// is sent as empty contents, so the browser does not keep offering an old
    /// value.
    pub fn tell_the_engine_a_clipboard(&self, clipboard: Clipboard) {
        if self.selections.holding[at(clipboard)].is_some() {
            debug!("browser windows paste the copy on {clipboard:?}");
        } else {
            debug!("browser windows paste nothing from {clipboard:?}");
        }
        if let Some(session) = self.engine.as_ref() {
            session.set_clipboard(
                clipboard,
                self.selections.holding[at(clipboard)]
                    .as_deref()
                    .unwrap_or(&Contents::default()),
            );
        }
    }

    /// Tell the history a copy it does not keep is on the clipboard.
    fn the_clipboard_moved_on(&mut self) {
        if self.selections.history.moves_on() {
            self.tell_the_chromes_the_clipboard();
        }
    }

    /// Serve the clipboard's copy once the client it came from has gone, so it
    /// still pastes, unless it [`is_secret`]: that one is dropped, so browser
    /// windows don't paste it either. A client that cleared the clipboard first
    /// leaves it empty.
    ///
    /// Of the primary selection, only a password goes with its client.
    pub fn outlive_the_copier(&mut self) {
        let left = self.selections.client_left.swap(false, Ordering::Relaxed);
        if left && self.selections.primary_is_secret {
            match self.nobody_holds(Clipboard::Primary) {
                Ok(true) => self.drop_the_primary_selection(),
                Ok(false) => {}
                Err(err) => tracing::error!(
                    %err,
                    "could not tell whether the primary selection's client has gone, so a \
                     password may stay"
                ),
            }
        }
        let copier = self.selections.copier;
        if left && matches!(copier, Copier::Read | Copier::Secret) {
            match (self.nobody_holds(Clipboard::Copy), copier) {
                (Ok(true), Copier::Secret) => {
                    debug!("the client a password came from has gone -> dropping it");
                    self.a_client_cleared_the_clipboard();
                    self.hub.portals.selection_changed(Vec::new(), None);
                }
                (Ok(true), _) => {
                    let contents = self.selections.holding[at(Clipboard::Copy)]
                        .clone()
                        .expect("a copy read from a client is held");
                    debug!("the client the clipboard came from has gone -> serving its copy");
                    self.hold_on_the_clipboard(contents);
                }
                (Ok(false), _) => {}
                (Err(err), _) => tracing::error!(
                    %err,
                    "could not tell whether the clipboard's client has gone, so its copy may \
                     not paste, or a password may stay"
                ),
            }
        }
    }

    /// Whether nobody has a live selection on `clipboard`.
    ///
    /// Smithay drops a dead client's selection when that clipboard's focus
    /// moves, so this moves it to a client of its own and back.
    fn nobody_holds(&self, clipboard: Clipboard) -> io::Result<bool> {
        let (_ours, theirs) = UnixStream::pair()?;
        let stand_in = self
            .display_handle
            .clone()
            .insert_client(theirs, Arc::new(ClientState::chrome()))?;
        let focused = self
            .seat
            .get_keyboard()
            .and_then(|keyboard| keyboard.current_focus())
            .and_then(|surface| surface.client());
        let (_, unread) = clipboard::pipe()?;
        // Asks for a type nobody offers, so a client that holds it hears
        // nothing.
        Ok(match clipboard {
            Clipboard::Copy => {
                set_data_device_focus(&self.display_handle, &self.seat, Some(stand_in));
                set_data_device_focus(&self.display_handle, &self.seat, focused);
                matches!(
                    request_data_device_client_selection(&self.seat, String::new(), unread),
                    Err(SelectionRequestError::NoSelection)
                )
            }
            Clipboard::Primary => {
                set_primary_focus(&self.display_handle, &self.seat, Some(stand_in));
                set_primary_focus(&self.display_handle, &self.seat, focused);
                matches!(
                    request_primary_client_selection(&self.seat, String::new(), unread),
                    Err(PrimaryRequestError::NoSelection)
                )
            }
        })
    }

    /// Read what a client or a portal session copied, now that the seat holds
    /// the selection.
    ///
    /// Runs at the end of the dispatch: after, because Smithay calls
    /// `new_selection` before storing the selection; before the flush, because
    /// the client cannot write until it receives `wl_data_source.send`.
    ///
    /// Reading happens on a thread, since a client may write slowly. The result
    /// arrives as [`ClientRequest::ClipboardCopied`].
    pub fn read_what_was_copied(&mut self) {
        for clipboard in BOTH {
            let mimes = std::mem::take(&mut self.selections.copying[at(clipboard)]);
            if !mimes.is_empty() {
                self.read_one_clipboard(clipboard, mimes);
            }
        }
    }

    /// Ask the client holding one clipboard for its contents, as each of
    /// `mimes`.
    ///
    /// Every type is asked for before any is read: the client writes once it
    /// receives `wl_data_source.send`, which goes out at the flush.
    fn read_one_clipboard(&mut self, clipboard: Clipboard, mimes: Vec<String>) {
        let mut asked = Vec::new();
        for mime in mimes {
            match self.ask_for_a_copy(clipboard, &mime) {
                Some(ours) => asked.push((mime, ours)),
                // Logged; the copy is not read, since part of it would be
                // missing.
                None => return,
            }
        }
        let hub = self.hub.clone();
        let replaced = self.selections.replaced[at(clipboard)];
        let started = self.selections.transfers.start(move || {
            hub.send_request(ClientRequest::ClipboardCopied {
                clipboard,
                contents: read_offers(asked),
                replaced,
            });
        });
        if let Err(err) = started {
            warn!(%err, "a client copied, and its copy is not kept");
            // Empty, so the browser doesn't paste the copy before it.
            self.read_a_copy(clipboard, Contents::default(), replaced);
        }
    }

    /// Ask whoever holds one clipboard to write it as `mime`, returning the end
    /// to read, or `None` if nothing can be read.
    fn ask_for_a_copy(&mut self, clipboard: Clipboard, mime: &str) -> Option<OwnedFd> {
        let (ours, theirs) = match clipboard::pipe() {
            Ok(ends) => ends,
            Err(err) => {
                tracing::error!(%err, "no pipe to read a copy over, so nothing is told what was copied");
                return None;
            }
        };
        // `ServerSideSelection` is expected when the compositor owns the
        // selection; this process already has the contents.
        //
        // The two Smithay modules have separate error types with the same
        // cases, so both are converted to strings.
        let asked = match clipboard {
            Clipboard::Copy => {
                let held =
                    current_data_device_selection_userdata(&self.seat).map(|held| held.clone());
                match held {
                    // Its application writes it, over the portal.
                    Some(held @ Holder::Portal(_)) => {
                        self.serve_a_selection(&held, mime.to_string(), theirs);
                        Ok(())
                    }
                    Some(Holder::Desk(_)) | None => {
                        request_data_device_client_selection(&self.seat, mime.to_string(), theirs)
                            .map_err(|err| err.to_string())
                    }
                }
            }
            Clipboard::Primary => {
                request_primary_client_selection(&self.seat, mime.to_string(), theirs)
                    .map_err(|err| err.to_string())
            }
        };
        match asked {
            Ok(()) => Some(ours),
            Err(err) => {
                debug!(%err, %mime, "nothing to read this copy from");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs::File;
    use std::io::Write;
    use std::os::fd::OwnedFd;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::mpsc::channel;
    use std::thread;
    use std::time::Duration;

    use domicile_host::clipboard::{Contents, LONGEST_COPY, LONGEST_PASTE};

    use super::{alone, at, clipboard_of, read_offers, Clipboard, SelectionTarget, BOTH};

    /// A client writing `bytes` as `mime`, and the end to read.
    fn offer(mime: &str, bytes: Vec<u8>) -> (String, OwnedFd) {
        let (ours, theirs) = crate::clipboard::pipe().expect("a pipe");
        // The reader may hang up on a copy that is too long.
        thread::spawn(move || drop(File::from(theirs).write_all(&bytes)));
        (mime.into(), ours)
    }

    #[test]
    fn work_alone_never_overlaps() {
        let working = AtomicUsize::new(0);

        thread::scope(|scope| {
            for _ in 0..2 {
                scope.spawn(|| {
                    alone(|| {
                        assert_eq!(working.fetch_add(1, Ordering::SeqCst), 0);
                        // Long enough for the other to start, were it let in.
                        thread::sleep(Duration::from_millis(50));
                        working.fetch_sub(1, Ordering::SeqCst);
                    })
                });
            }
        });
    }

    #[test]
    fn text_is_read_while_an_image_is_shrunk() {
        let (told, heard) = channel();

        alone(|| {
            thread::spawn(move || told.send(read_offers(vec![offer("text/plain", b"a".to_vec())])));
            assert_eq!(
                heard.recv_timeout(Duration::from_secs(10)),
                Ok(Contents::text("a"))
            );
        });
    }

    /// The history skips long text; the browser still pastes it.
    #[test]
    fn text_too_long_for_the_history_is_still_read() {
        let long = "a".repeat(LONGEST_COPY + 1);

        assert_eq!(
            read_offers(vec![offer("text/plain", long.clone().into_bytes())]),
            Contents::text(long)
        );
    }

    #[test]
    fn an_image_that_is_not_read_leaves_its_text() {
        assert_eq!(
            read_offers(vec![
                offer("text/plain", b"cells".to_vec()),
                offer("image/png", vec![0; LONGEST_PASTE + 1]),
            ]),
            Contents::text("cells")
        );
    }

    #[test]
    fn a_copy_that_is_not_read_is_empty() {
        assert!(read_offers(vec![offer("text/plain", vec![0xff])]).is_empty());
    }

    /// Smithay's selection targets map to the matching engine clipboards. A
    /// swap would be silent: Ctrl-C would land on the primary selection.
    #[test]
    fn each_clipboard_is_the_same_clipboard_in_both_vocabularies() {
        assert_eq!(clipboard_of(SelectionTarget::Clipboard), Clipboard::Copy);
        assert_eq!(clipboard_of(SelectionTarget::Primary), Clipboard::Primary);
    }

    /// Each clipboard has its own slot; a shared slot would read the wrong
    /// clipboard.
    #[test]
    fn the_two_clipboards_have_a_slot_each() {
        assert_ne!(at(Clipboard::Copy), at(Clipboard::Primary));
        assert!(at(Clipboard::Copy) < BOTH.len());
        assert!(at(Clipboard::Primary) < BOTH.len());
        assert_eq!(BOTH[at(Clipboard::Copy)], Clipboard::Copy);
        assert_eq!(BOTH[at(Clipboard::Primary)], Clipboard::Primary);
    }
}
