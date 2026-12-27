// Copyright 2026 Connor Prussin
// SPDX-License-Identifier: MIT

#include "components/domicile/browser/control_channel.h"

#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/dcheck_is_on.h"
#include "base/files/file_path.h"
#include "base/files/scoped_temp_dir.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/memory/scoped_refptr.h"
#include "base/no_destructor.h"
#include "base/run_loop.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/stringprintf.h"
#include "base/test/bind.h"
#include "base/test/task_environment.h"
#include "base/test/test_future.h"
#include "base/time/time.h"
#include "components/domicile/browser/desk_faults.h"
#include "components/domicile/browser/desk_pointer_hiding.h"
#include "components/domicile/browser/desk_serial.h"
#include "components/domicile/browser/page_drag.h"
#include "components/domicile/browser/shell_swap.h"
#include "components/domicile/browser/shortcut_registry.h"
#include "components/domicile/browser/socket_peer_unittest_util.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/base/net_errors.h"
#include "net/socket/unix_domain_server_socket_posix.h"
#include "testing/gtest/include/gtest/gtest.h"
#include "ui/base/cursor/domicile/desk_cursor_image.h"
#include "ui/base/cursor/domicile/desk_cursor_theme.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/size.h"

namespace domicile {
namespace {

// The handshake. `checked` says whether this engine is a checked build, which
// the compositor warns about.
constexpr const char* kHello =
    DCHECK_IS_ON()
        ? R"({"checked":true,"protocol_version":1,"type":"hello"})"
        : R"({"checked":false,"protocol_version":1,"type":"hello"})";

// The page's end, recording the two members the test sends and nothing else.
class FakeClient : public mojom::ControlChannelClient {
 public:
  mojo::PendingRemote<mojom::ControlChannelClient> BindRemote() {
    return receiver_.BindNewPipeAndPassRemote();
  }

  void Idle(bool idle) override {
    heard_.push_back(idle ? "idle true" : "idle false");
  }
  void Locked(bool locked) override {
    heard_.push_back(locked ? "locked true" : "locked false");
    locked_.SetValue();
  }
  void PointerMoved(const std::optional<gfx::PointF>& at) override {
    heard_.push_back(at ? "pointer " + at->ToString() : "pointer off");
    pointer_moved_.SetValue();
  }

  void AppTitled(const std::string&, const std::string&) override {}
  void AppDesktopId(const std::string&, const std::string&) override {}
  void AppAppeared(const std::string& app_id,
                   const std::string& title,
                   const std::string& desktop_id,
                   double width,
                   double height,
                   bool dialog,
                   bool client_frame,
                   mojom::WindowOwnerPtr owner,
                   const std::string& toplevel_id,
                   uint32_t frame,
                   const std::string& transient_for,
                   bool already_open,
                   uint64_t serial) override {
    serials_.push_back(serial);
    heard_.push_back(base::StringPrintf(
        "appeared %s as %s %s %s %gx%g%s%s%s%s%s%s", app_id.c_str(),
        toplevel_id.c_str(), title.c_str(), desktop_id.c_str(), width, height,
        dialog ? " dialog" : "",
        client_frame ? " client_frame" : "", Owned(owner).c_str(),
        frame ? base::StringPrintf(" frame %u", frame).c_str() : "",
        transient_for.empty() ? ""
                              : (" for " + transient_for).c_str(),
        already_open ? " already_open" : ""));
  }

  // The owner as " owner pid/uid/gid/inode", then its sandbox as
  // " sandbox engine/app/instance" with "-" for an unset one, or "" for none.
  static std::string Owned(const mojom::WindowOwnerPtr& owner) {
    if (!owner) {
      return "";
    }
    const std::string inode =
        owner->pidfd_inode ? base::NumberToString(*owner->pidfd_inode)
                           : "none";
    const std::string sandbox =
        owner->sandbox
            ? base::StringPrintf(" sandbox %s/%s/%s",
                                 owner->sandbox->engine.value_or("-").c_str(),
                                 owner->sandbox->app_id.value_or("-").c_str(),
                                 owner->sandbox->instance_id.value_or("-").c_str())
            : "";
    return base::StringPrintf(" owner %d/%u/%u/%s%s", owner->pid, owner->uid,
                              owner->gid, inode.c_str(), sandbox.c_str());
  }
  void AppResized(const std::string&, double, double) override {}
  void AppMinSize(const std::string&, double, double) override {}
  void AppMaxSize(const std::string&, double, double) override {}
  void PopupPlaced(const std::string& app_id,
                   const std::string& parent,
                   double,
                   double,
                   double,
                   double,
                   bool,
                   std::vector<mojom::AppFramePtr> frames) override {
    std::string heard = "placed " + app_id + " over " + parent;
    for (const mojom::AppFramePtr& frame : frames) {
      heard +=
          base::StringPrintf(" %s@%u", frame->app_id.c_str(), frame->frame);
    }
    heard_.push_back(heard);
  }
  void AppClosed(const std::string& app_id, uint64_t serial) override {
    serials_.push_back(serial);
    heard_.push_back("closed " + app_id);
  }
  void AppCursor(const std::string& app_id,
                 mojom::CursorShape,
                 mojom::AppCursorImagePtr image) override {
    heard_.push_back(
        image ? base::StringPrintf("cursor %s image %s at %d,%d x%d",
                                   app_id.c_str(), image->png.c_str(),
                                   image->hotspot_x, image->hotspot_y,
                                   image->scale)
              : "cursor " + app_id);
  }
  void AppPresented(const std::string& app_id) override {
    heard_.push_back("presented " + app_id);
  }
  void AppPointerConstraint(
      const std::string& app_id,
      std::optional<mojom::PointerConstraint> constraint,
      const std::optional<std::vector<gfx::RectF>>& region) override {
    const char* name = "none";
    if (constraint) {
      name =
          *constraint == mojom::PointerConstraint::kLock ? "lock" : "confine";
    }
    std::string heard = "constraint " + app_id + " " + name;
    if (region) {
      heard += " in";
      for (const gfx::RectF& box : *region) {
        heard += " " + box.ToString();
      }
    }
    heard_.push_back(heard);
  }
  void AppSuspended(const std::string& app_id, bool suspended) override {
    heard_.push_back((suspended ? "suspended " : "resumed ") + app_id);
  }
  void AppTransientFor(const std::string& app_id,
                       const std::string& transient_for) override {
    heard_.push_back(base::StringPrintf("transient %s for %s", app_id.c_str(),
                                        transient_for.c_str()));
  }
  void AppAnchored(const std::string& app_id,
                   const std::string& anchor) override {
    heard_.push_back(base::StringPrintf("anchored %s at %s", app_id.c_str(),
                                        anchor.c_str()));
  }
  void AppLaunchedFrom(const std::string& app_id,
                       const std::string& from) override {
    heard_.push_back(base::StringPrintf("launched %s from %s", app_id.c_str(),
                                        from.c_str()));
  }
  void AppUrgent(const std::string& app_id, bool urgent) override {
    heard_.push_back(base::StringPrintf("urgent %s %s", app_id.c_str(),
                                        urgent ? "true" : "false"));
  }
  void AppInhibitsShortcuts(const std::string& app_id, bool inhibits) override {
    heard_.push_back(base::StringPrintf("inhibits %s %s", app_id.c_str(),
                                        inhibits ? "true" : "false"));
  }
  void BrowserToplevelIds(
      const base::flat_map<std::string, std::string>& toplevel_ids) override {
    std::string heard = "browser toplevels";
    for (const auto& [window, toplevel_id] : toplevel_ids) {
      heard += " " + window + "=" + toplevel_id;
    }
    heard_.push_back(heard);
  }
  void ShortcutPressed(mojom::ShortcutPtr shortcut, uint64_t serial) override {
    heard_.push_back("shortcut " + base::NumberToString(shortcut->keycode) +
                     " after " + base::NumberToString(serial));
  }
  void ShortcutReleased(mojom::ShortcutPtr) override {}
  void GesturePerformed(mojom::GesturePtr, uint64_t) override {}
  void ModifierTapped(mojom::TapModifier, base::TimeDelta, uint64_t) override {}
  void Modifiers(bool, bool, bool, bool) override {}
  void Displays(std::vector<mojom::DisplayInfoPtr> displays) override {
    for (const auto& display : displays) {
      heard_.push_back(base::StringPrintf(
          "display %s hdr %s peak %u white %u", display->name.c_str(),
          display->hdr.c_str(), display->peak_luminance, display->sdr_white));
    }
  }
  void Files(const std::string&,
             const std::vector<std::string>&,
             uint32_t,
             bool) override {}
  void Clipboard(std::vector<mojom::ClipboardEntryPtr> entries) override {
    for (const auto& entry : entries) {
      heard_.push_back(base::StringPrintf("clipboard %u '%s'%s", entry->id,
                                          entry->preview.c_str(),
                                          entry->current ? " current" : ""));
    }
  }
  void Seats(std::vector<mojom::AgentSeatPtr> seats) override {
    for (const auto& seat : seats) {
      std::string pointer =
          seat->pointer ? seat->pointer->ToString() : std::string("nowhere");
      heard_.push_back(base::StringPrintf(
          "seat %s '%s' at %s in %s holds %zu took %zu asks for %s",
          seat->id.c_str(), seat->name.c_str(), pointer.c_str(),
          seat->focused ? seat->focused->c_str() : "nothing",
          seat->holds.size(), seat->taken.size(),
          seat->asking ? (seat->asking->window + " '" + seat->asking->why + "'")
                             .c_str()
                       : "nothing"));
    }
  }
  void Tray(std::vector<mojom::TrayItemPtr>) override {}
  void Notifications(std::vector<mojom::NotificationPtr> items) override {
    for (const auto& item : items) {
      heard_.push_back(base::StringPrintf("notification %u from window '%s'",
                                          item->id,
                                          item->browser_window.c_str()));
    }
  }
  void ThemeChanged(mojom::Theme) override {}
  void WindowsThemeChanged(mojom::Theme) override {}
  void AppearanceChanged(const std::optional<std::string>&,
                         bool,
                         bool) override {}
  void ShellConfig(const std::string&) override {}
  void FocusChanged(const std::string&) override {}
  void WindowKeyDelivered(const std::string& app_id) override {
    heard_.push_back("key delivered " + app_id);
  }
  void FocusRefused(const std::string& app_id) override {
    heard_.push_back("focus refused " + app_id);
  }
  void FocusRequested(const std::string&) override {}
  void System(const std::string& message) override {
    heard_.push_back("system " + message);
  }
  void CompositorReplaced() override {
    heard_.push_back("replaced");
    replaced_.SetValue();
  }
  void PortalRequests(const std::string&) override {}
  void ConfigOverrides(const std::string& message) override {
    heard_.push_back("config " + message);
  }

