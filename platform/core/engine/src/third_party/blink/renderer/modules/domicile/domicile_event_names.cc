// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "third_party/blink/renderer/modules/domicile/domicile_event_names.h"

#include "base/no_destructor.h"

namespace blink::domicile_event_names {

const AtomicString& Shortcut() {
  static const base::NoDestructor<AtomicString> name("shortcut");
  return *name;
}

const AtomicString& Shortcutrelease() {
  static const base::NoDestructor<AtomicString> name("shortcutrelease");
  return *name;
}

const AtomicString& Gesture() {
  static const base::NoDestructor<AtomicString> name("gesture");
  return *name;
}

const AtomicString& Focusrequested() {
  static const base::NoDestructor<AtomicString> name("focusrequested");
  return *name;
}

const AtomicString& Displayschanged() {
  static const base::NoDestructor<AtomicString> name("displayschanged");
  return *name;
}

const AtomicString& Browsermemoryshort() {
  static const base::NoDestructor<AtomicString> name("browsermemoryshort");
  return *name;
}

const AtomicString& Browserprofileschanged() {
  static const base::NoDestructor<AtomicString> name("browserprofileschanged");
  return *name;
}

const AtomicString& Browserwindowschanged() {
  static const base::NoDestructor<AtomicString> name("browserwindowschanged");
  return *name;
}

const AtomicString& Castsinkschanged() {
  static const base::NoDestructor<AtomicString> name("castsinkschanged");
  return *name;
}

const AtomicString& Downloadschanged() {
  static const base::NoDestructor<AtomicString> name("downloadschanged");
  return *name;
}

const AtomicString& Pictureinpicturevideoschanged() {
  static const base::NoDestructor<AtomicString> name(
      "pictureinpicturevideoschanged");
  return *name;
}

const AtomicString& Windowschanged() {
  static const base::NoDestructor<AtomicString> name("windowschanged");
  return *name;
}

const AtomicString& Focusedwindowchanged() {
  static const base::NoDestructor<AtomicString> name("focusedwindowchanged");
  return *name;
}

const AtomicString& Clipboardchanged() {
  static const base::NoDestructor<AtomicString> name("clipboardchanged");
  return *name;
}

const AtomicString& Seatschanged() {
  static const base::NoDestructor<AtomicString> name("seatschanged");
  return *name;
}

const AtomicString& Traychanged() {
  static const base::NoDestructor<AtomicString> name("traychanged");
  return *name;
}

const AtomicString& Notificationschanged() {
  static const base::NoDestructor<AtomicString> name("notificationschanged");
  return *name;
}

const AtomicString& Extensionschanged() {
  static const base::NoDestructor<AtomicString> name("extensionschanged");
  return *name;
}

const AtomicString& Extensionpopuprequested() {
  static const base::NoDestructor<AtomicString> name("extensionpopuprequested");
  return *name;
}

const AtomicString& Extensioncommandschanged() {
  static const base::NoDestructor<AtomicString> name(
      "extensioncommandschanged");
  return *name;
}

const AtomicString& Extensioncommandpressed() {
  static const base::NoDestructor<AtomicString> name("extensioncommandpressed");
  return *name;
}

const AtomicString& Installedextensionschanged() {
  static const base::NoDestructor<AtomicString> name(
      "installedextensionschanged");
  return *name;
}

const AtomicString& Idlechanged() {
  static const base::NoDestructor<AtomicString> name("idlechanged");
  return *name;
}

const AtomicString& Lockedchanged() {
  static const base::NoDestructor<AtomicString> name("lockedchanged");
  return *name;
}

const AtomicString& Watchedpointerchanged() {
  static const base::NoDestructor<AtomicString> name("watchedpointerchanged");
  return *name;
}

const AtomicString& Themechanged() {
  static const base::NoDestructor<AtomicString> name("themechanged");
  return *name;
}

const AtomicString& Windowsthemechanged() {
  static const base::NoDestructor<AtomicString> name("windowsthemechanged");
  return *name;
}

const AtomicString& Modifierschanged() {
  static const base::NoDestructor<AtomicString> name("modifierschanged");
  return *name;
}

const AtomicString& Appearancechanged() {
  static const base::NoDestructor<AtomicString> name("appearancechanged");
  return *name;
}

const AtomicString& Shelloptionschanged() {
  static const base::NoDestructor<AtomicString> name("shelloptionschanged");
  return *name;
}

const AtomicString& System() {
  static const base::NoDestructor<AtomicString> name("system");
  return *name;
}

const AtomicString& Portalrequests() {
  static const base::NoDestructor<AtomicString> name("portalrequests");
  return *name;
}

const AtomicString& Configoverrides() {
  static const base::NoDestructor<AtomicString> name("configoverrides");
  return *name;
}

const AtomicString& Compositorreplaced() {
  static const base::NoDestructor<AtomicString> name("compositorreplaced");
  return *name;
}

const AtomicString& Shadereffectlost() {
  static const base::NoDestructor<AtomicString> name("shadereffectlost");
  return *name;
}

}  // namespace blink::domicile_event_names
