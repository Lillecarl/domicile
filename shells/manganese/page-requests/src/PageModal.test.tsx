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

  // Past its last button is the window's title bar, where Escape would no
  // longer cancel it.
  it("keeps Tab among its own controls, both ways", async () => {
    render(
      <>
        <button type="button">Close window</button>
        <PageModal
          footer={
            <>
              <button type="button">Cancel</button>
              <button type="submit">Leave</button>
              <button disabled type="button">
                Wait
              </button>
            </>
          }
          onDismiss={() => undefined}
          onSubmit={() => undefined}
          ref={(dialog) => {
            dialog?.focus();
          }}
          title="Leave site?"
        >
          <input aria-label="Reason" />
        </PageModal>
        <button type="button">New tab</button>
      </>,
    );
    const reason = screen.getByRole("textbox", { name: "Reason" });
    const leave = screen.getByRole("button", { name: "Leave" });

    // From the dialog itself.
    await userEvent.tab({ shift: true });
    expect(leave).toHaveFocus();
    await userEvent.tab();
    expect(reason).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(leave).toHaveFocus();
  });

  // The arrow keys scroll what has focus, so without a stop on it the rest of
  // a long message is out of a keyboard's reach.
  it("stops at a message too long to show, and not at a short one", async () => {
    render(
      <PageModal
        footer={<button type="submit">OK</button>}
        message="Every line of it"
        onDismiss={() => undefined}
        onSubmit={() => undefined}
        title="A site says"
      />,
    );
    const message = screen.getByText("Every line of it");
    const ok = screen.getByRole("button", { name: "OK" });
    ok.focus();
    await userEvent.tab();
    expect(ok).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(ok).toHaveFocus();

    Object.defineProperties(message, {
      clientHeight: { value: 320 },
      scrollHeight: { value: 900 },
    });

    await userEvent.tab({ shift: true });
    expect(message).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(ok).toHaveFocus();
    await userEvent.tab();
    expect(message).toHaveFocus();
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