  std::vector<std::string> heard_;
  // The serials of the windows that appeared and closed, in order.
  std::vector<uint64_t> serials_;
  base::test::TestFuture<void> locked_;
  base::test::TestFuture<void> pointer_moved_;
  base::test::TestFuture<void> replaced_;

 private:
  mojo::Receiver<mojom::ControlChannelClient> receiver_{this};
};

class ControlChannelTest : public testing::Test {
 protected:
  void SetUp() override {
    ASSERT_TRUE(dir_.CreateUniqueTempDir());
    const std::string path = dir_.GetPath().Append("control").value();
    ASSERT_EQ(server_.BindAndListen(path, /*backlog=*/1), net::OK);

    // Self-owned, like every channel: dropping `control_` deletes it.
    new ControlChannel(path, control_.BindNewPipeAndPassReceiver(),
                       keymap_.GetRepeatingCallback<const std::string&>(),
                       base::DoNothing(),
                       base::BindLambdaForTesting(
                           [this](const std::vector<gfx::RectF>& boxes,
                                  base::OnceCallback<void(bool)> confined) {
                             confined_to_ = boxes;
                             std::move(confined).Run(true);
                           }),
                       base::DoNothing(), base::DoNothing(),
                       cursor_theme_.GetRepeatingCallback(),
                       force_dark_.GetRepeatingCallback(), Page{});

    compositor_.Accept(server_);
  }

  void TearDown() override {
    control_.reset();
    base::RunLoop().RunUntilIdle();
  }

  void Say(const std::string& lines) { compositor_.Write(lines); }
  std::string Heard() { return compositor_.ReadLine(); }

  base::test::SingleThreadTaskEnvironment task_environment_{
      base::test::TaskEnvironment::MainThreadType::IO};
  base::ScopedTempDir dir_;
  net::UnixDomainServerSocket server_{
      base::BindRepeating(
          [](const net::UnixDomainServerSocket::Credentials&) { return true; }),
      /*use_abstract_namespace=*/false};
  SocketPeer compositor_;
  mojo::Remote<mojom::ControlChannel> control_;
  base::test::TestFuture<std::string> keymap_;
  base::test::TestFuture<std::optional<ui::DeskCursorTheme>> cursor_theme_;
  base::test::TestFuture<std::vector<std::string>> force_dark_;
  std::vector<gfx::RectF> confined_to_;
  FakeClient client_;
};

// The compositor answers `hello` with the desk's state, and that answer can
// reach the browser before the page's SetClient does.
TEST_F(ControlChannelTest, ALineBeforeThePageBindsReachesItAfterInOrder) {
  // The keymap is the browser's own, so its arrival says the line before it
  // was read while no page was bound.
  Say("{\"type\":\"idle\",\"idle\":true}\n"
      "{\"type\":\"keymap\",\"keymap\":\"xkb\"}\n");
  EXPECT_EQ(keymap_.Take(), "xkb");

  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"idle true", "locked false"}));
}

// A window is announced with its first frame's size and the client's hints,
// which the shell places it by.
TEST_F(ControlChannelTest, AWindowReachesThePageWithItsSizeAndHints) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"toplevel_id\":"
      "\"t1\",\"title\":"
      "\"pinentry\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":true,\"client_frame\":true,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "appeared app-1 as t1 pinentry  400x300 dialog client_frame "
                "owner 7/1000/1000/none",
                "locked false"}));
}

// A dialog whose client named its parent before drawing is announced with it,
// so the page places it by its parent from the first sight of it.
TEST_F(ControlChannelTest, ADialogReachesThePageWithItsParent) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-2\",\"toplevel_id\":"
      "\"t2\",\"title\":null,\"desktop_id\":null,\"size\":[240.0,236.0],"
      "\"dialog\":true,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000},"
      "\"transient_for\":\"app-1\"}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "appeared app-2 as t2   240x236 dialog owner 7/1000/1000/none "
                "for app-1",
                "locked false"}));
}

// A window open before the page said hello reaches it as one open already,
// so a shell does not take it for a window that opened.
TEST_F(ControlChannelTest, AWindowHeardOfAgainReachesThePageAsOpenAlready) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"toplevel_id\":"
      "\"t1\",\"title\":null,\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000},"
      "\"already_open\":true}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "appeared app-1 as t1   400x300 owner 7/1000/1000/none "
                "already_open",
                "locked false"}));
}

// A window names its toplevel id, which a shell hands capture tools: a line
// without one is dropped.
TEST_F(ControlChannelTest, AWindowWithoutItsToplevelIdIsDropped) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"title\":"
      "\"a\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_, (std::vector<std::string>{"locked false"}));
}

// Each browser window's toplevel id reaches the page, by window id. A map
// with a value that is not a string is dropped whole.
TEST_F(ControlChannelTest, EachBrowserWindowsToplevelIdReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"browser_toplevel_ids\",\"toplevel_ids\":"
      "{\"3\":\"Xy7p\",\"7\":\"aU2i\"}}\n"
      "{\"type\":\"browser_toplevel_ids\",\"toplevel_ids\":{\"3\":4}}\n"
      "{\"type\":\"browser_toplevel_ids\",\"toplevel_ids\":{}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"browser toplevels 3=Xy7p 7=aU2i",
                                      "browser toplevels", "locked false"}));
}

// The page hears when a window reaches the screen and when the compositor
// suspends it. A line missing a field is dropped.
TEST_F(ControlChannelTest, AWindowsPresentationAndSuspensionReachThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_presented\",\"app_id\":\"app-1\"}\n"
      "{\"type\":\"app_presented\"}\n"
      "{\"type\":\"app_suspended\",\"app_id\":\"app-1\",\"suspended\":true}\n"
      "{\"type\":\"app_suspended\",\"app_id\":\"app-1\"}\n"
      "{\"type\":\"app_suspended\",\"app_id\":\"app-1\",\"suspended\":false}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"presented app-1", "suspended app-1",
                                      "resumed app-1", "locked false"}));
}

TEST_F(ControlChannelTest, AWindowReachesThePageWithItsOwner) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  // A uid past 2^31 does not fit base::Value's int.
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"toplevel_id\":"
      "\"t1\",\"title\":"
      "\"a\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,\"owner\":{\"pid\":4242,"
      "\"uid\":4294967294,\"gid\":100,\"pidfd_inode\":5021}}\n"
      "{\"type\":\"app_appeared\",\"app_id\":\"app-2\",\"toplevel_id\":"
      "\"t2\",\"title\":"
      "\"b\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,\"owner\":{\"pid\":7,"
      "\"uid\":1000,\"gid\":1000,\"pidfd_inode\":null,\"sandbox\":"
      "{\"engine\":\"org.flatpak\",\"app_id\":null,\"instance_id\":\"3\"}}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "appeared app-1 as t1 a  400x300 owner 4242/4294967294/100/5021",
                "appeared app-2 as t2 b  400x300 owner 7/1000/1000/none sandbox "
                "org.flatpak/-/3",
                "locked false"}));
}

