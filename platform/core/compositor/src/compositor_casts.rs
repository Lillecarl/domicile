//! The compositor's side of screen casting: what can be cast, and the frames,
//! pointer and screens the casts follow. Streams are `crate::casting`'s.

use std::time::Instant;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use smithay::backend::renderer::gles::GlesRenderer;
use smithay::reexports::{
    calloop::{
        generic::Generic,
        timer::{TimeoutAction, Timer},
        Interest, Mode, PostAction, RegistrationToken,
    },
    wayland_server::{
        protocol::{wl_buffer, wl_surface::WlSurface},
        Resource as _,
    },
};
use smithay::wayland::{
    compositor::with_states,
    shell::xdg::{ToplevelSurface, XdgToplevelSurfaceData},
};
use tracing::{debug, info, warn};

use crate::buffer_transform::Sampled;
use crate::client_damage::Region;
use crate::engine_session::EngineSession;
use crate::graphics::{Gpu, Graphics};
use crate::surface_commit::{committed_buffer, Mapping};
use crate::window_geometry::Configured;
use crate::{casting, engine};
use crate::{CalloopData, DomicileCompositor};

/// The casts the environment asked for at startup, and when the next paced
/// cast frame is sent.
pub struct CompositorCasts {
    /// When the next paced cast frame is sent, if one waits.
    pub deadline: Option<(Instant, RegistrationToken)>,
    /// `DOMICILE_CAST_WINDOW`: the title of a window to cast as soon as it has
    /// it, and the handle to start the cast with. Taken when it starts.
    pub on_title: Option<(String, domicile_casting::Casting)>,
    /// `DOMICILE_CAST_MONITOR`: a monitor's `wl_output` name or a region to
    /// cast (see [`domicile_casting::Source::desk`]), and the handle to start the cast
    /// with. Taken when it starts.
    pub on_monitor: Option<(String, domicile_casting::Casting)>,
    /// `DOMICILE_CAST_TEST_PATTERN`: monitor and region casts draw one color
    /// when no engine captures the displays.
    pub test_pattern: Option<casting::TestPattern>,
}

impl DomicileCompositor {
    /// A cast request, from any thread.
    pub fn cast_requested(&mut self, request: domicile_casting::Request) {
        let open = self.cast_candidates();
        self.need_the_gpu();
        let renderer = renderer(&mut self.graphics);
        let capturer = capturer(&mut self.engine, &mut self.compositor_casts.test_pattern);
        self.casting.request(request, || open, renderer, capturer);
        self.follow_the_casts();
    }

    /// The windows that can be cast, in the order they opened, then the
    /// monitors.
    fn cast_candidates(&self) -> Vec<domicile_casting::Candidate> {
        let host = self.hub.host.lock().unwrap();
        let windows = self.toplevels.iter().map(|(id, toplevel)| {
            let app_id = with_states(toplevel.wl_surface(), |states| {
                states
                    .data_map
                    .get::<XdgToplevelSurfaceData>()
                    .and_then(|data| data.lock().unwrap().app_id.clone())
            });
            domicile_casting::Candidate {
                source: domicile_casting::Source::Window(id.clone()),
                title: host
                    .windows
                    .app(id)
                    .and_then(|app| app.title.clone())
                    .unwrap_or_default(),
                app_id: app_id.unwrap_or_default(),
                process: toplevel
                    .wl_surface()
                    .client()
                    .and_then(|client| client.get_credentials(&self.display_handle).ok())
                    .and_then(|credentials| u32::try_from(credentials.pid).ok()),
                part: None,
                bounds: self
                    .held_frames
                    .shown_box(&self.app_bounds, id)
                    .map(|bounds| domicile_casting::Region {
                        position: (bounds.min.x.round() as i32, bounds.min.y.round() as i32),
                        size: (
                            (bounds.max.x - bounds.min.x).round() as i32,
                            (bounds.max.y - bounds.min.y).round() as i32,
                        ),
                    }),
            }
        });
        windows.chain(self.screens.cast_monitors()).collect()
    }

    /// News from the PipeWire thread.
    pub fn cast_news(&mut self, news: casting::ToWayland) {
        let ended = matches!(news, casting::ToWayland::Ended { .. });
        let renderer = renderer(&mut self.graphics);
        let capturer = capturer(&mut self.engine, &mut self.compositor_casts.test_pattern);
        let due = self.casting.news(news, renderer, capturer, Instant::now());
        self.arm_the_cast_deadline(due);
        if ended {
            self.follow_the_casts();
        }
    }

