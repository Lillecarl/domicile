import { afterEach, describe, expect, it, jest } from "bun:test";
import { choose } from "@domicile-desktop/test-support/choose";
import { spyOnConsoleError } from "@domicile-desktop/test-support/console-error";
import { loadEmittedStylesheet } from "@domicile-desktop/test-support/emitted-stylesheet";
import {
  drawAt,
  drawPopups,
  popupLeft,
  undrawPopups,
} from "@domicile-desktop/test-support/popup-layout";
import { restOn } from "@domicile-desktop/test-support/rest-on";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { springTransition } from "../__test__/spring-transition";
import { Button } from "../Button/Button";
import { Drilldown } from "../Drilldown/Drilldown";
import { Panel } from "../Panel/Panel";
import { Select } from "../Select/Select";

import {
  createHandle,
  Popover,
  PopoverContainer,
  PopoverReturnsFocus,
  PopoverTakesKeyboard,
} from "./Popover";

describe(Popover, () => {
  describe("motion", () => {
    loadEmittedStylesheet(
      document,
      new URL("../../styled-system/styles.css", import.meta.url),
    );

    // Grows from the side of the trigger base-ui names in
    // `--transform-origin`, on a spring so a reopen picks up midway.
    it("grows from its trigger on the snappy spring", () => {
      render(<Popover open>Body</Popover>);
      const popup = globalThis.getComputedStyle(screen.getByRole("dialog"));
      expect(popup.transition).toContain(
        springTransition("transform", "snappy"),
      );
    });
  });

  describe("rendering", () => {
    it("does not render the body when closed", () => {
      render(
        <Popover open={false} title="Connection">
          Body
        </Popover>,
      );
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
    });

    it("is named by its title", () => {
      render(
        <Popover open title="Connection">
          <Panel title="Network">Body</Panel>
        </Popover>,
      );
      expect(
        screen.getByRole("dialog", { name: "Connection" }),
      ).toBeInTheDocument();
    });

    it("is named by its panel's heading without a title", () => {
      render(
        <Popover open>
          <Panel title="Network">Body</Panel>
        </Popover>,
      );
      expect(
        screen.getByRole("dialog", { name: "Network" }),
      ).toBeInTheDocument();
    });

    it("keeps its main view's name while a detail covers it", () => {
      render(
        <Popover open>
          <Drilldown
            detail={{ content: "Ports", title: "Speakers" }}
            onBack={() => undefined}
          >
            <Panel title="Sound">Body</Panel>
          </Drilldown>
        </Popover>,
      );
      expect(screen.getByRole("dialog", { name: "Sound" })).toBeInTheDocument();
    });

    it("is named by its label when it shows no heading", () => {
      render(
        <Popover label="Quick settings" open>
          Body
        </Popover>,
      );
      expect(
        screen.getByRole("dialog", { name: "Quick settings" }),
      ).toBeInTheDocument();
    });

    it("renders the title and the body when open", () => {
      render(
        <Popover open title="Connection">
          Body
        </Popover>,
      );
      expect(screen.getByText("Connection")).toBeInTheDocument();
      expect(screen.getByText("Body")).toBeInTheDocument();
    });

    it("renders a body with no title", () => {
      render(
        <Popover open title={undefined}>
          Body
        </Popover>,
      );
      expect(screen.getByText("Body")).toBeInTheDocument();
    });

    it("says when it is drawn flush, so the stylesheet can drop its padding", () => {
      render(
        <Popover flush open>
          Body
        </Popover>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute("data-flush");
    });

    it("says when it is withheld, so the stylesheet can hide it until its body is ready", () => {
      render(
        <Popover open withheld>
          Body
        </Popover>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute("data-withheld");
    });

    it("says when it is wide, so the stylesheet can widen its cap", () => {
      render(
        <Popover open wide>
          Body
        </Popover>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute("data-wide");
    });

    it("says when it is drawn over a photograph, so the stylesheet can glass it", () => {
      render(
        <Popover open tone="overPhoto">
          Body
        </Popover>,
      );
      expect(screen.getByRole("dialog")).toHaveAttribute(
        "data-tone",
        "overPhoto",
      );
    });

    it("is padded unless it is drawn flush", () => {
      render(<Popover open>Body</Popover>);
      expect(screen.getByRole("dialog")).not.toHaveAttribute("data-flush");
    });

    it("renders the trigger and stays closed until it is pressed", () => {
      render(
        <Popover title="Connection" trigger={<Button>Details</Button>}>
          Body
        </Popover>,
      );
      expect(screen.getByRole("button", { name: "Details" })).toBeVisible();
      expect(screen.queryByText("Body")).not.toBeInTheDocument();
    });

    it("keeps its body in the page while closed when kept mounted", () => {
      render(
        <Popover keepMounted trigger={<Button>Details</Button>}>
          Body
        </Popover>,
      );
      expect(screen.getByText("Body")).toBeInTheDocument();
      expect(screen.getByText("Body")).not.toBeVisible();
    });

    it("draws the panel in the element a PopoverContainer names", () => {
      const layer = document.createElement("div");
      document.body.append(layer);
      render(
        <PopoverContainer value={layer}>
          <Popover open>Body</Popover>
        </PopoverContainer>,
      );
      expect(layer).toContainElement(screen.getByRole("dialog"));
      layer.remove();
    });
  });

  describe("interactions", () => {
    it("opens when its trigger is pressed", async () => {
      render(
        <Popover title="Connection" trigger={<Button>Details</Button>}>
          Body
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      expect(screen.getByText("Body")).toBeInTheDocument();
    });

    it("takes focus itself when the pointer opens it, so no control shows a focus ring", async () => {
      render(
        <Popover trigger={<Button>Details</Button>}>
          <button type="button">First</button>
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      await waitFor(() => {
        expect(screen.getByRole("dialog")).toHaveFocus();
      });
    });

    it("leaves focus where it is when it opens quietly, by itself", async () => {
      const Quiet = ({ open }: { open: boolean }) => (
        <>
          <input aria-label="Page" />
          <Popover open={open} quiet trigger={<Button>Details</Button>}>
            Body
          </Popover>
        </>
      );
      const { rerender } = render(<Quiet open={false} />);
      screen.getByRole("textbox", { name: "Page" }).focus();

      rerender(<Quiet open />);

      await screen.findByText("Body");
      expect(screen.getByRole("textbox", { name: "Page" })).toHaveFocus();
    });

    it("still takes focus when the pointer opens it quietly", async () => {
      render(
        <Popover quiet trigger={<Button>Details</Button>}>
          Body
        </Popover>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      await waitFor(() => {
        expect(screen.getByRole("dialog")).toHaveFocus();
      });
    });

    it("focuses its first control when the keyboard opens it", async () => {
      render(
        <Popover trigger={<Button>Details</Button>}>
          <button type="button">First</button>
        </Popover>,
      );

      screen.getByRole("button", { name: "Details" }).focus();
      await userEvent.keyboard("{Enter}");

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "First" })).toHaveFocus();
      });
    });

    describe("with a tooltip", () => {
      it("names its trigger while the pointer rests on it", async () => {
        render(
          <Popover
            tooltip="Connection details"
            trigger={<Button label="Details">i</Button>}
          >
            Body
          </Popover>,
        );

        await restOn(screen.getByRole("button", { name: "Details" }));

        expect(screen.getByRole("tooltip")).toHaveTextContent(
          "Connection details",
        );
      });

      it("still opens when its trigger is pressed", async () => {
        render(
          <Popover
            tooltip="Connection details"
            trigger={<Button>Details</Button>}
          >
            Body
          </Popover>,
        );

        await userEvent.click(screen.getByRole("button", { name: "Details" }));

        expect(screen.getByText("Body")).toBeInTheDocument();
      });
    });

    describe("with triggers elsewhere", () => {
      it("opens from a trigger that shares its handle", async () => {
        const handle = createHandle();
        render(
          <>
            <Popover handle={handle}>Body</Popover>
            <Popover.Trigger
              handle={handle}
              render={<Button>Elsewhere</Button>}
            />
          </>,
        );

        await userEvent.click(
          screen.getByRole("button", { name: "Elsewhere" }),
        );

        expect(screen.getByText("Body")).toBeInTheDocument();
      });

      it("closes when that trigger is pressed again", async () => {
        const handle = createHandle();
        render(
          <>
            <Popover handle={handle} trigger={<Button>Here</Button>}>
              Body
            </Popover>
            <Popover.Trigger
              handle={handle}
              render={<Button>Elsewhere</Button>}
            />
          </>,
        );
        const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
        await userEvent.click(elsewhere);

        await userEvent.click(elsewhere);

        await waitFor(() => {
          expect(screen.queryByText("Body")).not.toBeInTheDocument();
        });
      });
    });

    describe("on a desktop of several screens", () => {
      afterEach(undrawPopups);

      it("stays on the screen of the trigger that opened it", async () => {
        const handle = createHandle();
        render(
          <>
            <div data-screen="DP-1">
              <Popover handle={handle} trigger={<Button>Here</Button>}>
                Body
              </Popover>
            </div>
            <div data-screen="DP-2">
              <Popover.Trigger
                handle={handle}
                render={<Button>Elsewhere</Button>}
              />
            </div>
          </>,
        );
        const here = screen.getByRole("button", { name: "Here" });
        const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
        drawAt(here, { height: 28, width: 28, x: 560, y: 0 });
        drawAt(here.parentElement as HTMLElement, {
          height: 800,
          width: 600,
          x: 0,
          y: 0,
        });
        drawAt(elsewhere, { height: 28, width: 28, x: 610, y: 0 });
        drawAt(elsewhere.parentElement as HTMLElement, {
          height: 800,
          width: 600,
          x: 600,
          y: 0,
        });
        drawPopups("dialog", { height: 100, width: 300 });

        await userEvent.click(elsewhere);

        await waitFor(() => {
          expect(panelRight()).toBeGreaterThanOrEqual(900);
        });
      });

      it("hangs under an anchor it is given in place of a trigger", async () => {
        const Anchored = ({ open }: { open: boolean }) => {
          const [anchor, setAnchor] = useState<HTMLElement | null>(null);
          return (
            <>
              <span data-testid="anchor" ref={setAnchor} />
              <Popover align="end" anchor={anchor} open={open}>
                Body
              </Popover>
            </>
          );
        };
        const { rerender } = render(<Anchored open={false} />);
        drawAt(screen.getByTestId("anchor"), {
          height: 0,
          width: 0,
          x: 800,
          y: 40,
        });
        drawPopups("dialog", { height: 100, width: 300 });

        rerender(<Anchored open />);

        await waitFor(() => {
          expect(panelRight()).toBe(800);
        });
      });

      it("stays on its trigger's screen", async () => {
        render(
          <div data-screen="DP-1">
            <Popover trigger={<Button>Details</Button>}>Body</Popover>
          </div>,
        );
        const trigger = screen.getByRole("button", { name: "Details" });
        drawAt(trigger, { height: 28, width: 28, x: 560, y: 0 });
        drawAt(trigger.parentElement as HTMLElement, {
          height: 800,
          width: 600,
          x: 0,
          y: 0,
        });
        drawPopups("dialog", { height: 100, width: 300 });

        await userEvent.click(trigger);

        await waitFor(() => {
          expect(panelRight()).toBeLessThanOrEqual(600);
        });
      });

      it("takes a share of its screen's height, and nearly all of it when tall", async () => {
        const caps = async (tall: boolean) => {
          const { unmount } = render(
            <div data-screen="DP-1">
              <Popover tall={tall} trigger={<Button>Details</Button>}>
                Body
              </Popover>
            </div>,
          );
          const trigger = screen.getByRole("button", { name: "Details" });
          drawAt(trigger.parentElement as HTMLElement, {
            height: 800,
            width: 600,
            x: 0,
            y: 0,
          });
          await userEvent.click(trigger);
          const cap = screen
            .getByRole("dialog")
            .parentElement?.style.getPropertyValue("--screen-cap");
          unmount();
          return cap;
        };

        expect([await caps(false), await caps(true)]).toStrictEqual([
          "480px",
          "720px",
        ]);
      });
    });

    // Its padding counts, so a pointer on its way to a control holds it too.
    it("says when the pointer comes onto it and leaves, padding included", async () => {
      const hovers: boolean[] = [];
      render(
        <Popover
          onHoverChange={(hovered) => {
            hovers.push(hovered);
          }}
          open
        >
          Body
        </Popover>,
      );
      const panel = screen.getByRole("dialog");
      await userEvent.hover(panel);
      await userEvent.unhover(panel);
      expect(hovers).toStrictEqual([true, false]);
    });

    it("gives focus back to its trigger as it closes", async () => {
      render(<Popover trigger={<Button>Details</Button>}>Body</Popover>);
      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      await userEvent.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Details" })).toHaveFocus();
      });
    });

    it("leaves focus on nothing where a PopoverReturnsFocus says so", async () => {
      render(
        <PopoverReturnsFocus value={false}>
          <Popover trigger={<Button>Details</Button>}>Body</Popover>
        </PopoverReturnsFocus>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      await userEvent.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByText("Body")).not.toBeInTheDocument();
      });
      expect(document.body).toHaveFocus();
    });

    it("gives focus back to a trigger inside another panel all the same", async () => {
      render(
        <PopoverReturnsFocus value={false}>
          <Popover trigger={<Button>Details</Button>}>
            <Popover trigger={<Button>More</Button>}>Rest</Popover>
          </Popover>
        </PopoverReturnsFocus>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Details" }));
      await userEvent.click(screen.getByRole("button", { name: "More" }));

      await userEvent.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "More" })).toHaveFocus();
      });
    });

    describe("where a PopoverTakesKeyboard says how to take the keyboard", () => {
      /** How many popovers hold the keyboard. */
      const keyboard = () => {
        const held = { by: 0 };
        const take = () => {
          held.by += 1;
          return () => {
            held.by -= 1;
          };
        };
        return { held, take };
      };

      it("takes it while open, once for the panels inside it", async () => {
        const { held, take } = keyboard();
        render(
          <PopoverTakesKeyboard value={take}>
            <Popover trigger={<Button>Details</Button>}>
              <Popover trigger={<Button>More</Button>}>Rest</Popover>
            </Popover>
          </PopoverTakesKeyboard>,
        );
        await userEvent.click(screen.getByRole("button", { name: "Details" }));
        await userEvent.click(screen.getByRole("button", { name: "More" }));
        expect(held.by).toBe(1);

        await userEvent.keyboard("{Escape}{Escape}");
        await waitFor(() => {
          expect(held.by).toBe(0);
        });
      });

      it("gives it back as its owner closes it", async () => {
        const { held, take } = keyboard();
        const Owned = () => {
          const [open, setOpen] = useState(false);
          return (
            <PopoverTakesKeyboard value={take}>
              <Popover
                onOpenChange={setOpen}
                open={open}
                trigger={<Button>Details</Button>}
              >
                <Button
                  onClick={() => {
                    setOpen(false);
                  }}
                >
                  Choose
                </Button>
              </Popover>
            </PopoverTakesKeyboard>
          );
        };
        render(<Owned />);
        await userEvent.click(screen.getByRole("button", { name: "Details" }));
        expect(held.by).toBe(1);

        await userEvent.click(screen.getByRole("button", { name: "Choose" }));
        expect(held.by).toBe(0);
      });

      it("leaves it for one that opens by itself", async () => {
        const { held, take } = keyboard();
        render(
          <PopoverTakesKeyboard value={take}>
            <Popover open quiet trigger={<Button>Details</Button>}>
              Body
            </Popover>
          </PopoverTakesKeyboard>,
        );
        await screen.findByText("Body");
        expect(held.by).toBe(0);
      });
    });

    it("closes when focus moves to something outside it", async () => {
      // Focus moves at once, which also logs a focus thief; that has its own
      // test below.
      const errors = spyOnConsoleError().mockImplementation(() => undefined);
      render(
        <>
          <Popover title="Connection" trigger={<Button>Details</Button>}>
            Body
          </Popover>
          <button type="button">Elsewhere</button>
        </>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      act(() => {
        screen.getByRole("button", { name: "Elsewhere" }).focus();
      });

      await waitForElementToBeRemoved(() => screen.queryByText("Body"));
      errors.mockRestore();
    });

    it("stays open when the focus it opened over comes back to the document", async () => {
      // As a press on it does while the keyboard is in a page's `<webview>`:
      // the document says the focus it already had before the press arrives.
      const asked: boolean[] = [];
      const Quiet = ({ open }: { open: boolean }) => (
        <>
          <input aria-label="Page" />
          <Popover
            onOpenChange={(open) => {
              asked.push(open);
            }}
            open={open}
            quiet
            title="Downloads"
          >
            Body
          </Popover>
        </>
      );
      const { rerender } = render(<Quiet open={false} />);
      const page = screen.getByRole("textbox", { name: "Page" });
      page.focus();
      rerender(<Quiet open />);
      await screen.findByText("Body");

      fireEvent.focusOut(page);
      fireEvent.focusIn(page);

      expect(asked).toStrictEqual([]);
    });

    it("closes when focus goes back to what it left for the panel", async () => {
      const errors = spyOnConsoleError().mockImplementation(() => undefined);
      const asked: boolean[] = [];
      render(
        <>
          <input aria-label="Page" />
          <Popover
            onOpenChange={(open) => {
              asked.push(open);
            }}
            title="Downloads"
            trigger={<Button>Details</Button>}
          >
            <button type="button">Inside</button>
          </Popover>
        </>,
      );
      const page = screen.getByRole("textbox", { name: "Page" });
      page.focus();
      await userEvent.click(screen.getByRole("button", { name: "Details" }));
      act(() => {
        screen.getByRole("button", { name: "Inside" }).focus();
      });

      act(() => {
        page.focus();
      });

      expect(asked).toStrictEqual([true, false]);
      errors.mockRestore();
    });

    describe("while something waits on its answer", () => {
      /** An open one beside something else, and what it asks of its owner. */
      const renderPersistent = () => {
        const asked: boolean[] = [];
        render(
          <>
            <button type="button">Elsewhere</button>
            <Popover
              onOpenChange={(open) => {
                asked.push(open);
              }}
              open
              persistent
              title="Site permissions"
            >
              Body
            </Popover>
          </>,
        );
        return asked;
      };

      it("stays open as the user presses something else", async () => {
        const asked = renderPersistent();
        await userEvent.click(
          screen.getByRole("button", { name: "Elsewhere" }),
        );
        expect(asked).toStrictEqual([]);
      });

      it("closes on Escape", async () => {
        const asked = renderPersistent();
        await userEvent.keyboard("{Escape}");
        expect(asked).toStrictEqual([false]);
      });

      // Such as in an address field, which puts its address back.
      it("leaves an Escape pressed in something else to that", async () => {
        const asked = renderPersistent();
        await waitFor(() => {
          expect(screen.getByRole("dialog")).toHaveFocus();
        });
        act(() => {
          screen.getByRole("button", { name: "Elsewhere" }).focus();
        });
        await userEvent.keyboard("{Escape}");
        expect(asked).toStrictEqual([]);
      });
    });

    describe("what it says when focus leaves", () => {
      /** Opens it, moves focus out `after` ms later, and gives what it logged. */
      const loggedWhenFocusLeaves = async (after: number) => {
        const errors = spyOnConsoleError().mockImplementation(() => undefined);
        // Holds `performance.now` too, which the popover times this by.
        jest.useFakeTimers();
        try {
          render(
            <>
              <Popover title="Connection" trigger={<Button>Details</Button>}>
                Body
              </Popover>
              <button className="thief" id="elsewhere" type="button">
                Elsewhere
              </button>
            </>,
          );
          // `userEvent` would move the clock.
          fireEvent.click(screen.getByRole("button", { name: "Details" }));
          act(() => {
            jest.advanceTimersByTime(after);
          });
          act(() => {
            screen.getByRole("button", { name: "Elsewhere" }).focus();
          });
          jest.useRealTimers();

          await waitForElementToBeRemoved(() => screen.queryByText("Body"));
          return errors.mock.calls.map(([line]) => String(line));
        } finally {
          jest.useRealTimers();
          errors.mockRestore();
        }
      };

      it("names what took focus when that shuts it as it opens", async () => {
        expect(await loggedWhenFocusLeaves(299)).toStrictEqual([
          "Popover: button#elsewhere.thief took focus 299 ms after the panel opened, which shut it",
        ]);
      });

      it("says nothing when the user moves on later", async () => {
        expect(await loggedWhenFocusLeaves(300)).toStrictEqual([]);
      });
    });

    it("asks nothing of its owner when focus moves while it is closed", () => {
      // Its panel lingers while closed: kept mounted, or playing its closing
      // transition. A close asked for then would close a popover the same
      // owner opened in its place, such as the tray's next extension popup.
      const asked: boolean[] = [];
      render(
        <>
          <Popover
            keepMounted
            onOpenChange={(open) => {
              asked.push(open);
            }}
            open={false}
            title="Connection"
          >
            Body
          </Popover>
          <button type="button">Elsewhere</button>
        </>,
      );

      act(() => {
        screen.getByRole("button", { name: "Elsewhere" }).focus();
      });

      expect(asked).toStrictEqual([]);
    });

    it("stays open when focus moves within it", async () => {
      render(
        <Popover title="Connection" trigger={<Button>Details</Button>}>
          <button type="button">Inside</button>
        </Popover>,
      );
      await userEvent.click(screen.getByRole("button", { name: "Details" }));

      act(() => {
        screen.getByRole("button", { name: "Inside" }).focus();
      });

      expect(screen.getByRole("button", { name: "Inside" })).toBeVisible();
    });

    it("stays open while a select inside it is used, though its list is drawn elsewhere", async () => {
      const user = userEvent.setup();
      render(
        <Popover title="Connection" trigger={<Button>Details</Button>}>
          <Select
            aria-label="Port"
            defaultValue="speakers"
            options={[
              { label: "Speakers", value: "speakers" },
              { label: "Headphones", value: "headphones" },
            ]}
          />
        </Popover>,
      );
      await user.click(screen.getByRole("button", { name: "Details" }));

      await choose(user, "Port", "Headphones");

      expect(screen.getByRole("combobox", { name: "Port" })).toHaveTextContent(
        "Headphones",
      );
    });
  });
});

/** The open panel's right edge. Panels are drawn 300px wide. */
const panelRight = () => popupLeft("dialog") + 300;