// A move names the synced frames it shows with, and a window that appeared
// before the page names its own. A move with a malformed frame is dropped,
// not shown at frame 0.
TEST_F(ControlChannelTest, TheFramesAMoveShowsWithReachThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-2\",\"toplevel_id\":"
      "\"t2\",\"title\":"
      "\"a\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000},\"frame\":3}\n"
      "{\"type\":\"popup_placed\",\"app_id\":\"app-3\",\"parent\":"
      "\"app-2\",\"position\":[12.0,48.0],\"size\":[180.0,240.0],"
      "\"grab\":false,\"frames\":[{\"app_id\":\"app-2\",\"frame\":4},"
      "{\"app_id\":\"app-3\",\"frame\":1}]}\n"
      "{\"type\":\"popup_placed\",\"app_id\":\"app-3\",\"parent\":"
      "\"app-2\",\"position\":[12.0,48.0],\"size\":[180.0,240.0],"
      "\"grab\":false,\"frames\":[{\"app_id\":\"app-9\"}]}\n"
      "{\"type\":\"popup_placed\",\"app_id\":\"app-3\",\"parent\":"
      "\"app-2\",\"position\":[12.0,48.0],\"size\":[180.0,240.0],"
      "\"grab\":false,\"frames\":[{\"app_id\":\"app-9\",\"frame\":-1}]}\n"
      "{\"type\":\"popup_placed\",\"app_id\":\"app-3\",\"parent\":"
      "\"app-2\",\"position\":[12.0,48.0],\"size\":[180.0,240.0],"
      "\"grab\":false}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "appeared app-2 as t2 a  400x300 owner 7/1000/1000/none "
                "frame 3",
                "placed app-3 over app-2 app-2@4 app-3@1",
                "placed app-3 over app-2", "locked false"}));
}

// A null parent is a dialog no longer, not a malformed line.
TEST_F(ControlChannelTest, AWindowsParentAndUrgencyReachThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_transient_for\",\"app_id\":\"app-4\","
      "\"transient_for\":\"app-2\"}\n"
      "{\"type\":\"app_transient_for\",\"app_id\":\"app-4\","
      "\"transient_for\":null}\n"
      "{\"type\":\"app_urgent\",\"app_id\":\"app-2\",\"urgent\":true}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"transient app-4 for app-2",
                                      "transient app-4 for ",
                                      "urgent app-2 true", "locked false"}));
}

// A notification names the browser window whose page sent it, and one the
// compositor names none for is from none.
TEST_F(ControlChannelTest, ANotificationsBrowserWindowReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"notifications\",\"items\":["
      "{\"id\":3,\"app_name\":\"mail.example.com\",\"summary\":\"Ada\","
      "\"body\":\"Lunch?\",\"urgency\":\"normal\",\"actions\":[],"
      "\"clickable\":true,\"time\":1,\"browser_window\":\"7\"},"
      "{\"id\":4,\"app_name\":\"Slack\",\"summary\":\"Ada\","
      "\"body\":\"Lunch?\",\"urgency\":\"normal\",\"actions\":[],"
      "\"clickable\":true,\"time\":2}]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"notification 3 from window '7'",
                                      "notification 4 from window ''",
                                      "locked false"}));
}

// A window's page anchor reaches the page, and a null one is no anchor, not
// a malformed line.
TEST_F(ControlChannelTest, AWindowsAnchorReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_anchored\",\"app_id\":\"app-4\","
      "\"anchor\":\"bar\"}\n"
      "{\"type\":\"app_anchored\",\"app_id\":\"app-4\","
      "\"anchor\":null}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"anchored app-4 at bar",
                                      "anchored app-4 at ", "locked false"}));
}

// Where a window's launch started reaches the page, and a line naming no
// place is malformed.
TEST_F(ControlChannelTest, WhereAWindowsLaunchStartedReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_launched_from\",\"app_id\":\"app-4\","
      "\"from\":\"launcher\"}\n"
      "{\"type\":\"app_launched_from\",\"app_id\":\"app-4\"}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"launched app-4 from launcher",
                                      "locked false"}));
}

// A launch names where it started, and one from nowhere in particular sends
// no `from`, as a compositor before it expects.
TEST_F(ControlChannelTest, ALaunchNamesWhereItStarted) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->Spawn({"foot"}, "launcher");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"command":["foot"],"from":"launcher","type":"spawn"})");
  control_->Spawn({"foot"}, "");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"command":["foot"],"type":"spawn"})");
}

// A cursor a client drew reaches the page with its PNG, hotspot and scale,
// and a named one as the shape alone. One whose image is missing a part is
// dropped.
TEST_F(ControlChannelTest, ACursorAClientDrewReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_cursor\",\"app_id\":\"app-1\","
      "\"cursor\":\"default\",\"image\":{\"png\":\"iVBO\","
      "\"hotspot\":[3,4],\"scale\":2}}\n"
      "{\"type\":\"app_cursor\",\"app_id\":\"app-1\","
      "\"cursor\":\"pointer\"}\n"
      "{\"type\":\"app_cursor\",\"app_id\":\"app-1\","
      "\"cursor\":\"default\",\"image\":{\"png\":\"iVBO\"}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"cursor app-1 image iVBO at 3,4 x2",
                                      "cursor app-1", "locked false"}));
}

// A window taking and giving back a shortcuts inhibitor reaches the page,
// which lets the desktop's chords through to it meanwhile.
TEST_F(ControlChannelTest, AWindowInhibitingShortcutsReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_inhibits_shortcuts\",\"app_id\":\"app-1\","
      "\"inhibits\":true}\n"
      "{\"type\":\"app_inhibits_shortcuts\",\"app_id\":\"app-1\","
      "\"inhibits\":false}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"inhibits app-1 true",
                                      "inhibits app-1 false", "locked false"}));
}

// Each display says whether it is driven in HDR, so a shell can offer HDR
// only where a panel takes it. A state this browser has no name for, or a
// host that predates the fields, is `unsupported`.
TEST_F(ControlChannelTest, EachDisplaysHdrReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"displays\",\"displays\":["
      "{\"name\":\"lit\",\"position\":[0,0],\"size\":[1920,1080],"
      "\"scale\":1,\"hdr\":\"on\",\"peak_luminance\":1000,"
      "\"sdr_white\":203},"
      "{\"name\":\"able\",\"position\":[1920,0],\"size\":[1920,1080],"
      "\"scale\":1,\"hdr\":\"off\",\"peak_luminance\":600,"
      "\"sdr_white\":0},"
      "{\"name\":\"odd\",\"position\":[3840,0],\"size\":[1920,1080],"
      "\"scale\":1,\"hdr\":\"dolby\"},"
      "{\"name\":\"old\",\"position\":[5760,0],\"size\":[1920,1080],"
      "\"scale\":1}]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "display lit hdr on peak 1000 white 203",
                "display able hdr off peak 600 white 0",
                "display odd hdr unsupported peak 0 white 0",
                "display old hdr unsupported peak 0 white 0", "locked false"}));
}

// The browser process draws the pointer on a tty, so the theme stops there.
TEST_F(ControlChannelTest, TheDesksPointerThemeReachesTheBrowser) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();

  Say("{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor\":{\"name\":\"Amber\",\"size\":64}}"
      "\n");
  EXPECT_EQ(cursor_theme_.Take(),
            (ui::DeskCursorTheme{.name = "Amber", .size = 64}));

  // A theme with no size is refused, not drawn at some size.
  Say("{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor\":{\"name\":\"Amber\"}}\n"
      "{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor\":{\"name\":\"Base\",\"size\":24}}"
      "\n");
  EXPECT_EQ(cursor_theme_.Take(),
            (ui::DeskCursorTheme{.name = "Base", .size = 24}));

  Say("{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false}\n");
  EXPECT_EQ(cursor_theme_.Take(), std::nullopt);
}

// The browser process hides the pointer, so the settings stop there. Settings
// that cannot be read are refused, and none never hide it.
TEST_F(ControlChannelTest, WhenToHideThePointerReachesTheBrowser) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  base::test::TestFuture<PointerHidingSettings> hiding;
  const DeskPointerHiding::ListenerId listener =
      DeskPointerHiding::Get().AddListener(
          hiding.GetRepeatingCallback<const PointerHidingSettings&>());

  Say("{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor_hiding\":{\"after_ms\":0,"
      "\"when_typing\":true}}\n"
      "{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor_hiding\":{\"after_ms\":1000}}\n"
      "{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false,\"cursor_hiding\":{\"after_ms\":1000,"
      "\"when_typing\":true}}\n");
  EXPECT_EQ(hiding.Take(), (PointerHidingSettings{.after = base::Seconds(1),
                                                  .when_typing = true}));
  // Each appearance names its pointer theme too; take it so the next can.
  EXPECT_EQ(cursor_theme_.Take(), std::nullopt);

  Say("{\"type\":\"appearance\",\"high_contrast\":false,"
      "\"reduced_motion\":false}\n");
  EXPECT_EQ(hiding.Take(), PointerHidingSettings());
  EXPECT_EQ(cursor_theme_.Take(), std::nullopt);
  DeskPointerHiding::Get().RemoveListener(listener);
}

