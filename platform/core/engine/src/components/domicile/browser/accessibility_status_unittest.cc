// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/accessibility_status.h"

#include <string>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "dbus/message.h"
#include "testing/gtest/include/gtest/gtest.h"

namespace domicile {
namespace {

// The bus's word that `interface` changed `property` to `value`.
void Change(AccessibilityStatus& status,
            const std::string& interface,
            const std::string& property,
            bool value) {
  dbus::Signal signal("org.freedesktop.DBus.Properties", "PropertiesChanged");
  dbus::MessageWriter writer(&signal);
  writer.AppendString(interface);
  dbus::MessageWriter changed(nullptr);
  writer.OpenArray("{sv}", &changed);
  dbus::MessageWriter entry(nullptr);
  changed.OpenDictEntry(&entry);
  entry.AppendString(property);
  entry.AppendVariantOfBool(value);
  changed.CloseContainer(&entry);
  writer.CloseContainer(&changed);
  writer.AppendArrayOfStrings({});
  status.ChangedReceived(&signal);
}

class AccessibilityStatusTest : public testing::Test {
 protected:
  int told_ = 0;
  // No call is made on the proxy.
  AccessibilityStatus status_{
      /*proxy=*/nullptr,
      base::BindRepeating([](int* told) { ++*told; }, &told_)};
};

TEST_F(AccessibilityStatusTest, AScreenReaderThatStartsIsTold) {
  Change(status_, "org.a11y.Status", "IsEnabled", true);

  EXPECT_EQ(told_, 1);
}

TEST_F(AccessibilityStatusTest, AccessibilityThatGoesOffIsNotTold) {
  Change(status_, "org.a11y.Status", "IsEnabled", false);

  EXPECT_EQ(told_, 0);
}

TEST_F(AccessibilityStatusTest, AnotherInterfaceOrPropertyIsNotTold) {
  Change(status_, "org.a11y.Other", "IsEnabled", true);
  Change(status_, "org.a11y.Status", "ScreenReaderEnabled", true);

  EXPECT_EQ(told_, 0);
}

}  // namespace
}  // namespace domicile
