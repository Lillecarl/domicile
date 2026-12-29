import { describe, expect, it } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLayoutEffect, useRef } from "react";

import { css } from "../styled-system/css";
import { PageModal } from "./PageModal";
import { PageModalReachContext } from "./page-modal-reach";

describe("PageModal", () => {
  // It sits at the top of the page that asked, so it grows from there.
  it("springs in over the page that asked", () => {
    render(
      <PageModal
        footer={undefined}
        onDismiss={() => undefined}
        onSubmit={() => undefined}
        title="Leave site?"
      />,
    );

    expect(screen.getByRole("alertdialog").className).toContain(
      css({
        transition:
          "opacity {durations.normal} {easings.out}, transform {durations.springs.smooth} {easings.springs.smooth}",
      }),
    );
  });

  // Enter held as an alert opens would answer it, and each one after it.
  it("isn't answered by a key held since before it opened", () => {
    render(
      <PageModal
        footer={<button type="submit">OK</button>}
        onDismiss={() => undefined}
        onSubmit={() => undefined}
        title="Leave site?"
      />,
    );
    const button = screen.getByRole("button", { name: "OK" });

    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(
      false,
    );
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
  });

  // Screen readers hide everything outside an `aria-modal` dialog, and only
  // the page waits on this one.
  it("does not claim the whole desktop", () => {
    render(
      <PageModal
        footer={undefined}
        onDismiss={() => undefined}
        onSubmit={() => undefined}
        title="Leave site?"
      />,
    );

    expect(screen.getByRole("alertdialog")).not.toHaveAttribute("aria-modal");
  });

  // The window hands the keyboard to its page as the question closes. The
  // panel gave it to whatever had it last instead, such as another window's
  // address bar.
  it("leaves the keyboard where its window puts it in a small window", async () => {
    const { rerender } = render(<SmallWindow asks={false} />);
    await userEvent.click(
      screen.getByRole("textbox", { name: "Another window's address" }),
    );
    rerender(<SmallWindow asks />);
    const ok = await screen.findByRole("button", { name: "OK" });
    ok.focus();

    rerender(<SmallWindow asks={false} />);

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    await Bun.sleep(50);
    expect(screen.getByRole("textbox", { name: "Page's field" })).toHaveFocus();
  });
});

const REACH = { isPrivate: false, ref: () => undefined };

/** A window that asks in a panel, and focuses its page as it is answered. */
const SmallWindow = ({ asks }: { asks: boolean }) => {
  const page = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!asks) {
      page.current?.focus();
    }
  }, [asks]);
  return (
    <PageModalReachContext value={REACH}>
      <input aria-label="Another window's address" />
      <input aria-label="Page's field" ref={page} />
      {asks && (
        <PageModal
          footer={<button type="submit">OK</button>}
          onDismiss={() => undefined}
          onSubmit={() => undefined}
          title="Saved"
        />
      )}
    </PageModalReachContext>
  );
};