// The sites to draw dark are for this process, so they reach it before the
// page has a client. One whose sites are not strings is dropped.
TEST_F(ControlChannelTest, TheSitesToForceDarkReachTheBrowser) {
  Say("{\"type\":\"force_dark\",\"sites\":[1]}\n"
      "{\"type\":\"force_dark\",\"sites\":[\"mail.google.com\"]}\n");

  EXPECT_EQ(force_dark_.Take(),
            (std::vector<std::string>{"mail.google.com"}));
}

// How to check spelling is this process's too. One whose languages are not
// strings is dropped.
TEST_F(ControlChannelTest, SpellCheckingReachesTheBrowser) {
  base::test::TestFuture<SpellcheckSettings> heard;
  SetSpellcheckSink(heard.GetRepeatingCallback<const SpellcheckSettings&>());

  Say("{\"type\":\"spellcheck\",\"enabled\":true,\"languages\":[1]}\n"
      "{\"type\":\"spellcheck\",\"enabled\":false,"
      "\"languages\":[\"de-DE\"]}\n");

  EXPECT_EQ(heard.Take(),
            (SpellcheckSettings{.enabled = false, .languages = {"de-DE"}}));
  SetSpellcheckSink(SpellcheckSink());
}

// The desk's browser profiles are this process's too, and reach it with the
// page whose channel heard them. Ones that name a profile they do not list are
// dropped.
TEST_F(ControlChannelTest, TheBrowserProfilesReachTheBrowserWithThePage) {
  base::test::TestFuture<Page, BrowserProfiles> heard;
  SetBrowserProfilesSink(
      heard.GetRepeatingCallback<const Page&, const BrowserProfiles&>());

  Say("{\"type\":\"browser_profiles\",\"profiles\":[{\"id\":\"default\","
      "\"name\":\"Personal\",\"color\":\"#0d9488\",\"private\":false,"
      "\"protections\":{\"block_ads_and_trackers\":\"standard\","
      "\"block_third_party_cookies\":true,"
      "\"global_privacy_control\":true,\"hide_local_ip_address\":true,"
      "\"remove_tracking_from_links\":true,\"hide_device_details\":true,"
      "\"hide_cookie_banners\":true,\"block_popups\":true}}],"
      "\"default_profile\":\"work\",\"default_private_profile\":\"work\","
      "\"block_lists\":[],\"block_rules\":[],\"cookie_banner_lists\":[],"
      "\"scriptlet_resources\":null,\"block_in_electron_apps\":false,"
      "\"sites\":{}}\n"
      "{\"type\":\"browser_profiles\",\"profiles\":[{\"id\":\"default\","
      "\"name\":\"Personal\",\"color\":\"#0d9488\",\"private\":false,"
      "\"protections\":{\"block_ads_and_trackers\":\"standard\","
      "\"block_third_party_cookies\":true,"
      "\"global_privacy_control\":true,\"hide_local_ip_address\":true,"
      "\"remove_tracking_from_links\":true,\"hide_device_details\":true,"
      "\"hide_cookie_banners\":true,\"block_popups\":true}},"
      "{\"id\":\"private\",\"name\":\"Private\",\"color\":\"#a78bfa\","
      "\"private\":true,"
      "\"protections\":{\"block_ads_and_trackers\":\"standard\","
      "\"block_third_party_cookies\":true,"
      "\"global_privacy_control\":true,\"hide_local_ip_address\":true,"
      "\"remove_tracking_from_links\":true,\"hide_device_details\":true,"
      "\"hide_cookie_banners\":true,\"block_popups\":true}},"
      "{\"id\":\"work\",\"name\":\"Work\","
      "\"color\":\"#2563eb\",\"private\":false,"
      "\"extensions\":[\"aeblfdkhhhdcdjpifhhbdiojplfjncoa\"],"
      "\"protections\":{\"block_ads_and_trackers\":\"standard\","
      "\"block_third_party_cookies\":true,"
      "\"global_privacy_control\":true,\"hide_local_ip_address\":true,"
      "\"remove_tracking_from_links\":true,\"hide_device_details\":true,"
      "\"hide_cookie_banners\":true,\"block_popups\":true}}],"
      "\"default_profile\":\"default\",\"default_private_profile\":"
      "\"private\",\"block_lists\":[],\"block_rules\":[],"
      "\"cookie_banner_lists\":[],\"scriptlet_resources\":null,"
      "\"block_in_electron_apps\":false,"
      "\"sites\":{\"github.com/acme\":\"work\"}}\n");

  const auto [page, profiles] = heard.Take();
  EXPECT_EQ(page, Page{});
  EXPECT_EQ(profiles.default_profile, "default");
  EXPECT_EQ(profiles.default_private_profile, "private");
  ASSERT_NE(profiles.Find("work"), nullptr);
  EXPECT_EQ(profiles.Find("work")->extensions,
            (std::vector<std::string>{"aeblfdkhhhdcdjpifhhbdiojplfjncoa"}));
  EXPECT_EQ(profiles.sites,
            (std::map<std::string, std::string>{{"github.com/acme", "work"}}));
  SetBrowserProfilesSink(BrowserProfilesSink());
}

// The shell page's focus owner hears the lock with the page it came for, so
// it can take the keys from a browser window's page before one hears the
// passphrase.
TEST_F(ControlChannelTest, TheLockReachesTheBrowserWithThePage) {
  base::test::TestFuture<Page, bool> heard;
  SetDeskLockedSink(heard.GetRepeatingCallback<const Page&, bool>());
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();

  Say("{\"type\":\"locked\",\"locked\":true}\n");

  const auto [page, locked] = heard.Take();
  EXPECT_EQ(page, Page{});
  EXPECT_TRUE(locked);
  EXPECT_TRUE(client_.locked_.Wait());
  SetDeskLockedSink(DeskLockedSink());
}

// The desk's focus owner holds which window has the keys, in the browser, so
// it hears every word that moves them: the shell's own asks, the compositor's
// moves, an inhibitor, and a window closing, with the frame whose channel
// heard it.
TEST_F(ControlChannelTest, WhatMovesTheKeysReachesTheBrowserWithThePage) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page& page, const DeskFocusLine& line) {
        EXPECT_EQ(page, Page{});
        heard.push_back(line);
      }));
  control_->SetClient(client_.BindRemote());
  control_->FocusApp("app-1", 3);
  control_->FocusChrome(5);
  control_.FlushForTesting();

  Say("{\"type\":\"focus_changed\",\"app_id\":\"app-2\"}\n"
      "{\"type\":\"focus_changed\"}\n"
      "{\"type\":\"app_inhibits_shortcuts\",\"app_id\":\"app-2\","
      "\"inhibits\":true}\n"
      "{\"type\":\"app_closed\",\"app_id\":\"app-2\"}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  using Kind = DeskFocusLine::Kind;
  ASSERT_EQ(client_.serials_.size(), 1u);
  EXPECT_EQ(heard,
            (std::vector<DeskFocusLine>{
                {.kind = Kind::kRequested, .window = "app-1", .serial = 3},
                {.kind = Kind::kRequested, .serial = 5},
                {.kind = Kind::kCompositorFocused, .window = "app-2"},
                {.kind = Kind::kCompositorFocused},
                {.kind = Kind::kInhibits, .window = "app-2", .inhibits = true},
                {.kind = Kind::kClosed, .window = "app-2"},
                {.kind = Kind::kShellEvent, .serial = client_.serials_[0]},
            }));
  SetDeskFocusSink(DeskFocusSink());
}

// A window that opens or closes is an input the page may answer by asking for
// the keys: it reaches the page numbered, and the owner holds the keys after
// it. One heard of again on hello is none.
TEST_F(ControlChannelTest, AWindowThatOpensOrClosesIsAnEventForTheKeys) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page&, const DeskFocusLine& line) { heard.push_back(line); }));
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"toplevel_id\":"
      "\"t1\",\"title\":null,\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000},"
      "\"already_open\":true}\n"
      "{\"type\":\"app_appeared\",\"app_id\":\"app-2\",\"toplevel_id\":"
      "\"t2\",\"title\":null,\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000}}\n"
      "{\"type\":\"app_closed\",\"app_id\":\"app-1\"}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  ASSERT_EQ(client_.serials_.size(), 3u);
  EXPECT_EQ(client_.serials_[0], 0u);
  EXPECT_NE(client_.serials_[1], 0u);
  EXPECT_GT(client_.serials_[2], client_.serials_[1]);
  using Kind = DeskFocusLine::Kind;
  EXPECT_EQ(heard,
            (std::vector<DeskFocusLine>{
                {.kind = Kind::kShellEvent, .serial = client_.serials_[1]},
                {.kind = Kind::kClosed, .window = "app-1"},
                {.kind = Kind::kShellEvent, .serial = client_.serials_[2]},
            }));
  SetDeskFocusSink(DeskFocusSink());
}