    /// Let a hidden window draw, on the beat, while a cast shows it, and hold
    /// it again once none does. See [`crate::held_frames`].
    fn follow_the_casts(&mut self) {
        let recast = self.held_frames.cast(self.casting.windows());
        self.send_frames(recast.drawn);
        for (app_id, held) in recast.released {
            debug!(%app_id, held = held.len(), "hidden but cast: frames released");
            self.suspend(&app_id, &self.hidden_toplevel(&app_id), false);
            self.send_frames(held);
        }
        for app_id in recast.held {
            debug!(%app_id, "hidden and no longer cast: frames held");
            self.suspend(&app_id, &self.hidden_toplevel(&app_id), true);
        }
        if self.held_frames.start_trickling() {
            self.start_trickling();
        }
        self.beat_if_cast_held();
    }

    /// The toplevel of `app_id`, which the page hides.
    pub fn hidden_toplevel(&self, app_id: &str) -> ToplevelSurface {
        self.toplevel_for(app_id)
            // Closing a window forgets it; see `forget`.
            .expect("a hidden window is open")
    }

    /// The pointer moved over `at`'s window box, or left every window.
    pub fn cast_pointer(&mut self, at: Option<(String, (f64, f64))>) {
        let renderer = renderer(&mut self.graphics);
        let due = self.casting.pointer_in_window(at, renderer, Instant::now());
        self.arm_the_cast_deadline(due);
        self.pointers_moved();
    }

    /// The engine says the pointer is at `at` on the desktop, or off it, and
    /// over the pages of `windows`.
    pub fn cast_desk_pointer(
        &mut self,
        at: Option<(f64, f64)>,
        windows: Vec<domicile_protocol::PointerOverWindow>,
    ) {
        let renderer = renderer(&mut self.graphics);
        let due = self
            .casting
            .pointer_on_desk(at, windows, renderer, Instant::now());
        self.arm_the_cast_deadline(due);
        self.pointers_moved();
    }

    /// The pointer the engine draws, or `None` while it is hidden, for casts
    /// to draw. An image that does not decode leaves the last one.
    pub fn cast_desk_cursor(&mut self, image: Option<domicile_protocol::CursorImage>) {
        let sprite = match image {
            None => casting::Sprite::hidden(),
            Some(image) => {
                let sprite = STANDARD.decode(&image.bgra).ok().and_then(|bgra| {
                    casting::Sprite::from_bgra(image.size, image.hotspot, image.scale, bgra)
                });
                let Some(sprite) = sprite else {
                    warn!(size = ?image.size, "the engine's pointer did not decode");
                    return;
                };
                sprite
            }
        };
        let renderer = renderer(&mut self.graphics);
        let due = self.casting.pointer_image(sprite, renderer, Instant::now());
        self.arm_the_cast_deadline(due);
        self.pointers_moved();
    }

    /// Hands a window's committed frame to its casts. `sampled` is the
    /// engine's: a crop of `(0, 0, 0, 0)` is the whole buffer.
    pub fn cast_frame(
        &mut self,
        app_id: &str,
        buffer: &wl_buffer::WlBuffer,
        sampled: Sampled,
        pixels_a_point: (f64, f64),
        damage: Option<Region>,
    ) {
        // A buffer of no known kind has no size, and is not read.
        let sampled =
            committed_buffer(buffer).map_or(sampled, |committed| sampled.of(committed.size()));
        let renderer = renderer(&mut self.graphics);
        let due = self.casting.committed(
            casting::Committed {
                app_id,
                sampled,
                pixels_a_point,
                damage: damage.map(|region| {
                    (
                        region.x as i32,
                        region.y as i32,
                        region.width as i32,
                        region.height as i32,
                    )
                }),
            },
            buffer,
            renderer,
            Instant::now(),
        );
        self.arm_the_cast_deadline(due);
    }

