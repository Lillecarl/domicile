// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_session_events.h"

#include <string>
#include <string_view>
#include <utility>

#include "base/check.h"
#include "base/json/json_writer.h"
#include "base/values.h"
#include "components/domicile/common/electron_events.h"
#include "url/gurl.h"

namespace domicile {
namespace {

std::string Line(const base::DictValue& event) {
  std::string line;
  // Events hold only strings and booleans, so a write failure is a bug.
  CHECK(base::JSONWriter::Write(event, &line));
  line.push_back('\n');
  return line;
}

}  // namespace

std::string ElectronPreconnected(std::string_view session,
                                 const GURL& url,
                                 bool allow_credentials) {
  return Line(electron_wire::WriteLine(
      electron_wire::EventPreconnect{.allow_credentials = allow_credentials,
                                     .session = std::string(session),
                                     .url = url.spec()}));
}

std::string ElectronSpellcheckDictionaryInitialized(std::string_view language) {
  return Line(electron_wire::WriteLine(
      electron_wire::EventSpellcheckDictionaryInitialized{
          .language = std::string(language)}));
}

std::string ElectronGpuInfoUpdated() {
  return Line(electron_wire::WriteLine(electron_wire::EventGpuInfoUpdate{}));
}

}  // namespace domicile