// The page says it handled an event, after the asks it made for it.
TEST_F(ControlChannelTest, ThePageSaysItHandledAnEventAfterItsAsks) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page&, const DeskFocusLine& line) { heard.push_back(line); }));
  control_->SetClient(client_.BindRemote());
  control_->FocusApp("app-1", 12);
  control_->EventHandled(12);
  control_.FlushForTesting();

  using Kind = DeskFocusLine::Kind;
  EXPECT_EQ(heard,
            (std::vector<DeskFocusLine>{
                {.kind = Kind::kRequested, .window = "app-1", .serial = 12},
                {.kind = Kind::kEventHandled, .serial = 12},
            }));
  SetDeskFocusSink(DeskFocusSink());
}

// A chord no page hears is handled at once, so the keys after it go.
TEST_F(ControlChannelTest, AChordNoPageHearsIsHandled) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page&, const DeskFocusLine& line) { heard.push_back(line); }));
  control_->GrabShortcut(mojom::Shortcut::New(30, false, true, false, false),
                         /*while_inhibited=*/false);
  control_.FlushForTesting();

  DeskSerial::Set(9);
  ASSERT_TRUE(ShortcutRegistry::Get().Press(
      Chord{.keycode = 30, .ctrl = true}, Page{}));
  base::RunLoop().RunUntilIdle();

  using Kind = DeskFocusLine::Kind;
  ASSERT_FALSE(heard.empty());
  EXPECT_EQ(heard.back(),
            (DeskFocusLine{.kind = Kind::kEventHandled, .serial = 9}));
  DeskSerial::Set(0);
  SetDeskFocusSink(DeskFocusSink());
}

// The owner hears of a claimed chord while the key goes, before the key after
// it can: it holds that key for the page's answer.
TEST_F(ControlChannelTest, AClaimedChordReachesTheOwnerBeforePressReturns) {
  control_->SetClient(client_.BindRemote());
  control_->GrabShortcut(mojom::Shortcut::New(30, false, true, false, false),
                         /*while_inhibited=*/false);
  control_.FlushForTesting();

  std::vector<Page> claimed;
  ShortcutRegistry::Get().SetClaimedSink(base::BindLambdaForTesting(
      [&](const Page& page) { claimed.push_back(page); }));
  ASSERT_TRUE(ShortcutRegistry::Get().Press(
      Chord{.keycode = 30, .ctrl = true}, Page{}));
  EXPECT_EQ(claimed, (std::vector<Page>{Page{}}));
  ASSERT_FALSE(ShortcutRegistry::Get().Press(Chord{.keycode = 31}, Page{}));
  EXPECT_EQ(claimed.size(), 1u);
  ShortcutRegistry::Get().SetClaimedSink(ShortcutRegistry::ClaimedSink());
  base::RunLoop().RunUntilIdle();
}

// The owner decides the shell's asks for the keyboard by the input they
// follow, and sends what it grants itself: the channel sends none of them.
TEST_F(ControlChannelTest, TheShellsAskForTheKeysGoesToTheOwnerOnly) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page&, const DeskFocusLine& line) { heard.push_back(line); }));
  control_->SetClient(client_.BindRemote());
  control_->FocusApp("app-1", 7);
  control_->FocusChrome(8);
  control_->SyncFrames();
  control_.FlushForTesting();

  EXPECT_EQ(Heard(), kHello);
  EXPECT_EQ(Heard(), R"({"type":"sync_frames"})");
  EXPECT_EQ(heard.size(), 2u);
  SetDeskFocusSink(DeskFocusSink());
}

// With no owner to decide, the shell's ask reaches the compositor as it is.
TEST_F(ControlChannelTest, WithNoOwnerTheShellsAskReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_->FocusApp("app-1", 7);
  control_->FocusChrome(8);
  control_.FlushForTesting();

  EXPECT_EQ(Heard(), kHello);
  EXPECT_EQ(Heard(), R"({"app_id":"app-1","type":"focus_app"})");
  EXPECT_EQ(Heard(), R"({"type":"focus_chrome"})");
}

// An ask the owner refused reaches the page, which hears that the keyboard
// did not move.
TEST_F(ControlChannelTest, ARefusedAskReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();

  ControlChannel* channel = ControlChannel::ForPage(Page{});
  ASSERT_NE(channel, nullptr);
  channel->TellFocusRefused("app-1");
  channel->TellFocusRefused("");
  base::RunLoop().RunUntilIdle();

  EXPECT_EQ(client_.heard_, (std::vector<std::string>{"focus refused app-1",
                                                      "focus refused "}));
}

// A chord the browser matched reaches the page with the serial of the newest
// input when it matched, not when the page hears it: a press numbered in
// between must not count as one the page handled before its next ask.
TEST_F(ControlChannelTest, AChordReachesThePageWithTheSerialItWasMatchedAt) {
  control_->SetClient(client_.BindRemote());
  control_->GrabShortcut(mojom::Shortcut::New(30, false, true, false, false),
                         /*while_inhibited=*/false);
  control_.FlushForTesting();

  DeskSerial::Set(9);
  ASSERT_TRUE(ShortcutRegistry::Get().Press(
      Chord{.keycode = 30, .ctrl = true}, Page{}));
  DeskSerial::Set(10);
  base::RunLoop().RunUntilIdle();

  EXPECT_EQ(client_.heard_, (std::vector<std::string>{"shortcut 30 after 9"}));
  DeskSerial::Set(0);
}

// The owner sends a window's keys and focus from the browser, through the
// channel of the page it owns, so they reach the compositor in input order.
TEST_F(ControlChannelTest, ThePagesChannelIsFoundByItsPage) {
  ASSERT_NE(ControlChannel::ForPage(Page{}), nullptr);
  EXPECT_EQ(ControlChannel::ForPage(Page{.process = 1, .frame = 2}), nullptr);
  control_.reset();
  base::RunLoop().RunUntilIdle();
  EXPECT_EQ(ControlChannel::ForPage(Page{}), nullptr);
}

// The owner decided the focus it sends, so it does not hear it back as the
// shell's ask.
TEST_F(ControlChannelTest, TheOwnersFocusReachesTheCompositorOnly) {
  std::vector<DeskFocusLine> heard;
  SetDeskFocusSink(base::BindLambdaForTesting(
      [&](const Page&, const DeskFocusLine& line) { heard.push_back(line); }));
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  ControlChannel* channel = ControlChannel::ForPage(Page{});
  ASSERT_NE(channel, nullptr);
  channel->SendFocus("app-1");
  channel->SendKey("app-1", 30, true);
  channel->SendFocus("");

  EXPECT_EQ(Heard(), R"({"app_id":"app-1","type":"focus_app"})");
  EXPECT_EQ(Heard(), R"({"app_id":"app-1","keycode":30,"pressed":true,"type":"key"})");
  EXPECT_EQ(Heard(), R"({"type":"focus_chrome"})");
  EXPECT_TRUE(heard.empty());
  SetDeskFocusSink(DeskFocusSink());
}

// A key that waits for a mark reaches the compositor after the pointer input
// the page sent before it said the mark, and so does every send behind it.
TEST_F(ControlChannelTest, AKeyWaitsForTheMarkOfThePointerInputBeforeIt) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  ControlChannel::QueueFromOwner(
      Page{}, 1, base::BindOnce([](ControlChannel* channel) {
        channel->SendKey("app-1", 30, true);
      }));
  ControlChannel::QueueFromOwner(
      Page{}, 0, base::BindOnce([](ControlChannel* channel) {
        channel->SendFocus("");
      }));
  ControlChannel::TakeOwnerSends(Page{});
  control_->PointerButton("app-1", 272, false);
  control_->InputMark(1);
  control_.FlushForTesting();

  EXPECT_EQ(Heard(),
            R"({"app_id":"app-1","button":272,"pressed":false,)"
            R"("type":"pointer_button"})");
  EXPECT_EQ(Heard(),
            R"({"app_id":"app-1","keycode":30,"pressed":true,"type":"key"})");
  EXPECT_EQ(Heard(), R"({"type":"focus_chrome"})");
}

// A page that never says its mark holds the keys for a second only.
TEST_F(ControlChannelTest, AKeyWhoseMarkNeverComesGoesInTime) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  ControlChannel::QueueFromOwner(
      Page{}, 7, base::BindOnce([](ControlChannel* channel) {
        channel->SendKey("app-1", 30, true);
      }));
  ControlChannel::TakeOwnerSends(Page{});
  EXPECT_EQ(Heard(),
            R"({"app_id":"app-1","keycode":30,"pressed":true,"type":"key"})");
}

