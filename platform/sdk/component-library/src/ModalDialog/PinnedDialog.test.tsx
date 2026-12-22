import { describe, expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { Input } from "../Input/Input";
import { DisplayProvider } from "../Screen/DisplayProvider";
import type { Display, DisplaySource } from "../Screen/display-source";
import { ModalDialog, PinnedDialog } from "./ModalDialog";

const LEFT: Display = {
  name: "left",
  position: [0, 0],
  scale: 1,
  size: [1920, 1080],
};
const RIGHT: Display = {
  name: "right",
  position: [1920, 0],
  scale: 1,
  size: [1280, 1024],
};

/** A desk whose monitors come and go. */
const desk = () => {
  let told: ((displays: readonly Display[]) => void) | undefined;
  const source: DisplaySource = {
    displays: [LEFT, RIGHT],
    onDisplays: (listener) => {
      told = listener;
      return () => undefined;
    },
  };
  return {
    source,
    tell: (displays: readonly Display[]) => {
      act(() => {
        told?.(displays);
      });
    },
  };
};

type PinProps = Omit<ComponentProps<typeof PinnedDialog>, "children" | "open">;

/** A dialog pinned over a desk with a field of its own. */
const Desk = ({
  closed,
  source,
  ...pin
}: PinProps & { closed?: string[]; source: DisplaySource }) => (
  <DisplayProvider source={source}>
    <input aria-label="Terminal" />
    <PinnedDialog open {...pin}>
      {(at) => (
        <ModalDialog
          onOpenChange={() => {
            closed?.push("closed");
          }}
          open
          screen={at}
          title="Settings"
          wide={pin.wide}
        >
          <Input aria-label="Name" />
        </ModalDialog>
      )}
    </PinnedDialog>
  </DisplayProvider>
);

/** The left edge of the dialog's screen. */
const leftEdge = () => screen.getByRole("dialog").parentElement?.style.left;

const ELSEWHERE = { screen: "right", takesDialogs: false };

const backdrop = () => {
  const found = document.querySelector<HTMLElement>("[data-backdrop]");
  if (found === null) {
    throw new Error("test: no backdrop");
  } else {
    return found;
  }
};

describe(PinnedDialog, () => {
  it("stays where it opened as the focus moves", () => {
    const { source } = desk();
    const { rerender } = render(<Desk focused="left" source={source} />);
    rerender(<Desk focused="right" source={source} />);
    expect(leftEdge()).toBe("0px");
  });

  it("covers only its own screen, so the others take presses", () => {
    const { source } = desk();
    render(<Desk focused="left" source={source} />);
    // The popup's box alone, without base-ui's clear sheet over the page.
    expect(
      screen
        .getAllByRole("presentation", { hidden: true })
        .filter((element) => !element.hasAttribute("data-backdrop")),
    ).toHaveLength(1);
    expect(backdrop().style.width).toBe("1920px");
  });

  it("holds the keyboard until the user goes to another screen", () => {
    const { source } = desk();
    const holds: string[] = [];
    const hold = (at: string | undefined) => {
      holds.push(`held ${String(at)}`);
      return () => {
        holds.push("released");
      };
    };
    const { rerender } = render(
      <Desk focused="left" hold={hold} source={source} />,
    );
    expect(holds).toEqual(["held left"]);
    rerender(
      <Desk focused="right" hold={hold} source={source} visit={ELSEWHERE} />,
    );
    expect(holds).toEqual(["held left", "released"]);
    rerender(
      <Desk focused="left" hold={hold} source={source} visit={ELSEWHERE} />,
    );
    expect(holds).toEqual(["held left", "released", "held left"]);
  });

  it("says when the user goes to another screen", async () => {
    const { source } = desk();
    const left = await new Promise((resolve) => {
      const onAway = () => {
        resolve("left");
      };
      const { rerender } = render(
        <Desk focused="left" onAway={onAway} source={source} />,
      );
      rerender(
        <Desk
          focused="right"
          onAway={onAway}
          source={source}
          visit={ELSEWHERE}
        />,
      );
    });
    expect(left).toBe("left");
  });

  it("leaves Escape and the focus to the other screen while the user is there", async () => {
    const { source } = desk();
    const closed: string[] = [];
    const { rerender } = render(
      <Desk closed={closed} focused="left" source={source} />,
    );
    await userEvent.click(screen.getByRole("textbox", { name: "Name" }));
    rerender(
      <Desk
        closed={closed}
        focused="right"
        source={source}
        visit={ELSEWHERE}
      />,
    );
    await userEvent.click(screen.getByRole("textbox", { name: "Terminal" }));
    await userEvent.keyboard("{Escape}");
    expect(closed).toEqual([]);
    expect(screen.getByRole("textbox", { name: "Terminal" })).toHaveFocus();
  });

  it("gives its field the focus back when the user returns", async () => {
    const { source } = desk();
    const { rerender } = render(<Desk focused="left" source={source} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Name" }), "a");
    rerender(<Desk focused="right" source={source} visit={ELSEWHERE} />);
    await userEvent.click(screen.getByRole("textbox", { name: "Terminal" }));
    rerender(<Desk focused="left" source={source} visit={ELSEWHERE} />);
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
    // The same field, with what was typed.
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveValue("a");
  });

  it("takes the keyboard back from a press on it", async () => {
    // A finger returns without the focus following it there first.
    const { source } = desk();
    const { rerender } = render(
      <Desk focused="right" opensOn="left" source={source} />,
    );
    await userEvent.click(screen.getByRole("textbox", { name: "Name" }));
    rerender(
      <Desk focused="right" opensOn="left" source={source} visit={ELSEWHERE} />,
    );
    const terminal = screen.getByRole("textbox", { name: "Terminal" });
    await userEvent.click(terminal);
    fireEvent.pointerDown(backdrop());
    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("moves off a screen that is unplugged", () => {
    const { source, tell } = desk();
    const { rerender } = render(<Desk focused="right" source={source} />);
    expect(leftEdge()).toBe("1920px");
    tell([LEFT]);
    rerender(<Desk focused="left" source={source} />);
    expect(leftEdge()).toBe("0px");
  });

  it("covers every screen when it is wide, on the one it opened on", () => {
    const { source } = desk();
    render(<Desk focused="right" source={source} wide />);
    expect(leftEdge()).toBe("1920px");
    expect(backdrop().style.left).toBe("");
  });
});
