import { describe, expect, it, mock } from "bun:test";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useMemo } from "react";
import { flushSync } from "react-dom";

import { springTransition } from "../__test__/spring-transition";
import { Button } from "../Button/Button";
import { Input } from "../Input/Input";
import { DisplayProvider } from "../Screen/DisplayProvider";
import type { DisplaySource } from "../Screen/display-source";

import { createHandle, ModalDialog } from "./ModalDialog";

describe(ModalDialog, () => {
  describe("rendering", () => {
    it("does not render the body when closed", () => {
      render(
        <ModalDialog open={false} title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
    });

    it("keeps the body mounted, undrawn, when closed and told to", () => {
      render(
        <ModalDialog keepMounted open={false} title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.getByText("Body")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("renders the title, body, and close button when open", () => {
      render(
        <ModalDialog open title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.getByText("Settings")).toBeInTheDocument();
      expect(screen.getByText("Body")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    });

    it("renders the close button even when no title is provided", () => {
      render(<ModalDialog open>Body</ModalDialog>);
      expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
      expect(screen.getByText("Body")).toBeInTheDocument();
    });

    it("still names itself by a title kept for screen readers", () => {
      render(
        <ModalDialog closeButton={false} open title="Open" titleHidden>
          Body
        </ModalDialog>,
      );
      expect(screen.getByRole("dialog", { name: "Open" })).toBeInTheDocument();
      expect(screen.queryByRole("banner")).not.toBeInTheDocument();
    });

    it("renders no close button when it is turned off", () => {
      render(
        <ModalDialog closeButton={false} open title="Settings">
          Body
        </ModalDialog>,
      );
      expect(
        screen.queryByRole("button", { name: "Close" }),
      ).not.toBeInTheDocument();
      expect(screen.getByText("Body")).toBeInTheDocument();
    });

    it("says where the popup sits, so the stylesheet can place it", () => {
      render(
        <ModalDialog open placement="top" title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute(
        "data-placement",
        "top",
      );
    });

    it("says what it is drawn on, so the stylesheet can dress it", () => {
      render(
        <ModalDialog open surface="glass" title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute(
        "data-surface",
        "glass",
      );
    });

    it("says how wide it is, so the stylesheet can size it", () => {
      render(
        <ModalDialog open size="lg" title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute("data-size", "lg");
    });

    describe("motion", () => {
      loadEmittedStylesheet(
        document,
        new URL("../../styled-system/styles.css", import.meta.url),
      );

      it("springs in on the smooth spring", () => {
        render(<ModalDialog open>Body</ModalDialog>);
        expect(
          globalThis.getComputedStyle(screen.getByRole("dialog")).transition,
        ).toContain(springTransition("transform", "smooth"));
      });

      it("springs from the middle of the origin it is given", () => {
        const origin = document.createElement("button");
        origin.getBoundingClientRect = () =>
          DOMRect.fromRect({ height: 20, width: 40, x: 100, y: 10 });
        render(
          <ModalDialog open origin={origin}>
            Body
          </ModalDialog>,
        );
        // happy-dom lays the popup out at (0, 0) with no size.
        const popup = screen.getByRole("dialog");
        expect(popup).toHaveAttribute("data-origin");
        expect(popup.style.getPropertyValue("--origin-x")).toBe("120px");
        expect(popup.style.getPropertyValue("--origin-y")).toBe("20px");
      });

      it("grows from its own middle without an origin", () => {
        render(<ModalDialog open>Body</ModalDialog>);
        expect(screen.getByRole("dialog")).not.toHaveAttribute("data-origin");
      });
    });

    it("renders the footer when provided", () => {
      render(
        <ModalDialog footer={<Button variant="solid">Save</Button>} open>
          Body
        </ModalDialog>,
      );
      expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    });

    it("renders no footer-area buttons when no footer is provided", () => {
      render(<ModalDialog open>Body</ModalDialog>);
      expect(screen.getAllByRole("button")).toHaveLength(1);
    });

    it("draws only the backdrop when the popup is turned off", () => {
      const { baseElement } = render(
        <ModalDialog open popup={false} surface="glass" title="Settings">
          Body
        </ModalDialog>,
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
      expect(
        baseElement.querySelector("[data-backdrop][data-surface=glass]"),
      ).toBeInTheDocument();
    });

    it("takes the backdrop away when a dialog drawn without its popup closes", async () => {
      // Closing completes when the popup closes. Without a popup the
      // backdrop would stay and block every click.
      const { baseElement, rerender } = render(
        <ModalDialog open popup={false}>
          Body
        </ModalDialog>,
      );

      rerender(
        <ModalDialog open={false} popup={false}>
          Body
        </ModalDialog>,
      );

      await waitFor(() => {
        expect(baseElement.querySelector("[data-backdrop]")).toBeNull();
      });
    });

    it("puts the popup over the screen it is asked for", () => {
      render(
        <DisplayProvider source={TWO_SCREENS}>
          <ModalDialog open screen="right" title="Settings">
            Body
          </ModalDialog>
        </DisplayProvider>,
      );
      const viewport = screen.getByRole("dialog").parentElement;
      expect(viewport?.style.left).toBe("1920px");
      expect(viewport?.style.top).toBe("120px");
      expect(viewport?.style.width).toBe("2560px");
      expect(viewport?.style.height).toBe("1440px");
    });

    it("dims and blurs only the screen it is on", () => {
      // A backdrop over the whole page would blur the gaps between monitors
      // too, which costs as much as the screens themselves.
      const { baseElement } = render(
        <DisplayProvider source={TWO_SCREENS}>
          <ModalDialog open screen="right" title="Settings">
            Body
          </ModalDialog>
        </DisplayProvider>,
      );
      const backdrop =
        baseElement.querySelector<HTMLElement>("[data-backdrop]");
      expect(backdrop?.style.left).toBe("1920px");
      expect(backdrop?.style.top).toBe("120px");
      expect(backdrop?.style.width).toBe("2560px");
      expect(backdrop?.style.height).toBe("1440px");
    });

    it("renders the trigger when provided and keeps the dialog closed", () => {
      render(
        <ModalDialog trigger={<Button>Open me</Button>}>Body</ModalDialog>,
      );
      expect(
        screen.getByRole("button", { name: "Open me" }),
      ).toBeInTheDocument();
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
    });
  });

  describe("interactions", () => {
    it("opens when the trigger is clicked", async () => {
      const user = userEvent.setup();
      render(
        <ModalDialog trigger={<Button>Open me</Button>}>Body</ModalDialog>,
      );
      await user.click(screen.getByRole("button", { name: "Open me" }));
      expect(await screen.findByText("Body")).toBeInTheDocument();
    });

    it("invokes onOpenChange with false when the corner close button is clicked", async () => {
      const user = userEvent.setup();
      const onOpenChange = mock();
      render(
        <ModalDialog onOpenChange={onOpenChange} open title="Settings">
          Body
        </ModalDialog>,
      );
      await user.click(screen.getByRole("button", { name: "Close" }));
      expect(onOpenChange).toHaveBeenCalled();
      expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
    });

    it("focuses what it is told to on opening", async () => {
      const page = createRef<HTMLDivElement>();
      render(
        <ModalDialog initialFocus={page} open title="Settings">
          <Button>First</Button>
          <div data-testid="page" ref={page} tabIndex={-1} />
        </ModalDialog>,
      );
      await waitFor(() => {
        expect(screen.getByTestId("page")).toHaveFocus();
      });
    });

    it("leaves focus where closing put it when told not to return it", async () => {
      const user = userEvent.setup();
      const Dialog = ({ open }: { open: boolean }) => (
        <>
          <Button>Before</Button>
          <ModalDialog open={open} returnFocus={false} title="Settings">
            Body
          </ModalDialog>
        </>
      );
      const { rerender } = render(<Dialog open={false} />);
      const before = screen.getByRole("button", { name: "Before" });
      before.focus();
      rerender(<Dialog open />);
      await user.click(await screen.findByRole("button", { name: "Close" }));
      rerender(<Dialog open={false} />);
      await waitFor(() => {
        expect(screen.queryByText("Body")).not.toBeInTheDocument();
      });
      await Promise.resolve();
      expect(before).not.toHaveFocus();
    });

    it("lets go of the keyboard as it closes, while it is still drawn", () => {
      // A button, since base-ui lets go of a text box by itself, but only in
      // WebKit, which the test's DOM passes for.
      const dialog = (open: boolean) => (
        <ModalDialog open={open} title="Settings">
          <Button autoFocus>Send</Button>
        </ModalDialog>
      );
      const { rerender } = render(dialog(true));
      const send = screen.getByRole("button", { name: "Send" });
      expect(send).toHaveFocus();

      rerender(dialog(false));

      expect(send).toBeInTheDocument();
      expect(send).not.toHaveFocus();
    });

    it("reports a press on a backdrop drawn without its popup", async () => {
      const user = userEvent.setup();
      const closed: boolean[] = [];
      const { baseElement } = render(
        <ModalDialog
          onOpenChange={(next) => {
            closed.push(next);
          }}
          open
          popup={false}
        >
          Body
        </ModalDialog>,
      );
      const backdrop = baseElement.querySelector("[data-backdrop]");
      if (backdrop === null) {
        throw new Error("test: no backdrop drawn");
      } else {
        await user.click(backdrop);
      }
      expect(closed).toEqual([false]);
    });

    it("closes on a press on another screen", async () => {
      // The backdrop covers only the dialog's screen. base-ui's own clear
      // backdrop still covers the page and catches the press.
      const user = userEvent.setup();
      const closed: boolean[] = [];
      render(
        <DisplayProvider source={TWO_SCREENS}>
          <ModalDialog
            onOpenChange={(next) => {
              closed.push(next);
            }}
            open
            screen="right"
          >
            Body
          </ModalDialog>
        </DisplayProvider>,
      );
      const page = screen
        .getAllByRole("presentation", { hidden: true })
        .find((element) => !element.hasAttribute("data-backdrop"));
      if (page === undefined) {
        throw new Error("test: no backdrop over the page");
      } else {
        await user.click(page);
      }
      expect(closed).toEqual([false]);
    });

    it("closes via ModalDialog.CloseButton in the footer", async () => {
      const user = userEvent.setup();
      const onOpenChange = mock();
      render(
        <ModalDialog
          footer={
            <ModalDialog.CloseButton variant="ghost">
              Dismiss
            </ModalDialog.CloseButton>
          }
          onOpenChange={onOpenChange}
          open
        >
          Body
        </ModalDialog>,
      );
      await user.click(screen.getByRole("button", { name: "Dismiss" }));
      expect(onOpenChange).toHaveBeenCalled();
      expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
    });

    it("closes via ModalDialog.Close render prop in the footer", async () => {
      const user = userEvent.setup();
      const onOpenChange = mock();
      render(
        <ModalDialog
          footer={
            <ModalDialog.Close render={<button type="button">Custom</button>} />
          }
          onOpenChange={onOpenChange}
          open
        >
          Body
        </ModalDialog>,
      );
      await user.click(screen.getByRole("button", { name: "Custom" }));
      expect(onOpenChange).toHaveBeenCalled();
      expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
    });
  });

  describe("reopening", () => {
    it("starts fresh when reopened before it finished closing", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <ModalDialog open title="Find">
          <Input aria-label="Query" />
        </ModalDialog>,
      );
      await act(async () => {
        await user.type(screen.getByRole("textbox"), "old");
        // Commit closing before reopening while portal effects stay inside act.
        flushSync(() => {
          rerender(
            <ModalDialog open={false} title="Find">
              <Input aria-label="Query" />
            </ModalDialog>,
          );
        });
        flushSync(() => {
          rerender(
            <ModalDialog open title="Find">
              <Input aria-label="Query" />
            </ModalDialog>,
          );
        });
      });
      expect(screen.getByRole("textbox")).toHaveValue("");
    });
  });

  // A key held as a dialog opens, such as the Enter that asked for it, would
  // answer it before the user read it.
  describe("a held key", () => {
    const renderAsking = () => {
      const heard: string[] = [];
      render(
        <ModalDialog footer={<Button>Allow</Button>} open title="Allow?">
          <Input
            aria-label="Name"
            onKeyDown={({ key }) => {
              heard.push(key);
            }}
          />
          <textarea aria-label="Note" />
        </ModalDialog>,
      );
      return heard;
    };
    const allows = (element: HTMLElement, key: string, repeat: boolean) =>
      fireEvent.keyDown(element, { key, repeat });

    it.each([["Enter"], [" "]])("presses no button on %p", (key) => {
      renderAsking();
      const allow = screen.getByRole("button", { name: "Allow" });

      expect(allows(allow, key, false)).toBe(true);
      expect(allows(allow, key, true)).toBe(false);
    });

    it("sends no form and runs nothing on Enter, and types a space", () => {
      const heard = renderAsking();
      const name = screen.getByRole("textbox", { name: "Name" });

      expect(allows(name, "Enter", true)).toBe(false);
      expect(allows(name, " ", true)).toBe(true);
      expect(heard).toStrictEqual([" "]);
    });

    it("types new lines in a text area", () => {
      renderAsking();
      const note = screen.getByRole("textbox", { name: "Note" });

      expect(allows(note, "Enter", true)).toBe(true);
    });
  });

  describe("footer keys", () => {
    const renderFooter = () =>
      render(
        <ModalDialog
          closeButton={false}
          footer={
            <>
              <Button>Deny</Button>
              <Button disabled>Later</Button>
              <Button>Allow</Button>
            </>
          }
          open
        >
          <input aria-label="Name" />
        </ModalDialog>,
      );

    // The dialog focuses its first field on open; Tab reaches the footer.
    const focusDeny = async (user: ReturnType<typeof userEvent.setup>) => {
      await waitFor(() => {
        expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
      });
      await user.tab();
    };

    it("moves between enabled footer buttons with the arrow keys, wrapping", async () => {
      const user = userEvent.setup();
      renderFooter();
      const deny = screen.getByRole("button", { name: "Deny" });
      const allow = screen.getByRole("button", { name: "Allow" });
      await focusDeny(user);
      await user.keyboard("{ArrowRight}");
      expect(allow).toHaveFocus();
      await user.keyboard("{ArrowRight}");
      expect(deny).toHaveFocus();
      await user.keyboard("{ArrowLeft}");
      expect(allow).toHaveFocus();
    });

    it("moves the way the arrow points where the page reads right to left", async () => {
      const user = userEvent.setup();
      document.documentElement.style.direction = "rtl";
      try {
        render(
          <ModalDialog
            closeButton={false}
            footer={
              <>
                <Button>Deny</Button>
                <Button>Later</Button>
                <Button>Allow</Button>
              </>
            }
            open
          >
            <input aria-label="Name" />
          </ModalDialog>,
        );
        await focusDeny(user);
        await user.keyboard("{ArrowLeft}");
        expect(screen.getByRole("button", { name: "Later" })).toHaveFocus();
        await user.keyboard("{ArrowRight}{ArrowRight}");
        expect(screen.getByRole("button", { name: "Allow" })).toHaveFocus();
      } finally {
        document.documentElement.style.direction = "";
      }
    });

    it("moves to the first and last footer buttons with Home and End", async () => {
      const user = userEvent.setup();
      renderFooter();
      const deny = screen.getByRole("button", { name: "Deny" });
      const allow = screen.getByRole("button", { name: "Allow" });
      await focusDeny(user);
      await user.keyboard("{End}");
      expect(allow).toHaveFocus();
      await user.keyboard("{Home}");
      expect(deny).toHaveFocus();
    });

    it("leaves the arrow keys alone outside the footer", async () => {
      const user = userEvent.setup();
      renderFooter();
      const name = screen.getByRole("textbox", { name: "Name" });
      await waitFor(() => {
        expect(name).toHaveFocus();
      });
      await user.keyboard("{ArrowRight}{End}");
      expect(name).toHaveFocus();
    });
  });

  describe("createHandle", () => {
    const HandleHarness = () => {
      const handle = useMemo(() => createHandle(), []);
      return (
        <>
          <button
            onClick={() => {
              handle.open(null);
            }}
            type="button"
          >
            External Open
          </button>
          <button
            onClick={() => {
              handle.close();
            }}
            type="button"
          >
            External Close
          </button>
          <ModalDialog handle={handle}>Body</ModalDialog>
        </>
      );
    };

    it("opens the dialog via handle.open()", async () => {
      const user = userEvent.setup();
      render(<HandleHarness />);
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "External Open" }));
      expect(await screen.findByText("Body")).toBeInTheDocument();
    });

    it("closes the dialog via handle.close()", async () => {
      const user = userEvent.setup();
      render(<HandleHarness />);
      await user.click(screen.getByRole("button", { name: "External Open" }));
      expect(await screen.findByText("Body")).toBeInTheDocument();
      // The open modal sets `aria-hidden` on content outside it.
      await user.click(
        screen.getByRole("button", { hidden: true, name: "External Close" }),
      );
      await waitFor(() => {
        expect(screen.queryByText("Body")).not.toBeInTheDocument();
      });
    });
  });
});

/** A desk of two monitors of different sizes, side by side. */
const TWO_SCREENS = {
  displays: [
    { name: "left", position: [0, 0], scale: 1, size: [1920, 1080] },
    { name: "right", position: [1920, 120], scale: 2, size: [2560, 1440] },
  ],
  onDisplays: () => () => undefined,
} satisfies DisplaySource;