// The page's messages run as they arrive, ahead of a task posted before them:
// a key the owner queued before the release reached the page goes before the
// release the page forwards, though the task that would take it has not run.
TEST_F(ControlChannelTest, AQueuedKeyGoesBeforeThePagesNextMessage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  ControlChannel::QueueFromOwner(
      Page{}, 0, base::BindOnce([](ControlChannel* channel) {
        channel->SendKey("app-1", 30, false);
      }));
  control_->PointerButton("app-1", 272, false);
  control_.FlushForTesting();

  EXPECT_EQ(Heard(),
            R"({"app_id":"app-1","keycode":30,"pressed":false,"type":"key"})");
  EXPECT_EQ(Heard(),
            R"({"app_id":"app-1","button":272,"pressed":false,)"
            R"("type":"pointer_button"})");
}

// The owner sends a window's keys from the browser, so the page hears from it
// that the window got one: `domicile-key-delivered` on the window's `<app>`.
TEST_F(ControlChannelTest, AKeyTheOwnerDeliveredReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();

  ControlChannel* channel = ControlChannel::ForPage(Page{});
  ASSERT_NE(channel, nullptr);
  channel->TellKeyDelivered("app-1");
  base::RunLoop().RunUntilIdle();

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"key delivered app-1"}));
}

// A compositor that exits takes its windows and the page's system calls with
// it. The page hears each window close and each call end, then dials the next
// compositor and hears that it changed. See "A compositor restart" in
// docs/architecture/ENGINE-FORK.md.
TEST_F(ControlChannelTest, ACompositorThatHangsUpEndsWhatItHadAndIsReplaced) {
  control_->SetClient(client_.BindRemote());
  control_->CallSystem(3, R"({"call":"watch","path":"/tmp"})");
  control_->CallSystem(4, R"({"call":"stat","path":"/tmp"})");
  control_->CallSystem(5, R"({"call":"stat","path":"/"})");
  // Driving call 3 is not a new call.
  control_->CallSystem(3, R"({"call":"unwatch"})");
  control_.FlushForTesting();
  Say("{\"type\":\"app_appeared\",\"app_id\":\"app-1\",\"toplevel_id\":"
      "\"t1\",\"title\":"
      "\"a\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000}}\n"
      "{\"type\":\"app_appeared\",\"app_id\":\"app-2\",\"toplevel_id\":"
      "\"t2\",\"title\":"
      "\"b\",\"desktop_id\":null,\"size\":[400.0,300.0],"
      "\"dialog\":false,\"client_frame\":false,"
      "\"owner\":{\"pid\":7,\"uid\":1000,\"gid\":1000}}\n"
      "{\"type\":\"app_closed\",\"app_id\":\"app-2\"}\n"
      "{\"type\":\"system_reply\",\"id\":3,\"reply\":"
      "{\"kind\":\"started\"}}\n"
      "{\"type\":\"system_reply\",\"id\":5,\"reply\":{\"kind\":"
      "\"stat\",\"file_type\":\"directory\",\"size\":0}}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());
  client_.heard_.clear();

  compositor_.HangUp();
  compositor_.Accept(server_);

  EXPECT_EQ(Heard(), kHello);
  EXPECT_TRUE(client_.replaced_.Wait());
  EXPECT_EQ(
      client_.heard_,
      (std::vector<std::string>{
          "system "
          R"({"end":{"error":{"kind":"compositor_gone","message":"the )"
          R"(compositor exited"},"kind":"failed"},"id":3,"type":"system_end"})",
          "system "
          R"({"id":4,"reply":{"error":{"kind":"compositor_gone","message":)"
          R"("the compositor exited"},"kind":"failed"},"type":"system_reply"})",
          "closed app-1", "replaced"}));
}

// What the page says while no compositor is up reaches the next one, after
// its hello.
TEST_F(ControlChannelTest, APageLineWithNoCompositorUpReachesTheNextOne) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  compositor_.HangUp();
  control_->FocusChrome(0);
  control_.FlushForTesting();
  compositor_.Accept(server_);

  EXPECT_EQ(Heard(), kHello);
  EXPECT_EQ(Heard(), R"({"type":"focus_chrome"})");
}

// Whether the shell's module ran goes to the `load_shell` waiting on it, and
// never to the compositor.
TEST_F(ControlChannelTest, WhetherTheShellRanReachesTheBrowserOnly) {
  // The process-wide reports keep their listeners for good, so this one's
  // record does too, and they listen once however often this runs.
  static base::NoDestructor<std::vector<ShellOutcome>> heard;
  [[maybe_unused]] static const bool listening = [] {
    ShellReports::Get().Listen(base::BindRepeating(
        [](const std::string& serial, const ShellOutcome& ran) {
          EXPECT_EQ(serial, "7");
          heard->push_back(ran);
        }));
    return true;
  }();
  heard->clear();
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  control_->ShellFailed("7", "the shell's Shell threw: TypeError");
  control_->ShellRan("7");
  control_->FocusChrome(0);
  control_.FlushForTesting();

  EXPECT_EQ(*heard,
            (std::vector<ShellOutcome>{"the shell's Shell threw: TypeError",
                                       std::nullopt}));
  EXPECT_EQ(Heard(), R"({"type":"focus_chrome"})");
}

// The compositor's casts draw the pointer on screen, which only the browser
// has. A compositor that connects later hears it as it is, after `hello`.
TEST_F(ControlChannelTest, ThePointerOnScreenReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  ui::DeskCursorImage hand;
  hand.size = gfx::Size(1, 1);
  hand.hotspot = gfx::Point(0, 0);
  hand.scale = 2;
  hand.bgra = {1, 2, 3, 255};
  ui::DeskCursorImageSource::Get().Set(hand);
  EXPECT_EQ(Heard(),
            R"({"image":{"bgra":"AQID/w==","hotspot":[0,0],"scale":2.0,)"
            R"("size":[1,1]},"type":"desk_cursor"})");

  ui::DeskCursorImageSource::Get().Set(ui::DeskCursorImage());
  EXPECT_EQ(Heard(), R"({"type":"desk_cursor"})");

  compositor_.HangUp();
  compositor_.Accept(server_);
  EXPECT_EQ(Heard(), kHello);
  EXPECT_EQ(Heard(), R"({"type":"desk_cursor"})");

  ui::DeskCursorImageSource::Get().ResetForTesting();
}

TEST_F(ControlChannelTest, ScrollSourcesAndAxisStopsReachTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  for (const auto& [source, name] :
       {std::pair(mojom::PointerAxisSource::kWheel, "wheel"),
        std::pair(mojom::PointerAxisSource::kFinger, "finger"),
        std::pair(mojom::PointerAxisSource::kContinuous, "continuous"),
        std::pair(mojom::PointerAxisSource::kWheelTilt, "wheel_tilt")}) {
    control_->PointerAxis("app", 0, 4.5, 0, 0, source, true, false);
    control_.FlushForTesting();
    const auto frame =
        base::JSONReader::ReadDict(Heard(), base::JSON_PARSE_RFC);
    ASSERT_TRUE(frame);
    ASSERT_TRUE(frame->FindString("source"));
    EXPECT_EQ(*frame->FindString("source"), name);
    EXPECT_EQ(frame->FindBool("stop_x"), true);
    EXPECT_EQ(frame->FindBool("stop_y"), false);
    EXPECT_EQ(frame->FindDouble("dy"), 4.5);
    EXPECT_EQ(frame->FindInt("v120_y"), 0);
  }
}

// A key says which modifiers are held where the compositor may not know, and
// says nothing of them otherwise.
TEST_F(ControlChannelTest, AKeysModifiersReachTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  ControlChannel* channel = ControlChannel::ForPage(Page{});
  ASSERT_NE(channel, nullptr);
  channel->SendKey("app-1", 30, true,
                   mojom::KeyModifiers::New(/*alt=*/false, /*alt_gr=*/false,
                                            /*caps_lock=*/true, /*ctrl=*/false,
                                            /*logo=*/false, /*num_lock=*/true,
                                            /*shift=*/true));
  EXPECT_EQ(Heard(),
            "{\"app_id\":\"app-1\",\"keycode\":30,\"modifiers\":{"
            "\"alt\":false,\"alt_gr\":false,\"caps_lock\":true,"
            "\"ctrl\":false,\"logo\":false,\"num_lock\":true,"
            "\"shift\":true},\"pressed\":true,\"type\":\"key\"}");

  channel->SendKey("app-1", 30, false, nullptr);
  EXPECT_EQ(Heard(),
            "{\"app_id\":\"app-1\",\"keycode\":30,\"pressed\":false,"
            "\"type\":\"key\"}");
}

// A hand's relative motion reaches the compositor as its deltas, accelerated
// and not.
TEST_F(ControlChannelTest, RelativeMotionReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->PointerRelative("app", 3.5, -2, 1.25, -0.5);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app","dx":3.5,"dx_unaccel":1.25,"dy":-2.0,)"
                     R"("dy_unaccel":-0.5,"type":"pointer_relative"})");
}

