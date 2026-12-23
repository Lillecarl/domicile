import { describe, expect, jest, test } from "bun:test";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { CopyButton } from "./CopyButton";

const HEREDOC = `sudo tee /etc/yum.repos.d/domicile.repo <<'REPO'
[domicile]
name="Domicile"
REPO`;

describe("CopyButton", () => {
  test("copies the text as given and says so", async () => {
    const copied = new Promise<string>((resolve) => {
      render(
        <CopyButton
          text={HEREDOC}
          write={(text) => {
            resolve(text);
            return Promise.resolve();
          }}
        />,
      );
    });

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(await copied).toBe(HEREDOC);
    expect(
      await screen.findByRole("button", { name: "Copied" }),
    ).toBeInTheDocument();
  });

  // On fake timers, so the test waits on no clock.
  test("goes back to Copy after two seconds, so it can be pressed again", async () => {
    jest.useFakeTimers();
    try {
      render(<CopyButton text="ls" write={() => Promise.resolve()} />);

      await userEvent
        .setup({ advanceTimers: jest.advanceTimersByTime })
        .click(screen.getByRole("button", { name: "Copy" }));
      // The write resolves in a promise.
      await act(() => Promise.resolve());
      expect(screen.getByRole("button", { name: "Copied" })).toBeVisible();

      act(() => {
        jest.advanceTimersByTime(2000);
      });
      expect(screen.getByRole("button", { name: "Copy" })).toBeVisible();
    } finally {
      jest.useRealTimers();
    }
  });

  test("says when the clipboard refused", async () => {
    render(
      <CopyButton
        text="ls"
        write={() => Promise.reject(new Error("denied"))}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));

    expect(
      await screen.findByRole("button", { name: "Copy failed" }),
    ).toBeInTheDocument();
  });
});