    /// Tells the casts a surface's last buffer, `size` pixels big, is mapped
    /// by `mapping` since a commit that attached none and answers
    /// `configured`.
    pub fn cast_remapped(
        &mut self,
        app_id: &str,
        size: (u32, u32),
        mapping: &Mapping,
        configured: Configured,
    ) {
        let renderer = renderer(&mut self.graphics);
        let due = self.casting.remapped(
            app_id,
            size,
            |buffer| casting::Remapped {
                sampled: mapping.sampled(buffer, configured).of(buffer),
                pixels_a_point: mapping.pixels_a_point(buffer),
            },
            renderer,
            Instant::now(),
        );
        self.arm_the_cast_deadline(due);
    }

    /// Fill the casts of `surface`'s window if its subsurfaces changed and no
    /// frame of its own has drawn them.
    pub fn cast_restacked(&mut self, surface: &WlSurface) {
        if let Some(app_id) = self.app_id_of(surface) {
            let renderer = renderer(&mut self.graphics);
            let due = self.casting.restacked(&app_id, renderer, Instant::now());
            self.arm_the_cast_deadline(due);
        }
    }

    /// The engine captured a frame of a display, for monitor and region
    /// streams.
    pub fn cast_captured(
        &mut self,
        capture: engine::CaptureId,
        frame: u64,
        captured: Result<engine::CapturedFrame, String>,
    ) {
        let renderer = renderer(&mut self.graphics);
        let Some(session) = self.engine.as_mut() else {
            return;
        };
        let due =
            self.casting
                .captured(capture, frame, captured, renderer, session, Instant::now());
        self.arm_the_cast_deadline(due);
    }

    /// The engine listed its browser windows, whose views their casts follow.
    pub fn cast_browser_windows(&mut self, windows: &[engine::BrowserWindow]) {
        let renderer = renderer(&mut self.graphics);
        let capturer = capturer(&mut self.engine, &mut self.compositor_casts.test_pattern);
        let due = self
            .casting
            .browser_windows(windows, renderer, capturer, Instant::now());
        self.arm_the_cast_deadline(due);
    }

    /// The engine stopped a capture.
    pub fn cast_capture_ended(&mut self, capture: engine::CaptureId, why: Option<String>) {
        let renderer = renderer(&mut self.graphics);
        let capturer = capturer(&mut self.engine, &mut self.compositor_casts.test_pattern);
        let due = self
            .casting
            .capture_ended(capture, why, renderer, capturer, Instant::now());
        self.arm_the_cast_deadline(due);
    }

    /// A test pattern frame for each running capture, when no engine
    /// captures the displays.
    pub fn cast_the_test_pattern(&mut self) {
        let frames = match (&self.engine, self.compositor_casts.test_pattern.as_mut()) {
            (None, Some(pattern)) => pattern.frames(),
            _ => return,
        };
        for (capture, frame, captured) in frames {
            let renderer = renderer(&mut self.graphics);
            let pattern = self
                .compositor_casts
                .test_pattern
                .as_mut()
                .expect("checked above");
            let due = self.casting.captured(
                capture,
                frame,
                Ok(captured),
                renderer,
                pattern,
                Instant::now(),
            );
            self.arm_the_cast_deadline(due);
        }
    }

    /// The monitors changed, so monitor and region streams follow.
    pub fn tell_the_casts_the_screens(&mut self) {
        let capturer = capturer(&mut self.engine, &mut self.compositor_casts.test_pattern);
        self.casting.screens(self.screens.cast_screens(), capturer);
        self.cast_the_monitor_if_asked();
    }

    /// Wakes the loop when a frame being read off the GPU lands, and when a
    /// paced cast frame is due, unless a wake is armed for then or sooner.
    fn arm_the_cast_deadline(&mut self, due: Option<Instant>) {
        self.watch_the_cast_reads();
        let Some(due) = due else {
            return;
        };
        let armed = self.compositor_casts.deadline.as_ref().map(|(at, _)| *at);
        if !rearms(armed, due) {
            return;
        }
        if let Some((_, token)) = self.compositor_casts.deadline.take() {
            self.loop_handle.remove(token);
        }
        let armed = self
            .loop_handle
            .insert_source(Timer::from_deadline(due), |_, _, data: &mut CalloopData| {
                let state = &mut data.state;
                state.compositor_casts.deadline = None;
                let renderer = renderer(&mut state.graphics);
                let due = state.casting.tick(renderer, Instant::now());
                state.arm_the_cast_deadline(due);
                TimeoutAction::Drop
            })
            // Timers register nothing with the kernel, so inserting cannot
            // fail.
            .expect("the compositor's own loop takes a timer");
        self.compositor_casts.deadline = Some((due, armed));
    }

