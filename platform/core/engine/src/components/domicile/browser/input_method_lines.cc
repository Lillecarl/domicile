// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/input_method_lines.h"

#include <array>
#include <cstdint>
#include <string>
#include <utility>

#include "components/domicile/common/written_lines.h"

namespace domicile {

base::DictValue TextInputMessage(const ui::DeskTextField& field) {
  wire::TextField written{.enabled = field.enabled,
                          .hint = field.hint,
                          .purpose = field.purpose};
  if (field.surrounding) {
    written.surrounding = wire::Surrounding{.anchor = field.anchor,
                                            .cursor = field.cursor,
                                            .text = *field.surrounding};
  }
  if (field.caret) {
    written.cursor = std::array<int32_t, 4>{field.caret->x(), field.caret->y(),
                                            field.caret->width(),
                                            field.caret->height()};
  }
  return wire::WriteLine(wire::ChromeLineTextInput{.field = std::move(written)});
}

base::DictValue KeyForInputMethodMessage(uint32_t evdev_code, bool pressed) {
  return wire::WriteLine(wire::ChromeLineKeyForInputMethod{
      .keycode = evdev_code, .pressed = pressed});
}

HeardComposition CompositionOf(const wire::HostLineComposition& line) {
  HeardComposition heard;
  heard.serial = line.serial;
  if (line.preedit) {
    heard.composition.preedit =
        ui::DeskPreedit{.text = line.preedit->text,
                        .cursor_begin = line.preedit->cursor_begin,
                        .cursor_end = line.preedit->cursor_end};
  }
  heard.composition.commit = line.commit;
  if (line.delete_) {
    heard.composition.deleted =
        std::make_pair((*line.delete_)[0], (*line.delete_)[1]);
  }
  return heard;
}

PassedKey PassedKeyOf(const wire::HostLineKeyPassed& line) {
  return PassedKey{
      .serial = line.serial, .evdev_code = line.keycode, .pressed = line.pressed};
}

}  // namespace domicile
