# Focus history

The focus work gives the browser process one owner of keyboard focus per shell
page: `DeskFocusOwner`, with its rule `DeskFocus`. It decides each press and
each key in input order. Keys for native windows leave from the browser, not
from the shell's renderer. An input-order fence and input marks keep a key
behind the pointer input that came before it. The work sits in three stacked
lanes: `focus-j` (the owner), then `focus-seat` (the seat harness), then
`focus-events` (event-driven focus moves). DevTools focus guards found the
first bugs. The focus-seat harness then drove the user seat on a nested desk.
Last, a person did a guided run on the live desk.

Commit ids refer to the `focus-events` lane of `github.com/Lillecarl/domicile`.
A rebase of the lane changes them; the subjects are the stable reference.
The focus patches are 0322 to 0327 here. In the fork, older commits name them
0308 to 0313 and later ones 0314 to 0319.

Guards: [GUARDS.md](../../platform/core/engine/docs/GUARDS.md). Shell rules for
presses and keys: [WRITING-A-SHELL.md](../WRITING-A-SHELL.md). Seat harness and
guided run: `tools/testing/focus-seat/`.

## Presses and focus moves

### A click from a page into a native window leaves no window focused
- **Symptom**: after a click from a page into a native window, no window has the focus.
- **Cause**: Blink restores a focused `<webview>` on page focus, so the guest takes the focus back. manganese then raises the browser window.
- **Fix**: `4b81368992` Keep the focus in the shell when it takes it back from a page
- **Proof**: `guard-webview-page-focus.sh`. Before: 2 to 8 clicks in 20 failed on a nested desk.

### Reload or Back takes the focus from the page
- **Symptom**: a press on a shell button that cancels its mousedown leaves no window with the focus.
- **Cause**: the browser focuses the shell's WebContents on every press, before the shell's renderer sees it.
- **Fix**: `49fe7f5b84` Leave the focus to the shell's renderer on a press while a page has it
- **Proof**: `guard-webview-press-keeps-focus.sh`. Before: 10 of 10 presses failed on a nested desk.

### A press on a shell button, the background or a scroll takes the keys from a page
- **Symptom**: a press on Reload, a bar button or the background takes the keys from a page. A touch scroll takes them at its start. Blink moves the focus off the shell's own text field.
- **Cause**: the owner says that every press on the shell takes the focus.
- **Fix**: `fc07611267` Move the focus on a shell press only onto what takes it
- **Proof**: `guard-focus-field-keeps` (failed at every delay before), `guard-focus-touch-scroll`, `guard-focus-chrome-button`. Four `DeskFocus` cases; three failed against a stub.

### A press on a menu drawn over a field or a window takes the keys
- **Symptom**: a press on a button the shell draws over a field or a native window takes the keys from the page.
- **Cause**: the owner classifies a shell press by published regions, and any region under the point takes the focus.
- **Fix**: `9d35c8e4d0` Settle a press on the shell by the shell's own hit test
- **Proof**: `guard-focus-overlay-keeps`.

### A tap settles the answer of another press
- **Symptom**: a tap takes the serial of an earlier mouse press or touchstart that still waits on a hit test.
- **Cause**: the owner lands the oldest press still targeting, by order only.
- **Fix**: `b8978638c0` A press lands and is answered by its own serial
- **Proof**: the interleaving test lands any press still targeting.
- **Issue**: #24 (browser finding 1).

### A tap on a refused window still gives it the keys
- **Symptom**: on touch, a window that the shell refuses still gets the keys.
- **Cause**: the GestureTap is a press of its own, and Blink answers "takes" for any `<app>`.
- **Fix**: `807f8e710a` A tap on an <app> keeps the shell's answer to its touch
- **Issue**: #24 (browser finding 2).

### A hung shell holds every key
- **Symptom**: every key waits while the shell does not answer a press, a browser page's keys too.
- **Fix**: `9c26713887` A press the shell does not answer in a second keeps the focus
- **Issue**: #24 (browser finding 6).

### An iframe or popup in the shell can give a window the keys
- **Symptom**: an iframe's or a popup's renderer in the shell can name any window in a press answer.
- **Cause**: the owner takes a window from any widget that got a numbered press.
- **Fix**: `cc3590912e` Only the shell's main frame names a window in a press answer
- **Issue**: #24 (browser finding 5).

