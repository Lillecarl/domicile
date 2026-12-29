# Dictation

**Meta+M**, held, turns the microphone on. Letting go turns it off and types
what was said into the focused window. Source: `src/`.

```
Meta+M down ── `dictation start` ─▶ domicile-transcribe ─ listening, level ─▶ pill
Meta+M up ──── `dictation stop` ──▶ `stop` ─ transcribing, text ─▶ typed or kept
```

- `create-dictation.ts` holds the state. The programs it runs are in
  [SPEECH.md](/docs/SPEECH.md).
- `useDictation`'s `program`, an argv, runs in place of `domicile-transcribe` when
  it isn't empty ([SPEECH.md](/docs/SPEECH.md#another-program)). Manganese
  takes it from its `speech` option.
- The pill says **Listening** only once the microphone's first samples come,
  and **Writing**, with the microphone off, after.
- The window is the one with the keyboard at the press. If another window, a
  panel or the lock screen has it when the text is ready, nothing is typed and
  a card keeps the text to copy.
- The microphone turns itself off after five minutes, in case the chord's
  release never comes, as when a nested desktop loses the keyboard meanwhile.
- Escape cancels, whichever window has the keyboard. It is grabbed only while
  a dictation is under way. Locking the desk cancels too.
- The pill and cards take no keyboard and are left out of captures.

## Typing

`typing.ts` joins the desk as its input method at the press
([TEXT-INPUT.md](/docs/architecture/TEXT-INPUT.md#on-screen-keyboard)) and
leaves once the text is in.

- **An editor that takes text input** gets the text whole, after a space when
  it follows a word. One that says nothing of its text, such as a terminal, gets
  the space when the last dictation went into the same window.
- **Any other window**, or a desk whose input method is another, such as
  fcitx5, gets it as key presses from `domicile type`, once the chord's
  modifiers are up.
- Enter is never pressed.

## Setup

The first press finds no model, and a card offers the download. The card can be
hidden while it downloads; a press shows it again.
