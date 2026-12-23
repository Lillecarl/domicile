// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/electron_page_call.h"

#include <string>
#include <string_view>
#include <utility>
#include <variant>

#include "base/check.h"
#include "base/strings/strcat.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "components/domicile/browser/electron_protocol.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "url/gurl.h"

namespace domicile {
namespace {

// The page call on `line`, which must be one.
ElectronPageCall CallOn(std::string_view line) {
  base::expected<ElectronRequest, ElectronRefusal> request =
      ParseElectronRequest(line);
  CHECK(request.has_value()) << request.error().why;
  return std::get<ElectronPageCall>(std::move(*request));
}

// Why the page call on `line` is refused.
std::string RefusalOf(std::string_view line) {
  base::expected<ElectronRequest, ElectronRefusal> request =
      ParseElectronRequest(line);
  CHECK(!request.has_value());
  return request.error().why;
}

TEST(ElectronPageCallTest, EachMethodTakesWhatItNeeds) {
  EXPECT_EQ(
      CallOn(R"({"type":"page_call","window":2,"call":5,)"
             R"("method":"reload_ignoring_cache"})"),
      (ElectronPageCall{
          .window = 2, .call = 5, .method = ElectronReloadIgnoringCache{}}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"remove_inserted_css","key":"k","user":false})")
                .method,
            ElectronPageMethod(ElectronRemoveInsertedCss{.key = "k"}));
  EXPECT_EQ(
      CallOn(R"({"type":"page_call","window":1,"call":1,)"
             R"("method":"execute_in_isolated_world","world":999,)"
             R"("user_gesture":true,"scripts":[{"code":"1"},)"
             R"({"code":"2","url":"app://a/b.js"}]})")
          .method,
      ElectronPageMethod(ElectronExecuteInIsolatedWorld{
          .world = kElectronPreloadWorld,
          .scripts = {{.code = "1"}, {.code = "2", .url = "app://a/b.js"}},
          .user_gesture = true}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"copy_video_frame_at","x":3,"y":4})")
                .method,
            ElectronPageMethod(ElectronCopyVideoFrameAt{.x = 3, .y = 4}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"adjust_selection","start":-1,"end":2})")
                .method,
            ElectronPageMethod(ElectronAdjustSelection{.start = -1, .end = 2}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"set_webrtc_ip_policy",)"
                   R"("policy":"disable_non_proxied_udp"})")
                .method,
            ElectronPageMethod(ElectronSetWebRtcIpPolicy{
                .policy = ElectronWebRtcIpPolicy::kDisableNonProxiedUdp}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"set_ignore_input","ignore":true})")
                .method,
            ElectronPageMethod(ElectronSetIgnoreInput{.ignore = true}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"devtools",)"
                   R"("devtools_method":"Page.captureScreenshot",)"
                   R"("params":{"format":"png"}})")
                .method,
            ElectronPageMethod(ElectronDevToolsMethod{
                .method = "Page.captureScreenshot",
                .params = base::DictValue().Set("format", "png")}));
  // session.enableNetworkEmulation, in each of the session's pages.
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"devtools",)"
                   R"("devtools_method":"Network.emulateNetworkConditions",)"
                   R"("params":{"offline":true}})")
                .method,
            ElectronPageMethod(ElectronDevToolsMethod{
                .method = "Network.emulateNetworkConditions",
                .params = base::DictValue().Set("offline", true)}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"devtools","devtools_method":"Page.navigate",)"
                   R"("params":{"url":"https://a.test/"},"debugger":true,)"
                   R"("session_id":"S"})")
                .method,
            ElectronPageMethod(ElectronDevToolsMethod{
                .method = "Page.navigate",
                .params = base::DictValue().Set("url", "https://a.test/"),
                .debugger = true,
                .session_id = "S"}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"save_video_frame_at","x":3,"y":4})")
                .method,
            ElectronPageMethod(ElectronSaveVideoFrameAt{.x = 3, .y = 4}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"set_image_animation_policy",)"
                   R"("policy":"animate_once"})")
                .method,
            ElectronPageMethod(ElectronSetImageAnimationPolicy{
                .policy = ElectronImageAnimationPolicy::kAnimateOnce}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"set_webrtc_udp_port_range",)"
                   R"("min":0,"max":0})")
                .method,
            ElectronPageMethod(ElectronSetWebRtcUdpPortRange{}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"set_webrtc_udp_port_range",)"
                   R"("min":5000,"max":5010})")
                .method,
            ElectronPageMethod(
                ElectronSetWebRtcUdpPortRange{.min = 5000, .max = 5010}));
  EXPECT_EQ(CallOn(R"({"type":"page_call","window":1,"call":1,)"
                   R"("method":"debugger_attach"})")
                .method,
            ElectronPageMethod(ElectronAttachDebugger{}));
}