// A page confining the pointer stops in the browser, which draws the pointer,
// and hears whether the platform holds it.
TEST_F(ControlChannelTest, ConfiningThePointerStopsInTheBrowser) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  base::test::TestFuture<bool> confined;
  control_->ConfinePointer({gfx::RectF(10, 20, 300, 200)},
                           confined.GetCallback());
  EXPECT_TRUE(confined.Get());
  ASSERT_EQ(confined_to_.size(), 1u);
  EXPECT_EQ(confined_to_[0].x(), 10);
  EXPECT_EQ(confined_to_[0].y(), 20);
  EXPECT_EQ(confined_to_[0].width(), 300);
  EXPECT_EQ(confined_to_[0].height(), 200);
}

// A page asking where the pointer is hears the browser's answer, and nothing
// reaches the compositor.
TEST_F(ControlChannelTest, WhereThePointerIsComesFromTheBrowser) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  DeskPointer::Get().MovedTo({.at = gfx::PointF(12.5, 40)});
  EXPECT_EQ(Heard(), R"({"at":[12.5,40.0],"type":"desk_pointer"})");

  base::test::TestFuture<const std::optional<gfx::PointF>&> on;
  control_->PointerPosition(on.GetCallback());
  EXPECT_EQ(on.Get(), gfx::PointF(12.5, 40));

  DeskPointer::Get().MovedTo({});
  EXPECT_EQ(Heard(), R"({"type":"desk_pointer"})");
  base::test::TestFuture<const std::optional<gfx::PointF>&> off;
  control_->PointerPosition(off.GetCallback());
  EXPECT_EQ(off.Get(), std::nullopt);
}

// A page hears the pointer's moves only while it watches them, and hears where
// the pointer is as soon as it starts.
TEST_F(ControlChannelTest, APageHearsThePointerOnlyWhileItWatches) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  DeskPointer::Get().MovedTo({.at = gfx::PointF(1, 2)});
  EXPECT_EQ(Heard(), R"({"at":[1.0,2.0],"type":"desk_pointer"})");

  control_->WatchPointer(true);
  EXPECT_TRUE(client_.pointer_moved_.WaitAndClear());
  DeskPointer::Get().MovedTo({.at = gfx::PointF(3, 4)});
  EXPECT_TRUE(client_.pointer_moved_.WaitAndClear());
  EXPECT_EQ(Heard(), R"({"at":[3.0,4.0],"type":"desk_pointer"})");

  // The moves while it does not watch would arrive before the answer to
  // watching again, which comes down the same pipe.
  control_->WatchPointer(false);
  DeskPointer::Get().MovedTo({.at = gfx::PointF(5, 6)});
  EXPECT_EQ(Heard(), R"({"at":[5.0,6.0],"type":"desk_pointer"})");
  DeskPointer::Get().MovedTo({});
  EXPECT_EQ(Heard(), R"({"type":"desk_pointer"})");
  control_->WatchPointer(true);
  EXPECT_TRUE(client_.pointer_moved_.WaitAndClear());
  control_->WatchPointer(false);

  EXPECT_EQ(client_.heard_, (std::vector<std::string>{
                                "pointer 1,2", "pointer 3,4", "pointer off"}));
}

// A window's ask to lock or confine the pointer reaches the page, `null`
// withdraws it, and a kind this engine does not know is dropped.
TEST_F(ControlChannelTest, APointerConstraintReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":\"lock\"}\n"
      "{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":\"wiggle\"}\n"
      "{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":\"confine\"}\n"
      "{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":null}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"constraint game lock",
                                      "constraint game confine",
                                      "constraint game none", "locked false"}));
}

// A confinement's region reaches the page as boxes, and a box that is not one
// drops the message.
TEST_F(ControlChannelTest, APointerRegionReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":\"confine\",\"region\":[{\"x\":10,\"y\":20,"
      "\"width\":300,\"height\":200},{\"x\":0,\"y\":220,\"width\":40,"
      "\"height\":10}]}\n"
      "{\"type\":\"app_pointer_constraint\",\"app_id\":\"game\","
      "\"constraint\":\"confine\",\"region\":[{\"x\":10}]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "constraint game confine in 10,20 300x200 0,220 40x10",
                "locked false"}));
}

// Which clipboard row is current reaches the page, and a list with a row that
// does not say is dropped whole: it is a compositor bug, not a newer one.
TEST_F(ControlChannelTest, TheCurrentClipboardRowReachesThePage) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"clipboard\",\"entries\":["
      "{\"id\":3,\"image\":false,\"preview\":\"now\",\"current\":true},"
      "{\"id\":2,\"image\":false,\"preview\":\"before\",\"current\":false}]}\n"
      "{\"type\":\"clipboard\",\"entries\":["
      "{\"id\":1,\"image\":false,\"preview\":\"unsaid\"}]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{"clipboard 3 'now' current",
                                      "clipboard 2 'before'", "locked false"}));
}

// An agent's seat reaches the page, and what each seat holds reaches the
// browser. A list with a seat with no id is dropped whole.
TEST_F(ControlChannelTest, AnAgentsSeatReachesThePage) {
  base::test::TestFuture<AgentHolds, AgentInputTell> holds;
  SetAgentHoldsSink(holds.GetRepeatingCallback());
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"seats\",\"seats\":["
      "{\"id\":\"agent-3\",\"name\":\"Claude Code\",\"pointer\":[1100.5,"
      "240],\"focused\":\"app-2\",\"holds\":[\"app-2\",\"app-4\"],"
      "\"taken\":[\"app-5\"],\"asking\":{\"window\":\"app-5\",\"why\":"
      "\"To fill it in.\"}},"
      "{\"id\":\"agent-4\",\"name\":\"Codex\",\"holds\":[],\"taken\":[]}]}\n"
      "{\"type\":\"seats\",\"seats\":["
      "{\"name\":\"nobody\",\"holds\":[],\"taken\":[]}]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                "seat agent-3 'Claude Code' at 1100.5,240 in app-2 holds 2 "
                "took 1 asks for app-5 'To fill it in.'",
                "seat agent-4 'Codex' at nowhere in nothing holds 0 took 0 "
                "asks for nothing",
                "locked false"}));
  EXPECT_EQ(std::get<AgentHolds>(holds.Take()),
            (AgentHolds{{"agent-3", {"app-2", "app-4"}}, {"agent-4", {}}}));
  EXPECT_FALSE(holds.IsReady());
  SetAgentHoldsSink(AgentHoldsSink());
}

// A compositor that exits takes its agents' seats with it, which the browser
// hears as no holds and nobody to tell.
TEST_F(ControlChannelTest, ACompositorThatHangsUpEndsItsAgentsSeats) {
  base::test::TestFuture<AgentHolds, AgentInputTell> holds;
  SetAgentHoldsSink(holds.GetRepeatingCallback());
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  Say("{\"type\":\"seats\",\"seats\":["
      "{\"id\":\"agent-3\",\"name\":\"Claude Code\",\"holds\":[\"app-2\"],"
      "\"taken\":[]}]}\n");
  EXPECT_FALSE(std::get<AgentInputTell>(holds.Take()).is_null());

  compositor_.HangUp();
  compositor_.Accept(server_);

  const auto [held, tell] = holds.Take();
  EXPECT_TRUE(held.empty());
  EXPECT_TRUE(tell.is_null());
  EXPECT_FALSE(holds.IsReady());
  SetAgentHoldsSink(AgentHoldsSink());
}

// Taking a window from an agent, and giving it back, reach the compositor.
TEST_F(ControlChannelTest, TakingAWindowFromAnAgentReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->TakeOver("app-2");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app-2","type":"take_over"})");
  control_->GiveBack("app-2");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app-2","type":"give_back"})");
}

// The user's answer to an agent asking for a window reaches the compositor.
TEST_F(ControlChannelTest, AnsweringAnAgentReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->AnswerAgent("agent-3", "app-2", true);
  control_.FlushForTesting();
  EXPECT_EQ(
      Heard(),
      R"({"hand_over":true,"seat":"agent-3","type":"answer_agent","window":"app-2"})");
}

// Removing a clipboard row reaches the compositor as its id.
TEST_F(ControlChannelTest, RemovingAClipboardRowReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->RemoveClipboardEntry(7);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"entry":7,"type":"remove_clipboard_entry"})");
}

// A temporary change to the config goes to the compositor as the page wrote
// it, one that is no change to the config goes nowhere, and the answer comes
// back as the compositor wrote it.
TEST_F(ControlChannelTest, AChangeToTheConfigReachesTheCompositorAndBack) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->ChangeConfig(R"({"type":"unlock","passphrase":"guess"})");
  control_->ChangeConfig(
      R"({"type":"reset_config_overrides","paths":[["theme"]]})");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(),
            R"({"paths":[["theme"]],"type":"reset_config_overrides"})");
  Say("{\"type\":\"config_overrides\",\"overrides\":[]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());
  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{
                R"(config {"type":"config_overrides","overrides":[]})",
                "locked false"}));
}

