import { describe, expect, it } from "bun:test";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type { ReactNode } from "react";
import { Fragment } from "react";
import { css } from "../styled-system/css";
import { PanelKeyboardContext } from "./panel-keyboard";
import { TopBar } from "./TopBar";

const EMPTY = { center: [], left: [], right: [] };

describe("TopBar", () => {
  // The window with the keyboard takes the focus back only from nothing.
  describe("the focus after a press", () => {
    const item = (shown: ReactNode) => (
      <TopBar
        layout={{ ...EMPTY, right: [<Fragment key="item">{shown}</Fragment>] }}
      />
    );

    it("leaves a button that opens nothing", async () => {
      render(item(<Button>2</Button>));

      await userEvent.click(screen.getByRole("button", { name: "2" }));

      expect(document.body).toHaveFocus();
    });

    it.each(["MouseMiddle", "MouseRight"])(
      "leaves a button pressed with %s",
      async (key) => {
        render(item(<Button>2</Button>));

        await userEvent.pointer({
          keys: `[${key}]`,
          target: screen.getByRole("button", { name: "2" }),
        });

        expect(document.body).toHaveFocus();
      },
    );

    it("stays in the panel a button opens, then goes with it", async () => {
      render(item(<Popover trigger={<Button>Sound</Button>}>Volume</Popover>));

      await userEvent.click(screen.getByRole("button", { name: "Sound" }));
      expect(screen.getByRole("dialog")).toHaveFocus();
      await userEvent.keyboard("{Escape}");

      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(document.body).toHaveFocus();
    });

    it("takes the keyboard off the windows while a panel is open", async () => {
      const held = { by: 0 };
      render(
        <PanelKeyboardContext
          value={() => {
            held.by += 1;
            return () => {
              held.by -= 1;
            };
          }}
        >
          {item(<Popover trigger={<Button>Sound</Button>}>Volume</Popover>)}
        </PanelKeyboardContext>,
      );

      await userEvent.click(screen.getByRole("button", { name: "Sound" }));
      expect(held.by).toBe(1);
      await userEvent.keyboard("{Escape}");
      expect(held.by).toBe(0);
    });

    it("stays on a control pressed in a panel", async () => {
      render(
        item(
          <Popover trigger={<Button>Sound</Button>}>
            <Button>Mute</Button>
          </Popover>,
        ),
      );
      await userEvent.click(screen.getByRole("button", { name: "Sound" }));

      await userEvent.click(screen.getByRole("button", { name: "Mute" }));

      expect(screen.getByRole("button", { name: "Mute" })).toHaveFocus();
    });
  });

  it("lays out each column's items in order", () => {
    render(
      <TopBar
        layout={{
          center: [<span key="clock">clock</span>],
          left: [<span key="a">a</span>, <span key="b">b</span>],
          right: [<span key="c">c</span>],
        }}
      />,
    );

    expect(
      [...screen.getByRole("banner").children].map(
        (column) => column.textContent,
      ),
    ).toEqual(["ab", "clock", "c"]);
  });

  it("spaces the right column's items evenly, wider than the buttons' insets", () => {
    // Most items are 28px buttons around a 15px icon, so the space seen
    // between icons is the gap plus two 6.5px insets. Each item carries half
    // the gap on each side, so it closes with the item; the column pulls its
    // ends in by as much.
    const { container } = render(
      <TopBar layout={{ ...EMPTY, right: [<span key="c">c</span>] }} />,
    );

    const column = container.querySelector("header")?.lastElementChild;
    expect(column?.className).toContain(css({ marginInline: -2 }));
    expect(column?.firstElementChild?.firstElementChild?.className).toContain(
      css({ paddingInline: 2 }),
    );
  });

  it("grows the right column's items leftward, so their right edges stay put", () => {
    // A panel hung from an item's end then stays put as the item resizes.
    const { container } = render(
      <TopBar layout={{ ...EMPTY, right: [<span key="c">c</span>] }} />,
    );

    const column = container.querySelector("header")?.lastElementChild;
    expect(column?.firstElementChild?.className).toContain(
      css({ justifyContent: "flex-end" }),
    );
  });

  it("lets only the items beside the open middle spill into it as they resize", () => {
    // The left column's last item and the right column's first have nothing
    // beside them, so motion inside them, like the workspace switcher's
    // slide, is not cut off while they ease.
    const { container } = render(
      <TopBar
        layout={{
          ...EMPTY,
          left: [<span key="a">a</span>, <span key="b">b</span>],
          right: [<span key="c">c</span>, <span key="d">d</span>],
        }}
      />,
    );

    const [left, , right] = container.querySelector("header")?.children ?? [];
    const spills = (slot: Element | undefined) =>
      slot?.className.includes(css({ overflowX: "visible" }));
    expect(spills(left?.children[0])).toBe(false);
    expect(spills(left?.children[1])).toBe(true);
    expect(spills(right?.children[0])).toBe(true);
    expect(spills(right?.children[1])).toBe(false);
  });

  it("eases an item out when it stops showing anything", async () => {
    const Sharing = ({ shown }: { shown: boolean }) =>
      shown ? <button type="button">Sharing screen</button> : null;
    const bar = (shown: boolean) => (
      <TopBar
        layout={{ ...EMPTY, right: [<Sharing key="s" shown={shown} />] }}
      />
    );
    const { rerender } = render(bar(true));

    rerender(bar(false));
    await act(() => Promise.resolve());

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("banner")).toHaveTextContent("Sharing screen");
  });

  it("draws its text in onPhoto, with a shadow to keep it off the wallpaper", () => {
    // The bar has no background, so the shadow separates text from the
    // wallpaper. Checked by declarations because Panda hashes class names.
    const { container } = render(<TopBar layout={EMPTY} />);

    const bar = container.querySelector("header");
    expect(bar?.className).toContain(css({ color: "onPhoto" }));
    expect(bar?.className).toContain(css({ textShadow: "textOverPhoto" }));
  });

  it("gives its icons the dark theme's colors in both, as its scrim is dark", () => {
    const { container } = render(<TopBar layout={EMPTY} />);

    expect(container.querySelector("header")).toHaveAttribute(
      "data-tone",
      "overPhoto",
    );
  });

  it("hangs a scrim below itself so the text survives a bright wallpaper", () => {
    // The text shadow alone is too thin for a bright wallpaper. The scrim
    // extends below the bar so the gradient is not weakest under the text,
    // so it is a separate layer that ignores the pointer.
    const { container } = render(<TopBar layout={EMPTY} />);

    expect(container.querySelector("header")?.className).toContain(
      css({
        "&::before": {
          backgroundImage: "{gradients.scrimOverPhoto}",
          content: '""',
          insetBlockEnd: -4,
          insetBlockStart: 0,
          insetInline: 0,
          pointerEvents: "none",
          position: "absolute",
          zIndex: -1,
        },
      }),
    );
  });
});