### A bar button finds the native window unfocused
- **Symptom**: a press on shell chrome takes the keys from a native window, so keys typed next go nowhere.
- **Cause**: a press off every `<app>` releases the native window unless the shell cancels the release event.
- **Fix**: `b73e74b55f` engine: a press on shell chrome leaves a native window its keys
- **Proof**: `guard-focus-release-then-key` presses the shell's text field to release `term`.

### Canceling the focus release event does nothing
- **Symptom**: a shell that cancels `domicile-focus-release-requested` still loses the window's keys.
- **Cause**: Blink answers "takes" after the shell's listener, so the cancel never holds.
- **Fix**: `e36d833a48` engine: the focus release event is a notice, not a request
- **Proof**: the release guard's control presses the background, and the window keeps its keys.

## Keys and input order

### A key typed right after a click goes to the old window
- **Symptom**: a key written at once after a press reaches the window that had the focus before.
- **Cause**: the key reaches the browser before the shell answers the press.
- **Fix**: `08016d5cf4` Let the shell page own its focus, in input order
- **Proof**: `guard-focus-app-then-key` and `guard-focus-page-then-key` pass at 0, 5, 50 and 300 ms. Before, both failed at 50 and 300 ms.

### A key the page did not hear reaches a native window
- **Symptom**: after a press in a page and a close of its browser window, the next key goes to the native window.
- **Cause**: the shell's renderer forwards keys to the window it last focused, and nothing resets that.
- **Fix**: `6d278b79d7` Send a window's keys from the browser's focus owner; `040efd0ae0` Stop the shell's renderer from sending a window's keys
- **Proof**: `guard-focus-stale-app` (failed before), `guard-app-routes-input`.

### A slow shell's ask moves the keys after a newer press
- **Symptom**: a shell asks for window A after the person pressed page B, and A gets the keys.
- **Fix**: `81d53710a6` The desk's focus owner decides the shell's asks for the keys; `4d3b956c35` The shell asks for the keys with the serial of the newest input it handled
- **Proof**: `guard-focus-stale-request` at 0, 5, 50 and 300 ms.
- **Issue**: #18.

### A window that inhibits shortcuts blocks the shell's way back
- **Symptom**: an inhibiting window gets every chord, also chords grabbed `whileInhibited`.
- **Cause**: the shortcut registry does not record the `whileInhibited` flag.
- **Fix**: `8c12af248c` A chord grabbed whileInhibited passes a window's shortcuts inhibitor
- **Proof**: `guard-focus-inhibited-chord`; focus-seat `inhibited-chord` and `while-inhibited`.
- **Issue**: #21.

### A key typed between two presses follows the second press
- **Symptom**: a key goes where a later press, ask or compositor line put the focus.
- **Cause**: `DeskFocus` drains every settled step at once, and asks and compositor lines apply at once.
- **Fix**: `b162e7759c` A key goes before any later step moves the focus
- **Proof**: the random-interleaving test found three such cases.
- **Issue**: #22.

### A press sends `focus_app` twice, and a settled press undoes the compositor
- **Symptom**: a press on an `<app>` sends `focus_app` twice. A press that settles behind a compositor focus line takes the keyboard from the window the compositor just focused.
- **Fix**: `71cd2dc9c7` The owner alone moves the compositor's keyboard, once per move
- **Proof**: `guard-app-routes-input` expects one `focus_app` per move (`f9a48fa668`).
- **Issue**: #17 (the commit closes it).

### A click on a shell field sends the keys back to the window
- **Symptom**: after a granted ask for `term`, a click on a shell field moves the keys back to `term`.
- **Cause**: the owner takes the compositor's echo of its own send as a move of the compositor's own.
- **Fix**: `f0f2ef21c1` Word of the owner's own move moves nothing, and a closed window stays shut
- **Issue**: #24 (components finding 2).

### An ask is refused or granted by another desk's serial
- **Symptom**: a chord for one page can carry another page's serial, and a held key's chord carries a newer press's serial.
- **Cause**: each `DeskFocus` counts from 1, and a held key reads the serial at send time.
- **Fix**: `f0f2ef21c1` (one process-wide counter; a held key goes with its own serial)
- **Issue**: #24 (components findings 1 and 4).