TEST(ElectronPageCallTest, AMethodMissingWhatItNeedsIsRefusedAsThatCall) {
  base::expected<ElectronRequest, ElectronRefusal> request =
      ParseElectronRequest(R"({"type":"page_call","window":2,"call":5,)"
                           R"("method":"insert_css","css":"a{}"})");

  ASSERT_FALSE(request.has_value());
  EXPECT_EQ(request.error(), (ElectronRefusal{.why = "page_call: has no `user`",
                                              .window = 2,
                                              .page_call = 5}));
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"execute_in_isolated_world","world":-1,)"
                      R"("user_gesture":false,"scripts":[{"code":"1"}]})"),
            "\"world\" must be from 0 to 1048576");
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"execute_in_isolated_world","world":1,)"
                      R"("user_gesture":false,"scripts":[]})"),
            "\"scripts\" must be a list of scripts");
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"set_webrtc_ip_policy","policy":"all"})"),
            "page_call: `policy` is `all`, which names no WebRtcIpPolicy");
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"devtools",)"
                      R"("devtools_method":"Page.reload","params":{},)"
                      R"("session_id":1})"),
            "page_call: `session_id` is not a string");
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"set_image_animation_policy",)"
                      R"("policy":"spin"})"),
            "page_call: `policy` is `spin`, which names no "
            "ImageAnimationPolicy");
  for (const std::string_view range :
       {R"("min":0,"max":5)", R"("min":9,"max":5)", R"("min":1,"max":65536)"}) {
    EXPECT_EQ(
        RefusalOf(base::StrCat(
            {R"({"type":"page_call","window":1,)", R"("call":1,"method":)",
             R"("set_webrtc_udp_port_range",)", range, "}"})),
        "\"min\" and \"max\" must be ports from 1 to 65535, the "
        "least first, or both 0")
        << range;
  }
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":0,)"
                      R"("method":"reload_ignoring_cache"})"),
            "\"call\" must be a whole number from 1");
  // The app's own browser, not every window's.
  for (const std::string_view method :
       {"Browser.close", "Browser.crash", "Browser.crashGpuProcess",
        "Browser.setPermission"}) {
    EXPECT_EQ(RefusalOf(base::StrCat(
                  {R"({"type":"page_call","window":1,"call":1,)",
                   R"("method":"devtools","params":{},"devtools_method":")",
                   method, R"("})"})),
              base::StrCat({method, " would act on the desktop, not the app"}));
  }
  // One in a target's session acts on the desktop too.
  EXPECT_EQ(RefusalOf(R"({"type":"page_call","window":1,"call":1,)"
                      R"("method":"devtools","params":{},"session_id":"S",)"
                      R"("devtools_method":"Browser.close"})"),
            "Browser.close would act on the desktop, not the app");
  // These carry a message of their own.
  for (const std::string_view method :
       {"Target.sendMessageToTarget", "Target.exposeDevToolsProtocol"}) {
    EXPECT_EQ(
        RefusalOf(base::StrCat(
            {R"({"type":"page_call","window":1,"call":1,)",
             R"("method":"devtools","params":{},"devtools_method":")", method,
             R"("})"})),
        base::StrCat({method,
                      " is not supported; attach with \"flatten\" and pass a "
                      "session id"}));
  }
  for (const std::string_view method :
       {"Browser.getVersion", "Target.setAutoAttach"}) {
    EXPECT_TRUE(ParseElectronRequest(
                    base::StrCat(
                        {R"({"type":"page_call","window":1,"call":1,)",
                         R"("method":"devtools","params":{},)",
                         R"("devtools_method":")", method, R"("})"}))
                    .has_value())
        << method;
  }
  // Nothing to answer it by without its window.
  request = ParseElectronRequest(R"({"type":"page_call","call":1})");
  ASSERT_FALSE(request.has_value());
  EXPECT_FALSE(request.error().page_call.has_value());
}

