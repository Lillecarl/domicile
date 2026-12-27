// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#ifndef UI_EVENTS_DOMICILE_SCREEN_READER_KEYS_H_
#define UI_EVENTS_DOMICILE_SCREEN_READER_KEYS_H_

#include <stdint.h>

#include <optional>
#include <utility>
#include <vector>

#include "base/component_export.h"
#include "base/containers/flat_map.h"
#include "base/functional/callback.h"
#include "base/synchronization/lock.h"
#include "base/thread_annotations.h"
#include "base/time/time.h"

namespace ui {

class KeyEvent;

// What a screen reader asked for over `org.freedesktop.a11y.KeyboardMonitor`.
// Empty while there is no reader, the config keeps its keys from it, or the
// desk is locked: the compositor decides that, so this only follows.
struct COMPONENT_EXPORT(SCREEN_READER_KEYS) ScreenReaderGrabs {
  ScreenReaderGrabs();
  ScreenReaderGrabs(const ScreenReaderGrabs&);
  ScreenReaderGrabs& operator=(const ScreenReaderGrabs&);
  ~ScreenReaderGrabs();

  bool operator==(const ScreenReaderGrabs&) const = default;

  // Hears every key.
  bool watched = false;
  // Takes every key.
  bool grabbed = false;
  // XKB keysyms. Each is taken, and so is every key pressed while one is held.
  std::vector<uint32_t> modifiers;
  // An XKB keysym, and the exact XKB modifier mask it is taken with.
  std::vector<std::pair<uint32_t, uint32_t>> keystrokes;
};

// A key as the reader hears it: the arguments of `KeyEvent`.
struct COMPONENT_EXPORT(SCREEN_READER_KEYS) ScreenReaderKey {
  bool operator==(const ScreenReaderKey&) const = default;

  bool released = false;
  // The XKB modifier mask before this key changed it.
  uint32_t state = 0;
  uint32_t keysym = 0;
  // The character it types, or 0.
  uint32_t unichar = 0;
  // An XKB keycode: the evdev code plus 8.
  uint16_t keycode = 0;
};

// Which of the console's keys a screen reader hears, and which it takes.
//
// `KeyboardEvdev` asks before a key changes Caps Lock or any other modifier,
// so a taken Caps Lock stays as it was. A taken key is still dispatched,
// marked with `MarkTaken`: the idle clock and the console switch hear it, and
// `DrmConsoleChordSink` keeps it from every window and shortcut.
//
// What happens to a key is settled as it goes down. Its repeats and its
// release follow, whatever the grabs or the modifiers are by then, so nobody
// is left holding a key whose release went elsewhere.
//
// A taken modifier pressed twice in a row is let through the second time, so
// Caps Lock still turns on and off.
//
// Grabs arrive from a control channel on the IO thread and keys on the UI
// thread, hence the lock. Callers wrap `Told` with `base::BindPostTask`; it
// runs outside the lock.
class COMPONENT_EXPORT(SCREEN_READER_KEYS) ScreenReaderKeys {
 public:
  using Told = base::RepeatingCallback<void(const ScreenReaderKey&)>;
  // Handle for removing a channel. Never zero.
  using ChannelId = uint64_t;

  enum class Fate {
    // The desk's, as if there were no reader.
    kPass,
    // The reader's. It still counts as held for the modifiers, except locks.
    kTaken,
    // The reader's own modifier. It changes no modifier of the desk.
    kTakenModifier,
  };

  struct Pressed {
    uint32_t evdev_code = 0;
    uint32_t keysym = 0;
    uint32_t unichar = 0;
    // `ui::EventFlags` before the key changes them.
    int flags = 0;
    base::TimeTicks at;
  };

  // The process's. Tests build their own instead.
  static ScreenReaderKeys& Get();

  ScreenReaderKeys();
  ScreenReaderKeys(const ScreenReaderKeys&) = delete;
  ScreenReaderKeys& operator=(const ScreenReaderKeys&) = delete;
  ~ScreenReaderKeys();

  // A control channel's end. The first one added is told of keys: every page
  // has a channel, and the reader hears each key once.
  ChannelId AddChannel(Told told);
  void RemoveChannel(ChannelId channel);

  // From the compositor. A channel that loses its compositor sets none, so no
  // key is kept for a reader that cannot hear it.
  void SetGrabs(ScreenReaderGrabs grabs);

  // Whether a press needs `Press` at all.
  bool Listening();

  // A key going down, for the first time.
  Fate Press(const Pressed& key);
  // A held key repeating. The reader is not told again.
  Fate Repeat(uint32_t evdev_code);
  // A key coming up. `flags` are the modifiers before it does.
  Fate Release(uint32_t evdev_code, int flags);

  // Marks `event` as the reader's, for `IsTaken`.
  static void MarkTaken(KeyEvent& event);
  static bool IsTaken(const KeyEvent& event);

  // Back to new, for tests of the process's.
  void ResetForTesting();

 private:
  struct Channel {
    ChannelId id;
    Told told;
  };

  struct Held {
    Fate fate = Fate::kPass;
    // What the reader was told went down, if it was.
    std::optional<ScreenReaderKey> told;
  };

  struct ModifierPress {
    uint32_t keysym = 0;
    base::TimeTicks at;
  };

  Fate Settle(const Pressed& key, uint32_t state)
      EXCLUSIVE_LOCKS_REQUIRED(lock_);
  Told Teller() const EXCLUSIVE_LOCKS_REQUIRED(lock_);

  base::Lock lock_;
  ChannelId next_id_ GUARDED_BY(lock_) = 1;
  std::vector<Channel> channels_ GUARDED_BY(lock_);
  ScreenReaderGrabs grabs_ GUARDED_BY(lock_);
  // By evdev code.
  base::flat_map<uint32_t, Held> held_ GUARDED_BY(lock_);
  // The last press of a taken modifier, until another key goes down.
  std::optional<ModifierPress> last_modifier_ GUARDED_BY(lock_);
};

}  // namespace ui

#endif  // UI_EVENTS_DOMICILE_SCREEN_READER_KEYS_H_