### A renderer can send keys to any window
- **Symptom**: the mojom `Key` method lets a renderer send keys past the owner and the lock.
- **Fix**: `f5acf9a99b` The page sends no keys to a window
- **Issue**: #24 (components finding 7).

### A window repeats a key without end
- **Symptom**: when focus leaves the shell's view for a dialog or another top-level window, the window repeats a held key.
- **Cause**: the shell's renderer releases held keys on blur, and nothing replaces that in the browser.
- **Fix**: `9842260d39` A key held for a window comes up when the shell's view loses focus
- **Issue**: #24 (browser finding 3).

### Chords and gestures disagree about inhibition
- **Symptom**: chords follow the owner's keyboard window, gestures and modifier taps follow the page's own idea of it.
- **Fix**: `ce49d6fcff` The focus owner alone says whether the keys' window inhibits shortcuts
- **Issue**: #24 (components finding 8).

### A press gives a window the keys, then the shell takes them back
- **Symptom**: the compositor's opening word comes while a press settles, and the keys go back to the shell.
- **Cause**: the owner takes that word as a newer move of the compositor's own.
- **Fix**: `6662389807` Word of where the compositor's keyboard already is moves nothing
- **Proof**: `guard-focus-inhibited-chord` found it.

### The owner and the compositor disagree after the compositor moves first
- **Symptom**: the compositor moves its keyboard before it reads a send, and the two disagree.
- **Fix**: `d2fe30fc47` The owner stays right through a compositor restart and an overtaken send
- **Proof**: the interleaving test's compositor reads sends late; a new case checks that both agree at the end.

### Smaller owner state errors from the second review
- **Symptom**: a new channel starts with inhibition false; a window that leaves the page keeps a waiting compositor focus; a key held behind a press stays down when the page loses focus.
- **Fix**: `d2fe30fc47` (same commit)

### Keys and a button release reach a window out of order
- **Symptom**: with no wait, a window hears the press, the release and the keys in the wrong order, natives included.
- **Cause**: keys for a native window leave from the browser, and its pointer events leave from the shell's renderer.
- **Fix**: `5e35faa3b2` engine: keys and pointer input reach a window in input order (patch 0327)
- **Proof**: focus-seat `press-then-type`, `type-while-pressed`: 120/120 after, 0 ms failed on every pair before. `domicile_unittests` 1456/1456.
- **Issue**: #33.

### Keys after a chord go to the old window
- **Symptom**: after Meta+2, keys typed at 0 ms reach the old workspace's window.
- **Cause**: the shell asks for the keys after it renders, so earlier keys go to the old window.
- **Fix**: `f633f7b7d4` engine: keys wait for the shell to handle a chord or a window event
- **Proof**: `workspace-key`, `close-focused`, `dialog-close`: 108/108 at every pair and delay.
- **Issue**: #33.

### A page gets a key release it never saw pressed
- **Symptom**: after a page click, a page gets a keyup with no keydown.
- **Cause**: the release reaches the owner with no window holding the key, and content gives it to the page.
- **Fix**: `3c600d2f51` desk focus: a release no document heard the press of goes nowhere

### A button release overtakes keys under load
- **Symptom**: under load, a release reaches a native window before keys typed while the button was down.
- **Cause**: mojo runs a message from the page on the IO thread ahead of key tasks posted before it.
- **Fix**: `db8aacc489` domicile: a window's keys go before the pointer input the shell forwards after them
- **Proof**: focus-seat `type-while-pressed` at load 6 to 15: 100 of 100 pass; before, about 10 of 100 failed.
- **Issue**: #33.

### A key typed just after a hover goes before the hover's ask
- **Symptom**: the first key typed 0 to 5 ms after the pointer moves onto a window reaches no window. The keys after it arrive.
- **Cause**: the shell's ask comes on the control channel, and the input ack comes on the input pipe. The key leaves between the two, under the old focus.
- **Fix**: a key after shell input that the shell has not marked waits in the owner's queue behind a mark. The shell answers the mark after the asks that input made, so those asks go before the key.
- **Proof**: focus-seat `window-scroll` page->native lost the key in 4 of 4 runs at 0 ms before. Owner tests `AKeyAfterTheShellsInputGoesOnceMarked`, `AKeyTypedBeforeTheHoverIsAckedGoesWhereItsAskSends`.

