//! What emulated input becomes on the seat, and the seat's input a capture
//! may take.

use domicile_protocol::PointerAxisSource;

/// Emulated input, as the requests the engine's real input becomes. The
/// compositor injects them down the same path, so the lock refuses them the
/// same way.
#[derive(Debug, Clone, PartialEq)]
pub enum SeatInput {
    /// The pointer at `x`, `y` in the window `app_id`.
    PointerMotion {
        app_id: String,
        x: f64,
        y: f64,
        /// Whether the pointer moved on the screen.
        moved: bool,
    },
    /// The pointer left every window.
    PointerLeave,
    PointerButton {
        button: u32,
        pressed: bool,
    },
    PointerAxis {
        dx: f64,
        dy: f64,
        v120_x: i32,
        v120_y: i32,
        source: PointerAxisSource,
        stop_x: bool,
        stop_y: bool,
    },
    Key {
        keycode: u32,
        pressed: bool,
    },
}

/// Input on the seat that an InputCapture may take (see
/// [`crate::Captures::divert`]).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Seen<'a> {
    PointerMotion {
        app_id: &'a str,
        x: f64,
        y: f64,
    },
    PointerButton {
        button: u32,
        pressed: bool,
    },
    PointerAxis {
        dx: f64,
        dy: f64,
        v120_x: i32,
        v120_y: i32,
        stop_x: bool,
        stop_y: bool,
    },
    Key {
        keycode: u32,
        pressed: bool,
    },
    /// Leaving, or a touch. An active capture takes it and sends it nowhere.
    Other,
}

impl<'a> From<&'a SeatInput> for Seen<'a> {
    fn from(input: &'a SeatInput) -> Seen<'a> {
        match input {
            SeatInput::PointerMotion { app_id, x, y, .. } => Seen::PointerMotion {
                app_id,
                x: *x,
                y: *y,
            },
            SeatInput::PointerLeave => Seen::Other,
            SeatInput::PointerButton { button, pressed } => Seen::PointerButton {
                button: *button,
                pressed: *pressed,
            },
            SeatInput::PointerAxis {
                dx,
                dy,
                v120_x,
                v120_y,
                stop_x,
                stop_y,
                ..
            } => Seen::PointerAxis {
                dx: *dx,
                dy: *dy,
                v120_x: *v120_x,
                v120_y: *v120_y,
                stop_x: *stop_x,
                stop_y: *stop_y,
            },
            SeatInput::Key { keycode, pressed } => Seen::Key {
                keycode: *keycode,
                pressed: *pressed,
            },
        }
    }
}
