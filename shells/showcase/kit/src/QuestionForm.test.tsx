import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";

import { QuestionForm } from "./QuestionForm";
import type { Question, Values } from "./question";
import { Field } from "./question";

const asked = (fields: Partial<Question> = {}, active = true) => {
  const calls: unknown[] = [];
  render(
    <QuestionForm
      active={active}
      question={{
        details: ["/home/ada/map.svg"],
        dismiss: () => {
          calls.push("dismiss");
        },
        fields: [],
        message: "It can change it.",
        others: [
          {
            label: "Not now",
            run: () => {
              calls.push("not now");
            },
          },
        ],
        title: "Edit map.svg?",
        yes: {
          label: "Allow",
          run: (values) => {
            calls.push(values);
          },
        },
        ...fields,
      }}
    />,
  );
  return calls;
};

afterEach(() => {
  setSystemTime();
});

describe("QuestionForm", () => {
  it("takes no yes that grants something before it could be read", () => {
    const start = Date.now();
    setSystemTime(start);
    const calls = asked({ grants: true });
    const yes = screen.getByRole("button", { name: "Allow" });
    fireEvent.click(yes);
    setSystemTime(start + 499);
    fireEvent.click(yes);
    expect(calls).toEqual([]);

    setSystemTime(start + 500);
    fireEvent.click(yes);
    expect(calls).toEqual([{}]);
  });

  it("takes any other yes, and a no, at once", () => {
    setSystemTime(Date.now());
    const calls = asked();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(calls).toEqual([{}, "not now"]);
  });

  it("says what is asked, and answers with every field", () => {
    const calls = asked({
      fields: [
        Field.Text({ initial: "ada", label: "Username", name: "user" }),
        Field.Secret({ initial: "", label: "Password", name: "word" }),
        Field.Toggle({ initial: "", label: "Remember", name: "remember" }),
        Field.Choice({ initial: "b", label: "Door", name: "door" }, [
          { label: "Left", value: "a" },
          { label: "Right", value: "b" },
        ]),
      ],
    });
    expect(screen.getByRole("dialog", { name: "Edit map.svg?" })).toBeVisible();
    expect(screen.getByText("/home/ada/map.svg")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "hush" },
    });
    fireEvent.click(screen.getByLabelText("Remember"));
    fireEvent.click(screen.getByLabelText("Left"));
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(calls).toEqual([
      { door: "a", remember: "yes", user: "ada", word: "hush" },
    ]);
  });

  it("takes its other answers, and Escape", () => {
    const calls = asked();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(calls).toEqual(["not now", "dismiss"]);
  });

  it("gives its other answers and Escape every field too", () => {
    const calls: unknown[] = [];
    const heard = (values: Values) => {
      calls.push(values);
    };
    asked({
      dismiss: heard,
      fields: [Field.Toggle({ initial: "", label: "Always", name: "always" })],
      others: [{ label: "No", run: heard }],
    });
    fireEvent.click(screen.getByLabelText("Always"));
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(calls).toEqual([{ always: "yes" }, { always: "yes" }]);
  });

  it("starts in its first field, or on yes", () => {
    asked();
    expect(screen.getByRole("button", { name: "Allow" })).toHaveFocus();
  });

  it("starts on no button or field where yes grants something", () => {
    asked({
      fields: [
        Field.Toggle({ initial: "", label: "Always", name: "remember" }),
      ],
      grants: true,
    });
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("leaves the keyboard alone in a window the user is not in", () => {
    asked({}, false);
    expect(document.body).toHaveFocus();
  });
});
