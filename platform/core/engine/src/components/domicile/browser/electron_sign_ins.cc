// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_sign_ins.h"

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <variant>

#include "base/check.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/values.h"
#include "components/domicile/common/electron_events.h"

namespace domicile {
namespace {

std::string Line(const base::DictValue& event) {
  std::string line;
  // Asks hold strings and numbers: a write failure is a bug.
  CHECK(base::JSONWriter::Write(event, &line));
  line.push_back('\n');
  return line;
}

}  // namespace

std::string ElectronLoginAsked(int ask,
                               std::optional<int> window,
                               std::string_view session,
                               const ElectronLoginAsk& login) {
  return Line(electron_wire::WriteLine(
      electron_wire::EventLogin{.ask = ask,
                                .auth_info = {.host = login.host,
                                              .is_proxy = login.is_proxy,
                                              .port = login.port,
                                              .realm = login.realm,
                                              .scheme = login.scheme},
                                .session = std::string(session),
                                .url = login.url.spec(),
                                .window = window}));
}

std::string ElectronCertificateErrorAsked(
    int ask,
    std::optional<int> window,
    std::string_view session,
    const ElectronCertificateErrorAsk& error) {
  return Line(electron_wire::WriteLine(
      electron_wire::EventCertificateError{.ask = ask,
                                           .chain = error.chain,
                                           .error = error.error,
                                           .is_main_frame = error.is_main_frame,
                                           .session = std::string(session),
                                           .url = error.url.spec(),
                                           .window = window}));
}

std::string ElectronClientCertificateAsked(
    int ask,
    std::optional<int> window,
    std::string_view session,
    const ElectronClientCertificateAsk& select) {
  return Line(
      electron_wire::WriteLine(electron_wire::EventSelectClientCertificate{
          .ask = ask,
          .chains = select.chains,
          .session = std::string(session),
          .url = select.host_and_port,
          .window = window}));
}

ElectronSignInAsks::ElectronSignInAsks() = default;

ElectronSignInAsks::~ElectronSignInAsks() {
  for (auto& entry : std::exchange(waiting_, {})) {
    Waiting& waiting = entry.second;
    if (auto* login = std::get_if<LoginAnswered>(&waiting)) {
      std::move(*login).Run(
          ElectronLoginAnswer{.action = ElectronLoginAction::kCancel});
    } else if (auto* certificate = std::get_if<CertificateAnswered>(&waiting)) {
      std::move(*certificate).Run(false);
    } else {
      std::move(std::get<ClientCertificate>(waiting).answered)
          .Run(std::nullopt);
    }
  }
}

int ElectronSignInAsks::Add(LoginAnswered answered) {
  waiting_.emplace(next_, std::move(answered));
  return next_++;
}

int ElectronSignInAsks::Add(CertificateAnswered answered) {
  waiting_.emplace(next_, std::move(answered));
  return next_++;
}

int ElectronSignInAsks::Add(ClientCertificateAnswered answered, int offered) {
  waiting_.emplace(next_, ClientCertificate{.answered = std::move(answered),
                                            .offered = offered});
  return next_++;
}

std::optional<std::string> ElectronSignInAsks::Answer(
    const ElectronSignInReply& reply) {
  const int ask = std::visit([](const auto& each) { return each.ask; }, reply);
  auto found = waiting_.find(ask);
  if (found == waiting_.end()) {
    return base::StrCat(
        {"no sign-in or certificate question is waiting for "
         "answer ",
         base::NumberToString(ask)});
  }
  Waiting waiting = std::move(found->second);
  if (auto* login = std::get_if<ElectronLoginReply>(&reply);
      login != nullptr && std::holds_alternative<LoginAnswered>(waiting)) {
    waiting_.erase(found);
    std::move(std::get<LoginAnswered>(waiting)).Run(login->answer);
    return std::nullopt;
  } else if (auto* certificate = std::get_if<ElectronCertificateReply>(&reply);
             certificate != nullptr &&
             std::holds_alternative<CertificateAnswered>(waiting)) {
    waiting_.erase(found);
    std::move(std::get<CertificateAnswered>(waiting)).Run(certificate->allow);
    return std::nullopt;
  } else if (auto* client = std::get_if<ElectronClientCertificateReply>(&reply);
             client != nullptr &&
             std::holds_alternative<ClientCertificate>(waiting)) {
    waiting_.erase(found);
    ClientCertificate& chosen = std::get<ClientCertificate>(waiting);
    if (client->certificate.has_value() &&
        *client->certificate >= chosen.offered) {
      std::move(chosen.answered).Run(std::nullopt);
      return base::StrCat({"answer ", base::NumberToString(ask),
                           " chose certificate ",
                           base::NumberToString(*client->certificate), " of ",
                           base::NumberToString(chosen.offered), " offered"});
    }
    std::move(chosen.answered).Run(client->certificate);
    return std::nullopt;
  }
  // Put back: the question still waits for its own kind of answer.
  found->second = std::move(waiting);
  return base::StrCat({"answer ", base::NumberToString(ask),
                       " is for another kind of question"});
}

}  // namespace domicile