## Locked desk

### A page hears the lock screen password
- **Symptom**: a page that has the focus when the desk locks hears what is typed at the lock screen.
- **Cause**: the engine is where keys come from, so the compositor's lock does not stop them.
- **Fix**: `2ae2421f6a` Keep the keys from every page while the desk is locked
- **Proof**: `guard-focus-locked-page` (failed on engine `5k32945h`); two `DeskFocus` cases and one `ControlChannel` case. focus-seat `lock-typing`: 8/8.

### A locked desk logs an error on each password key
- **Symptom**: the compositor keeps a window focused through a lock, and the engine logs an error on each key.
- **Fix**: `f0f2ef21c1` (a lock takes the compositor's keyboard back to the shell)
- **Proof**: `guard-locked-keys-stay-on-the-page` (`f9a48fa668`).
- **Issue**: #24 (components finding 5).

## Windows opening, closing and leaving the page

### A window on another workspace keeps the keys
- **Symptom**: after a workspace switch, a window whose `<app>` left the page gets every key.
- **Fix**: `7c7a79c9b2` Give the page the keys of a window whose <app> left it; `fefd5e5fdc` The browser takes the keys from a window the shell's page shows nowhere
- **Proof**: `guard-focus-app-gone`.
- **Issue**: #20.

### Keys to a closed window are lost
- **Symptom**: a queued press answer or ask grants a window that already closed, and every key is lost.
- **Fix**: `f0f2ef21c1` (`DeskFocus` remembers each closed window)
- **Issue**: #24 (components finding 3).

### A new window gets no keys after a compositor restart
- **Symptom**: a restarted compositor reuses window ids, and a new window with an old id never gets the keys.
- **Fix**: `d2fe30fc47` The owner stays right through a compositor restart and an overtaken send

### A dialog opens away from its parent
- **Symptom**: a dialog opens on the screen with the keyboard, not beside its window.
- **Cause**: the shell places the dialog before it hears of the parent.
- **Fix**: `daedef3f19` Announce a dialog with its parent

### A shell reload gives the keyboard to the last window
- **Symptom**: a shell reload hands the user's keyboard to the last window listed, also an agent's.
- **Cause**: a shell cannot tell catch-up `app_appeared` lines from windows that opened.
- **Fix**: `1866ff9f6b` Tell a reloaded page which windows were open before it
- **Issue**: #27.

### A new window gets no keys after a click on a page
- **Symptom**: after a click on a page, a new window and its dialog get no keys.
- **Cause**: the owner refuses the shell's ask for the new window as older than the click.
- **Fix**: `f633f7b7d4` (window events carry a serial)
- **Proof**: `close-focused` page->native failed at every delay before.
- **Issue**: #18, #33.

### A hover after a click on a page loses the keys (manganese)
- **Symptom**: after a click in a page, the pointer moves onto a native window and the keys typed next reach no window.
- **Cause**: a hover carries no serial, so the owner refuses manganese's ask from it as older than the click. manganese has already blurred the page.
- **Fix**: every input carries the newest serial at the time it joined the targeter's queue (`ui::LatencyInfo::domicile_serial`, patch 0326).
- **Proof**: focus-seat `window-scroll` page->native failed at every delay before.

### A key after Meta+2, Meta+1 reaches no window (manganese)
- **Symptom**: a key typed at once after Meta+2 then Meta+1 is lost.
- **Cause**: the report of the shell's own ask for the empty workspace comes back late. Until then manganese reads that the window still has the keys, and does not ask as the window comes back.
- **Fix**: manganese asks as a window comes to want the keys, whatever the last report says.
- **Proof**: focus-seat `workspace-key` native->native at 0 and 5 ms failed after `window-scroll` before.

### A key after Meta+2, Meta+1 misses a page that had the keys by a click
- **Symptom**: after a click in a page, a key typed at once after Meta+2 then Meta+1 is lost.
- **Cause**: the click gave the page the keys. On Meta+2 manganese blurs the page, and its ask for the keys comes after it says it handled the chord. Until then the owner sets no mark after a key the shell's document hears, so the key after Meta+1 goes before manganese focuses the page again. It reaches the shell's document.
- **Fix**: a key the shell's document hears gets a mark, whoever holds the keys. The owner hears that the shell handled an event once the browser handled what the shell's frame sent before it, the page's focus among it.
- **Proof**: focus-seat `workspace-key` page->native failed every run at 0 and 20 ms before.

### Keys after a close or workspace change go to the old window (manganese)
- **Symptom**: keys after a chord or a window event go to the old window, and an empty workspace leaves the keys there.
- **Cause**: manganese asks for the keys from an effect after a later render.
- **Fix**: `775b2af59c` manganese: ask for the keys inside the event that moves them

## Compositor

### Keys after a window closes go to the shell page
- **Symptom**: keys after a close go to the shell page, not the window the shell picked. A background close takes the keyboard from the focused window.
- **Cause**: the compositor moves the keyboard to the chrome after it announces the close.
- **Fix**: `91023f285c` compositor: a closed window's keyboard goes to the chrome before word of it
- **Proof**: `dialog-close` and `close-focused` in the 108/108 run.

### The keyboard goes to no window after a dialog closes
- **Symptom**: after a dialog closes, the shell focuses its parent, and a moment later no window has the keyboard.
- **Cause**: with no chrome toplevel (DRM, headless), `focus_chrome` returns at once.
- **Fix**: `e54d820a03` compositor: focus_chrome moves the keyboard with no chrome toplevel
- **Proof**: `dialog-close` 48/48 at load 6 to 10 (with a domicile-svelte fix).

## Input methods and dead keys

### A dead key gives no accent without fcitx5 or IBus
- **Symptom**: with no desk input method, a dead key and a letter reach the page apart.
- **Fix**: `3f83874844` drm input method: compose dead keys with no desk input method
- **Proof**: guided run `dead-key` passes (`1355db9aff` adds the text field it types into).

## Test harness

- `guard-focus-order.sh` runs the DevTools guards over shell delays 0, 5, 50 and 300 ms in one SWEEP mode (`53c17fce36`).
- Guards prove that a key waited for a press (`5f7ef8456c`), that each press landed (`5eb33eb687`), and that the shell asked (`6fbe69dd5f`).
- `guard-focus-popup-key` fails without the `domicile-focus="takes"` mark (`c56d58e766`).
- `DeskFocusOwner` lives in `components/domicile`, where unit tests drive it (`c0193e6b0e`).
- `focus_seat.py` drives the user seat on a nested desk through `emulate` (`8268d50d2d`). Before the focus work, 7 of 24 page cases failed.
- focus-seat cases: shell chrome, menus, inhibitors (`c20f8d430c`); agent exec and workspace (`7961462ec3`, `242c11d25a`); workspace keys and close (`1d18c59160`); lock (`86d7a4af5d`); dialog close (`f033a3c8d0`); held key (`33af966201`); scrolls (`0274e211b1`); two displays (`b8b4c45003`).
- Order checks: a window hears button and keys in the order sent (`9c19b71d1f`); a window that loses the keyboard holds no key (`f8baa4de4b`).
- Guided run for a person on the live desk (`0ad8b862c4`), with a scripted self-check on a nest (`26813588c0`).
- `--wf-recorder` records each nest with a timeline on the video's clock (`19624bfb51`).
- Each compositor test run has its own `XDG_STATE_HOME`; before, 28 agent seat tests waited for a dialog (`94225e5061`).

## Open

- #17: the owner alone moves the compositor's keyboard. `71cd2dc9c7` closes it when the lane merges.
- #18: an ask counts only if no newer press moved the focus. Fixed in `81d53710a6`, `4d3b956c35`, `f633f7b7d4`.
- #20: the browser decides whether a window shows. Fixed in `fefd5e5fdc`.
- #21: `whileInhibited` chords pass an inhibitor (`8c12af248c`). The issue also asks for one escape chord that no window can block.
- #22: a random-interleaving test of the focus owner. The test is in the lane.
- #24: review findings on `focus-j` before the upstream PR. The fixes reference it.
- #25: a focus guard that drives the person's real seat input. focus-seat drives the user seat through `emulate`.
- #27: an agent's exec takes the user's focus.
- #33: seat scenarios and a guided run.
