import {
  describe,
  expect,
  it,
  setDefaultTimeout,
  setSystemTime,
} from "bun:test";
import type { SitePermission } from "@domicile-desktop/manganese-page-requests/site-permissions";
import type { PermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import { choose } from "@domicile-desktop/test-support/choose";
import {
  act,
  render,
  screen,
  waitForElementToBeRemoved,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { MediaDeviceChoice, MediaDevices } from "./media-devices";
import { SitePermissions } from "./SitePermissions";

const SITE: readonly SitePermission[] = [
  { permission: "camera", setting: "ask" },
  { permission: "microphone", setting: "allow" },
];

const NO_SET = () => undefined;

// Each test drives the popover and its Selects through user-event. CI runs
// every turbo task at once, and under that load the first test, which pays the
// warm-up, passes bun's 5s default.
setDefaultTimeout(15_000);

const button = (): HTMLElement =>
  screen.getByRole("button", { name: "Site permissions" });

/** Presses `answer` to a question once it could be read; see `useUnread`. */
const pressOnceRead = async (answer: HTMLElement): Promise<void> => {
  setSystemTime(Date.now() + 500);
  await userEvent.click(answer);
  setSystemTime();
};

/** A request recording its answers. */
const requestFor = (
  permissions: PermissionRequest["permissions"],
  answers: string[],
): PermissionRequest => ({
  allow: () => {
    answers.push("allow");
  },
  deny: () => {
    answers.push("deny");
  },
  dismiss: () => {
    answers.push("dismiss");
  },
  origin: "https://meet.example.com",
  permissions,
});

/** Devices whose order `prefer` changes, recording each choice. */
const devicesFor = (
  devices: MediaDevices,
  preferred: string[],
): MediaDeviceChoice => {
  let current = devices;
  return {
    list: () => Promise.resolve(current),
    prefer: (kind, id) => {
      preferred.push(`${kind} ${id}`);
      const list = kind === "camera" ? "cameras" : "microphones";
      current = {
        ...current,
        [list]: [
          ...current[list].filter((device) => device.id === id),
          ...current[list].filter((device) => device.id !== id),
        ],
      };
      return Promise.resolve();
    },
  };
};

const CAMERAS: MediaDevices = {
  cameras: [
    { id: "/dev/video0", name: "Integrated Camera" },
    { id: "/dev/video2", name: "USB Camera" },
  ],
  microphones: [{ id: "default", name: "Default" }],
};

describe("SitePermissions", () => {
  describe("the device a page gets", () => {
    it("picks the camera a page gets when it names none", async () => {
      const preferred: string[] = [];
      render(
        <SitePermissions
          devices={devicesFor(CAMERAS, preferred)}
          onSet={NO_SET}
          permissions={SITE}
          request={undefined}
          url="https://meet.example.com/abc"
        />,
      );
      await userEvent.click(button());

      const camera = await screen.findByRole("combobox", {
        name: "Camera device",
      });
      expect(camera).toHaveTextContent("Integrated Camera");
      expect(
        screen.getByRole("combobox", { name: "Microphone device" }),
      ).toHaveTextContent("Default");

      await choose(userEvent, "Camera device", "USB Camera");

      expect(preferred).toStrictEqual(["camera /dev/video2"]);
      expect(
        await screen.findByRole("combobox", { name: "Camera device" }),
      ).toHaveTextContent("USB Camera");
    });

    it("offers no choice from an engine without one", async () => {
      render(
        <SitePermissions
          devices={undefined}
          onSet={NO_SET}
          permissions={SITE}
          request={undefined}
          url="https://meet.example.com/abc"
        />,
      );
      await userEvent.click(button());

      expect(screen.getByRole("combobox", { name: "Camera" })).toBeTruthy();
      expect(
        screen.queryByRole("combobox", { name: "Camera device" }),
      ).toBeNull();
    });
  });

  describe("the site's settings", () => {
    it("lists each permission with its setting", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={undefined}
          url="https://meet.example.com/abc"
        />,
      );

      await userEvent.click(button());

      expect(
        screen.getByRole("combobox", { name: "Camera" }),
      ).toHaveTextContent("Ask");
      expect(
        screen.getByRole("combobox", { name: "Microphone" }),
      ).toHaveTextContent("Allow");
    });

    it("stores a setting the user picks", async () => {
      const set: string[] = [];
      render(
        <SitePermissions
          onSet={(permission, setting) => {
            set.push(`${permission} ${setting}`);
          }}
          permissions={SITE}
          request={undefined}
          url="https://meet.example.com/abc"
        />,
      );
      await userEvent.click(button());

      await choose(userEvent, "Camera", "Block");

      expect(set).toStrictEqual(["camera block"]);
    });

    it("names the site it is for", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={undefined}
          url="https://meet.example.com/abc"
        />,
      );

      await userEvent.click(button());

      expect(
        await screen.findByRole("heading", { name: /meet\.example\.com/ }),
      ).toBeInTheDocument();
    });

    it("says so for a page with no site", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={[]}
          request={undefined}
          url="about:blank"
        />,
      );

      await userEvent.click(button());

      expect(
        screen.getByText("This page has no site permissions."),
      ).toBeInTheDocument();
    });
  });

  describe("a request", () => {
    it("opens by itself, naming the site and what it wants", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera", "microphone"], [])}
          url="https://meet.example.com/abc"
        />,
      );

      expect(await screen.findByText("wants to use")).toBeInTheDocument();
      expect(screen.getByRole("list", { name: "Requested" })).toHaveTextContent(
        "CameraMicrophone",
      );
    });

    // The user may be typing, in this window or another.
    it("leaves the keyboard where it is as it opens", async () => {
      const windows = (request: PermissionRequest | undefined) => (
        <>
          <input aria-label="Page" />
          <SitePermissions
            onSet={NO_SET}
            permissions={SITE}
            request={request}
            url="https://meet.example.com/abc"
          />
        </>
      );
      const { rerender } = render(windows(undefined));
      const page = screen.getByRole("textbox", { name: "Page" });
      await userEvent.type(page, "hel");
      rerender(windows(requestFor(["camera"], [])));
      await screen.findByText("wants to use");
      await userEvent.keyboard("lo");

      expect(page).toHaveFocus();
      expect(page).toHaveValue("hello");
    });

    // The heading names the page's site already.
    it("calls the page's own site this site", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera"], [])}
          url="https://meet.example.com/abc"
        />,
      );

      expect(await screen.findByText("This site")).toBeInTheDocument();
    });

    it("names another site that asks", async () => {
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera"], [])}
          url="https://other.example.com/"
        />,
      );

      expect(await screen.findByText("meet.example.com")).toBeInTheDocument();
    });

    it("allows", async () => {
      const answers: string[] = [];
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera"], answers)}
          url="https://meet.example.com/abc"
        />,
      );

      await pressOnceRead(screen.getByRole("button", { name: "Allow" }));

      expect(answers).toStrictEqual(["allow"]);
    });

    it("blocks", async () => {
      const answers: string[] = [];
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera"], answers)}
          url="https://meet.example.com/abc"
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Block" }));

      expect(answers).toStrictEqual(["deny"]);
    });

    // Such as Save, for the first of several files the page downloads.
    it("waits for its answer as the user presses something else", async () => {
      const answers: string[] = [];
      render(
        <>
          <button type="button">Save</button>
          <SitePermissions
            onSet={NO_SET}
            permissions={SITE}
            request={requestFor(["automatic-downloads"], answers)}
            url="https://meet.example.com/abc"
          />
        </>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(answers).toStrictEqual([]);
    });

    describe("as its window goes out of sight", () => {
      const Page = ({
        answers = [],
        asks = true,
        inSight,
      }: {
        answers?: string[];
        asks?: boolean;
        inSight: boolean;
      }) => (
        <SitePermissions
          inSight={inSight}
          onSet={NO_SET}
          permissions={SITE}
          request={asks ? requestFor(["camera"], answers) : undefined}
          url="https://meet.example.com/abc"
        />
      );
      const allow = () => screen.queryByRole("button", { name: "Allow" });

      it("goes with it and comes back unanswered", async () => {
        const answers: string[] = [];
        const { rerender } = render(<Page answers={answers} inSight />);
        await screen.findByRole("button", { name: "Allow" });

        rerender(<Page answers={answers} inSight={false} />);
        await waitForElementToBeRemoved(allow);
        rerender(<Page answers={answers} inSight />);

        await pressOnceRead(
          await screen.findByRole("button", { name: "Allow" }),
        );
        expect(answers).toStrictEqual(["allow"]);
      });

      it("waits for the window when the page asks unseen", () => {
        render(<Page inSight={false} />);

        expect(allow()).not.toBeInTheDocument();
      });

      it("stays away once the page takes it back", async () => {
        const { rerender } = render(<Page inSight />);
        await screen.findByRole("button", { name: "Allow" });
        rerender(<Page inSight={false} />);
        await waitForElementToBeRemoved(allow);

        rerender(<Page asks={false} inSight={false} />);
        rerender(<Page asks={false} inSight />);

        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });

      // The user's own look at the settings ends there, and would otherwise
      // take the keyboard as the panel comes back.
      it("leaves the keyboard alone as it comes back", async () => {
        const { rerender } = render(<Page asks={false} inSight />);
        await userEvent.click(button());
        rerender(<Page inSight />);
        await screen.findByRole("button", { name: "Allow" });
        rerender(<Page inSight={false} />);
        await waitForElementToBeRemoved(allow);
        button().blur();

        rerender(<Page inSight />);

        await screen.findByRole("button", { name: "Allow" });
        await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(document.body).toHaveFocus();
      });
    });

    it("dismisses when closed without an answer", async () => {
      const answers: string[] = [];
      render(
        <SitePermissions
          onSet={NO_SET}
          permissions={SITE}
          request={requestFor(["camera"], answers)}
          url="https://meet.example.com/abc"
        />,
      );

      await userEvent.keyboard("{Escape}");

      expect(answers).toStrictEqual(["dismiss"]);
    });
  });
});
