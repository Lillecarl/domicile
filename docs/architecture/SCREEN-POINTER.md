# A touchpad on the shell page

A shell can draw a touchpad on its own page and drive the user's pointer with
it, as it can be the on-screen keyboard
([TEXT-INPUT.md](TEXT-INPUT.md#on-screen-keyboard)). A finger on the pad moves
the pointer wherever it is on the desk, a tap clicks. It serves a desk with a
touch screen and no mouse: a tablet, a phone, or a meeting room's touch panel
that points at the TV it casts to.

## The call

- `domicile.pointer.lend()` borrows the pointer: `SystemRequest::ScreenPointer`,
  a running call answered with `Started`.
- The `LentPointer` it resolves with sends `move(dx, dy)`, `press(button)`,
  `release(button)` and `scroll(dx, dy)`. Each is a
  `SystemRequest::ScreenPointerInput` under the same id, with no reply, so a
  drag costs one message a frame.
- `giveBack()` ends it (`Unwatch`), as the page going away does. The pointer
  then lets go of every button it held, so a page that crashes mid-drag
  leaves no button down.

## Where the input goes

- The compositor holds one `domicile_eis::Emulator` per lent pointer
  (`emulated_input::LentPointer`). Its events take the path every emulated
  device's does: they become the engine's own input, so the engine moves and
  draws the cursor, and a press lands on whatever is under it, a native
  window or a page.
- Its emulator is lent (`Eis::lend_the_pointer`): a move goes to the engine
  as `DOMICILE_DESK_INPUT_MOTION`, a distance, not a point. Only the engine
  knows where its cursor is, so the move starts where the user's own mouse
  left it, as one more mouse's would. On DRM it moves `DrmCursor` by the
  distance (`MoveDeskPointerBy`), so it crosses monitors and stays inside a
  confinement; the compositor scales it to the engine pixels of the monitor
  the engine last reported the cursor on. An emulator that is not lent keeps
  a point of its own, which starts in the middle of the first monitor.
- It is one emulator for the whole call, not one per message, because a
  drag holds a button across many messages; dropping an emulator releases
  its buttons.
- Distances are logical pixels, finite or the message does not parse
  (`Delta`). The desk accelerates none of them: the page knows the pad's
  size and the finger's speed, and sends the motion it wants.

## Who may

- It clicks whatever is under the pointer, so it is `Reach::Acts`: the lock
  refuses `ScreenPointer`, and drops `ScreenPointerInput` while the desk is
  locked, as it refuses every emulated event then.
- An app connection never gets it (`refused_to_an_app`): the pointer is the
  window manager's.