    /// Wakes the loop as each read the casts just started lands.
    fn watch_the_cast_reads(&mut self) {
        for (read, fence) in self.casting.take_fences() {
            self.loop_handle
                .insert_source(
                    Generic::new(fence, Interest::READ, Mode::OneShot),
                    move |_, _, data: &mut CalloopData| {
                        let state = &mut data.state;
                        let renderer =
                            renderer(&mut state.graphics).expect("a read was started on it");
                        let capturer =
                            capturer(&mut state.engine, &mut state.compositor_casts.test_pattern);
                        let due = state.casting.landed(read, renderer, capturer);
                        state.arm_the_cast_deadline(due);
                        Ok(PostAction::Remove)
                    },
                )
                .expect("the compositor's loop takes a fence");
        }
    }

    /// Starts the `DOMICILE_CAST_WINDOW` cast once a window takes its title.
    ///
    /// For checking the producer without the ScreenCast portal; see
    /// `docs/contributing/COMPOSITOR-DEBUGGING.md`. The stream's events are only logged.
    pub fn cast_if_asked(&mut self, app_id: &str, title: Option<&str>) {
        if self
            .compositor_casts
            .on_title
            .as_ref()
            .is_some_and(|(wanted, _)| Some(wanted.as_str()) == title)
        {
            let (_, casting) = self
                .compositor_casts
                .on_title
                .take()
                .expect("checked above");
            info!(%app_id, "casting the window DOMICILE_CAST_WINDOW names");
            casting.start(
                domicile_casting::Source::Window(app_id.to_string()),
                None,
                domicile_casting::CursorMode::Embedded,
                |_| Box::new(|event| info!(?event, "DOMICILE_CAST_WINDOW cast")),
            );
        }
    }

    /// Starts the `DOMICILE_CAST_MONITOR` cast once that monitor is plugged
    /// in, or at once for a region.
    ///
    /// For checking monitor and region casts without the ScreenCast portal;
    /// see `docs/contributing/COMPOSITOR-DEBUGGING.md`. The stream's events are only
    /// logged.
    pub fn cast_the_monitor_if_asked(&mut self) {
        let ready = self
            .compositor_casts
            .on_monitor
            .as_ref()
            .is_some_and(|(spec, _)| match domicile_casting::Source::desk(spec) {
                domicile_casting::Source::Monitor(name) => {
                    self.screens.outputs().any(|output| output.name == name)
                }
                _ => true,
            });
        if ready {
            let (spec, casting) = self
                .compositor_casts
                .on_monitor
                .take()
                .expect("checked above");
            info!(%spec, "casting what DOMICILE_CAST_MONITOR names");
            casting.start(
                domicile_casting::Source::desk(&spec),
                None,
                domicile_casting::CursorMode::Embedded,
                |_| Box::new(|event| info!(?event, "DOMICILE_CAST_MONITOR cast")),
            );
        }
    }
}

/// Whether a wake is armed for `due`, given the one `armed`.
fn rearms(armed: Option<Instant>, due: Instant) -> bool {
    armed.is_none_or(|armed| due < armed)
}

/// The renderer that draws casts, open since the first was asked for.
fn renderer(graphics: &mut Option<Graphics>) -> Option<&mut GlesRenderer> {
    graphics.as_mut().and_then(Graphics::gpu).map(Gpu::renderer)
}

/// What captures the displays for monitor and region casts: the engine,
/// else the test pattern when it is on.
pub fn capturer<'a>(
    engine: &'a mut Option<EngineSession>,
    pattern: &'a mut Option<casting::TestPattern>,
) -> Option<&'a mut (dyn casting::Capturer + 'static)> {
    match engine {
        Some(session) => Some(session),
        None => pattern
            .as_mut()
            .map(|pattern| pattern as &mut dyn casting::Capturer),
    }
}

#[cfg(test)]
mod tests {
    use std::time::{Duration, Instant};

    use super::rearms;

    #[test]
    fn only_a_sooner_frame_moves_the_wake() {
        let armed = Instant::now() + Duration::from_secs(1);
        let sooner = armed - Duration::from_millis(990);

        assert!(rearms(None, armed));
        assert!(rearms(Some(armed), sooner));
        assert!(!rearms(Some(sooner), armed));
        assert!(!rearms(Some(armed), armed));
    }
}