TEST(ElectronPageCallTest, ResultsAndDevToolsEventsAreLines) {
  EXPECT_EQ(ElectronPageResult(2, 5, base::Value()),
            "{\"call\":5,\"result\":null,\"type\":\"page_result\","
            "\"window\":2}\n");
  EXPECT_EQ(ElectronPageResult(2, 6, base::unexpected("gone")),
            "{\"call\":6,\"error\":\"gone\",\"type\":\"page_result\","
            "\"window\":2}\n");
  EXPECT_EQ(ElectronDevToolsEvent(
                3, {.method = "Page.screencastFrame",
                    .params = base::DictValue().Set("sessionId", 1)}),
            "{\"method\":\"Page.screencastFrame\",\"params\":{\"sessionId\":1},"
            "\"type\":\"devtools_event\",\"window\":3}\n");
  EXPECT_EQ(ElectronDevToolsEvent(3, {.method = "Page.loadEventFired",
                                      .debugger = true,
                                      .session_id = "S"}),
            "{\"debugger\":true,\"method\":\"Page.loadEventFired\","
            "\"params\":{},\"session_id\":\"S\",\"type\":\"devtools_event\","
            "\"window\":3}\n");
  EXPECT_EQ(ElectronDebuggerDetached(3, "target closed"),
            "{\"reason\":\"target closed\",\"type\":\"debugger_detached\","
            "\"window\":3}\n");
}

TEST(ElectronPageCallTest, DevToolsAnswersAMethodOrSaysAnEvent) {
  auto said = ElectronDevToolsSaid(R"({"id":7,"result":{"a":1}})", false);
  ASSERT_TRUE(said.has_value());
  const auto* answer = std::get_if<ElectronDevToolsAnswer>(&*said);
  ASSERT_TRUE(answer);
  EXPECT_EQ(answer->id, 7);
  EXPECT_EQ(answer->result, base::Value(base::DictValue().Set("a", 1)));

  said = ElectronDevToolsSaid(R"({"id":8,"error":{"message":"no"}})", false);
  ASSERT_TRUE(said.has_value());
  answer = std::get_if<ElectronDevToolsAnswer>(&*said);
  ASSERT_TRUE(answer);
  EXPECT_EQ(answer->id, 8);
  EXPECT_EQ(answer->result, base::unexpected("no"));

  said = ElectronDevToolsSaid(
      R"({"method":"Page.x","params":{"a":1},"sessionId":"S"})", true);
  ASSERT_TRUE(said.has_value());
  const auto* event = std::get_if<ElectronDevToolsMessage>(&*said);
  ASSERT_TRUE(event);
  EXPECT_EQ(event->method, "Page.x");
  EXPECT_EQ(event->params, base::DictValue().Set("a", 1));
  EXPECT_TRUE(event->debugger);
  EXPECT_EQ(event->session_id, "S");
}

// DevTools nests 300 deep, and base's JSON reader 199: a deep page's DOM.
TEST(ElectronPageCallTest, ADevToolsMessageTooDeepToReadFailsItsMethod) {
  const std::string deep =
      base::StrCat({std::string(250, '['), std::string(250, ']'), "}"});

  const auto said =
      ElectronDevToolsSaid(base::StrCat({R"({"id":7,"result":)", deep}), false);

  ASSERT_TRUE(said.has_value());
  const auto* answer = std::get_if<ElectronDevToolsAnswer>(&*said);
  ASSERT_TRUE(answer);
  EXPECT_EQ(answer->id, 7);
  EXPECT_EQ(answer->result,
            base::unexpected("the DevTools answer nests too deep"));
  EXPECT_FALSE(
      ElectronDevToolsSaid(
          base::StrCat({R"({"method":"DOM.x","params":)", deep}), false)
          .has_value());
}

TEST(ElectronPageCallTest, DevToolsFollowsAPageOnlyWhereAnAppMayTakeIt) {
  for (const std::string_view url :
       {"https://a.test/", "app://a/index.html", "file:///a.html",
        "about:blank", "view-source:https://a.test/"}) {
    EXPECT_TRUE(ElectronDevToolsMayAttachTo(GURL(url), false)) << url;
  }
  for (const std::string_view url :
       {"chrome://settings", "chrome-untrusted://a/", "devtools://devtools/",
        "domicile://shell/", "view-source:chrome://settings"}) {
    EXPECT_FALSE(ElectronDevToolsMayAttachTo(GURL(url), false)) << url;
  }
  EXPECT_FALSE(ElectronDevToolsMayAttachTo(GURL("https://a.test/"), true));
}

}  // namespace
}  // namespace domicile