// Each config change gets one answer, in order: one the compositor that hung
// up never answered is refused, and the next compositor answers only what is
// asked of it.
TEST_F(ControlChannelTest, AConfigChangeNoCompositorAnswersIsRefused) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->ChangeConfig(R"({"type":"which_config_overrides"})");
  control_->ChangeConfig(R"({"type":"which_config_overrides"})");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"type":"which_config_overrides"})");
  EXPECT_EQ(Heard(), R"({"type":"which_config_overrides"})");
  Say("{\"type\":\"config_overrides\",\"overrides\":[]}\n");

  compositor_.HangUp();
  compositor_.Accept(server_);
  EXPECT_EQ(Heard(), kHello);
  EXPECT_TRUE(client_.replaced_.Wait());
  control_->ChangeConfig(R"({"type":"which_config_overrides"})");
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"type":"which_config_overrides"})");
  Say("{\"type\":\"config_overrides\",\"overrides\":[]}\n"
      "{\"type\":\"locked\",\"locked\":false}\n");
  EXPECT_TRUE(client_.locked_.Wait());

  const std::string refused =
      R"(config {"overrides":[],"refused":"the compositor exited before it )"
      R"(answered","type":"config_overrides"})";
  const std::string answered =
      R"(config {"type":"config_overrides","overrides":[]})";
  EXPECT_EQ(client_.heard_,
            (std::vector<std::string>{answered, refused, "replaced", answered,
                                      "locked false"}));
}

// The page taking and letting go of the pointer reaches the compositor.
TEST_F(ControlChannelTest, ThePageTakingThePointerReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  control_->PointerConstrained("game", true);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(),
            R"({"active":true,"app_id":"game","type":"pointer_constrained"})");
}

TEST_F(ControlChannelTest, TouchesKeepTheirPointsAndUnsignedTimes) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  for (const auto& [phase, name] :
       {std::pair(mojom::TouchPhase::kDown, "down"),
        std::pair(mojom::TouchPhase::kMotion, "motion"),
        std::pair(mojom::TouchPhase::kUp, "up"),
        std::pair(mojom::TouchPhase::kCancel, "cancel")}) {
    control_->Touch("app", mojom::Touch::New(phase, 4, 3000000000u, 12.5, 40));
    control_.FlushForTesting();
    const std::string line = Heard();
    EXPECT_NE(line.find("3000000000"), std::string::npos);
    EXPECT_EQ(line.find("3000000000.0"), std::string::npos);
    const auto frame = base::JSONReader::ReadDict(line, base::JSON_PARSE_RFC);
    ASSERT_TRUE(frame);
    EXPECT_EQ(*frame->FindString("type"), "touch");
    EXPECT_EQ(*frame->FindString("app_id"), "app");
    EXPECT_EQ(*frame->FindString("phase"), name);
    const bool placed = phase == mojom::TouchPhase::kDown ||
                        phase == mojom::TouchPhase::kMotion;
    EXPECT_EQ(frame->FindDouble("x").has_value(), placed);
    if (placed) {
      EXPECT_EQ(frame->FindDouble("x"), 12.5);
      EXPECT_EQ(frame->FindDouble("y"), 40);
    }
    EXPECT_EQ(frame->FindInt("id").has_value(),
              phase != mojom::TouchPhase::kCancel);
  }
}

TEST_F(ControlChannelTest, ADragSaysWhatItCarriesOnce) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  PageDragContents contents;
  contents.text = u"hi";
  CarryPageDrag(std::move(contents));

  // The end of the drag before it.
  control_->Drag("app", mojom::DragPhase::kDrop, 0, 0);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app","phase":"drop","type":"drag"})");
  control_->Drag("app", mojom::DragPhase::kMotion, 12.5, 40.5);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(),
            R"({"items":[{"data":"aGk=","mime_types":)"
            R"(["text/plain;charset=utf-8","text/plain"]}],)"
            R"("type":"drag_contents"})");
  EXPECT_EQ(Heard(),
            R"({"app_id":"app","phase":"motion","type":"drag",)"
            R"("x":12.5,"y":40.5})");
  control_->Drag("app", mojom::DragPhase::kLeave, 0, 0);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app","phase":"leave","type":"drag"})");
  control_->Drag("app", mojom::DragPhase::kDrop, 0, 0);
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), R"({"app_id":"app","phase":"drop","type":"drag"})");
}

TEST_F(ControlChannelTest, PinchPhasesKeepUnsignedTimesAndAbsoluteScale) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);
  for (const auto phase :
       {mojom::PinchPhase::kBegin, mojom::PinchPhase::kUpdate,
        mojom::PinchPhase::kEnd}) {
    auto pinch =
        mojom::Pinch::New(phase, 7, 3000000000u, 3, 1.25, -2.5, 1.6, -12, true);
    control_->PointerPinch("app", std::move(pinch));
    control_.FlushForTesting();
    const std::string line = Heard();
    EXPECT_NE(line.find("3000000000"), std::string::npos);
    EXPECT_EQ(line.find("3000000000.0"), std::string::npos);
    const auto frame = base::JSONReader::ReadDict(line, base::JSON_PARSE_RFC);
    ASSERT_TRUE(frame);
    EXPECT_EQ(*frame->FindString("type"), "pointer_pinch");
    EXPECT_EQ(frame->FindInt("device"), 7);
    switch (phase) {
      case mojom::PinchPhase::kBegin:
        EXPECT_EQ(*frame->FindString("phase"), "begin");
        EXPECT_EQ(frame->FindInt("fingers"), 3);
        break;
      case mojom::PinchPhase::kUpdate:
        EXPECT_EQ(*frame->FindString("phase"), "update");
        EXPECT_EQ(frame->FindDouble("scale"), 1.6);
        EXPECT_EQ(frame->FindDouble("rotation"), -12);
        break;
      case mojom::PinchPhase::kEnd:
        EXPECT_EQ(*frame->FindString("phase"), "end");
        EXPECT_EQ(frame->FindBool("canceled"), true);
        break;
    }
  }
}

// A swipe or hold the shell did not grab names no window: the compositor
// gives it to the one under the pointer.
TEST_F(ControlChannelTest, UnboundSwipesAndHoldsReachTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  DeskGestures& gestures = DeskGestures::Get();
  const auto swipe = [](ui::NativeGesturePhase phase) {
    return ui::NativeGesture{.kind = ui::NativeGestureKind::kSwipe,
                             .phase = phase,
                             .fingers = 4,
                             .dx = 1.25,
                             .dy = -2.5};
  };
  const auto hold = [](ui::NativeGesturePhase phase) {
    return ui::NativeGesture{.kind = ui::NativeGestureKind::kHold,
                             .phase = phase,
                             .fingers = 3,
                             .canceled = true};
  };
  ASSERT_TRUE(gestures.Takes(swipe(ui::NativeGesturePhase::kBegin)));
  gestures.Take(swipe(ui::NativeGesturePhase::kBegin));
  gestures.Take(swipe(ui::NativeGesturePhase::kUpdate));
  gestures.Take(swipe(ui::NativeGesturePhase::kEnd));
  gestures.Take(hold(ui::NativeGesturePhase::kBegin));
  gestures.Take(hold(ui::NativeGesturePhase::kEnd));

  EXPECT_EQ(Heard(), R"({"fingers":4,"phase":"begin","type":"pointer_swipe"})");
  EXPECT_EQ(Heard(),
            R"({"dx":1.25,"dy":-2.5,"phase":"update","type":"pointer_swipe"})");
  EXPECT_EQ(Heard(),
            R"({"canceled":false,"phase":"end","type":"pointer_swipe"})");
  EXPECT_EQ(Heard(), R"({"fingers":3,"phase":"begin","type":"pointer_hold"})");
  EXPECT_EQ(Heard(),
            R"({"canceled":true,"phase":"end","type":"pointer_hold"})");
}

// A bug the engine caught in itself reaches the compositor, which tells the
// person.
TEST_F(ControlChannelTest, AnEngineFaultReachesTheCompositor) {
  control_->SetClient(client_.BindRemote());
  control_.FlushForTesting();
  EXPECT_EQ(Heard(), kHello);

  DeskFaults::Get().Report("A page stayed in fullscreen.");

  EXPECT_EQ(Heard(),
            R"({"type":"engine_fault","what":"A page stayed in fullscreen."})");
}

// A connection the compositor has no room for is not taken for one that hung
// up, which would be tried again at once, without end.
TEST_F(ControlChannelTest, WaitsWhileTheCompositorHasNoRoom) {
  EXPECT_EQ(Heard(), kHello);
  FullQueue full(dir_.GetPath().Append("control").value());
  compositor_.HangUp();
  base::RunLoop().RunUntilIdle();

  full.Drain(server_);
  compositor_.Accept(server_);
  EXPECT_EQ(Heard(), kHello);
}

}  // namespace
}  // namespace domicile
