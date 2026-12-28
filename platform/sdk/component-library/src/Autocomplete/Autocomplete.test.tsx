import { describe, expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { css } from "../../styled-system/css";
import { Button } from "../Button/Button";

import type { Suggestion } from "./Autocomplete";
import { Autocomplete } from "./Autocomplete";

const SITES: readonly Suggestion<string>[] = [
  {
    description: "Visited",
    label: "docs.example.com",
    text: "https://docs.example.com",
    value: "https://docs.example.com",
  },
  {
    description: "Visited",
    label: "example.com",
    text: "https://example.com",
    value: "https://example.com",
  },
];

/** A controlled field, as a consumer uses it. */
const Driven = ({
  autoHighlight = false,
  onHighlighted,
  onSelected,
  suggestions = SITES,
}: {
  autoHighlight?: boolean | undefined;
  onHighlighted?: ((value: string | undefined) => void) | undefined;
  onSelected?: ((value: string) => void) | undefined;
  suggestions?: readonly Suggestion<string>[] | undefined;
}) => {
  const [value, setValue] = useState("");
  return (
    <Autocomplete
      aria-label="Address"
      autoHighlight={autoHighlight}
      emptyMessage="Nothing to suggest"
      onSuggestionHighlighted={onHighlighted}
      onSuggestionTaken={onSelected}
      onValueChange={setValue}
      suggestions={suggestions}
      value={value}
    />
  );
};

describe(Autocomplete, () => {
  describe("rendering", () => {
    it("puts the controls it is given at the inline start, where they can be pressed", async () => {
      // Unlike `prefixIcon`, these take pointer input, e.g. a browser's site
      // indicator.
      const pressed: string[] = [];
      render(
        <Autocomplete
          aria-label="Address"
          prefixButtons={
            <Button
              label="Connection"
              onClick={() => {
                pressed.push("connection");
              }}
              size="sm"
              variant="ghost"
            >
              <span>lock</span>
            </Button>
          }
          suggestions={SITES}
        />,
      );

      await userEvent.click(screen.getByRole("button", { name: "Connection" }));

      expect(pressed).toStrictEqual(["connection"]);
    });

    it("draws a filled field on a tint with no edge at rest", () => {
      render(<Autocomplete aria-label="Address" filled suggestions={SITES} />);

      const field = screen.getByRole("combobox").parentElement?.parentElement;
      expect(field?.className).toContain(css({ backgroundColor: "card" }));
      expect(field?.className).toContain(css({ borderColor: "transparent" }));
    });

    it("draws its resting text over the field, for sighted people only", () => {
      render(
        <Autocomplete
          aria-label="Address"
          resting={<span>example.com, shortened</span>}
          suggestions={SITES}
          value="https://example.com"
        />,
      );

      expect(screen.getByRole("combobox")).toHaveValue("https://example.com");
      expect(
        screen.getByText("example.com, shortened").closest("[aria-hidden]"),
      ).toBeInTheDocument();
    });

    it("starts from its default value", () => {
      render(
        <Autocomplete
          aria-label="Address"
          defaultValue="example.com"
          suggestions={SITES}
        />,
      );

      expect(screen.getByRole("combobox")).toHaveValue("example.com");
    });

    it("shows the value it is given and no list until the user types", () => {
      render(<Driven />);

      expect(screen.getByRole("combobox", { name: "Address" })).toHaveValue("");
      expect(screen.queryByText("docs.example.com")).not.toBeInTheDocument();
    });
  });

  describe("interactions", () => {
    it("offers its suggestions once the user types", async () => {
      render(<Driven />);

      await userEvent.type(
        screen.getByRole("combobox", { name: "Address" }),
        "doc",
      );

      expect(await screen.findByText("docs.example.com")).toBeVisible();
    });

    // What a caller offers for an empty field, such as recent visits.
    it("offers its suggestions as the user empties the field", async () => {
      render(
        <Autocomplete
          aria-label="Address"
          defaultValue="example.com"
          suggestions={SITES}
        />,
      );
      const field = screen.getByRole("combobox", { name: "Address" });

      await userEvent.clear(field);
      expect(await screen.findByText("docs.example.com")).toBeVisible();

      await userEvent.type(field, "d{Backspace}");
      expect(screen.getByText("docs.example.com")).toBeVisible();
    });

    // So Enter takes nothing the user has not picked.
    it("highlights nothing once the user empties the field", async () => {
      render(<Driven autoHighlight />);
      const field = screen.getByRole("combobox", { name: "Address" });
      await userEvent.type(field, "d");
      expect(field).toHaveAttribute("aria-activedescendant");

      await userEvent.type(field, "{Backspace}");

      expect(field).toHaveAttribute("aria-expanded", "true");
      expect(field).not.toHaveAttribute("aria-activedescendant");
    });

    it("shows no list for an emptied field it has nothing to offer for", async () => {
      render(<Driven suggestions={[]} />);
      const field = screen.getByRole("combobox", { name: "Address" });

      await userEvent.type(field, "d");
      expect(field).toHaveAttribute("aria-expanded", "true");
      await userEvent.type(field, "{Backspace}");

      expect(field).toHaveAttribute("aria-expanded", "false");
    });

    it("reports the suggestion the user takes", async () => {
      const taken: string[] = [];
      render(
        <Driven
          onSelected={(value) => {
            taken.push(value);
          }}
        />,
      );

      await userEvent.type(
        screen.getByRole("combobox", { name: "Address" }),
        "doc",
      );
      await userEvent.click(await screen.findByText("docs.example.com"));

      expect(taken).toStrictEqual(["https://docs.example.com"]);
    });

    // An address bar needs Enter to take the first match without arrowing
    // down to it.
    it("takes the first suggestion on Enter when it highlights as the user types", async () => {
      const taken: string[] = [];
      render(
        <Driven
          autoHighlight
          onSelected={(value) => {
            taken.push(value);
          }}
        />,
      );

      await userEvent.type(
        screen.getByRole("combobox", { name: "Address" }),
        "doc{Enter}",
      );

      expect(taken).toStrictEqual(["https://docs.example.com"]);
    });

    it("reports the suggestion Enter would take, and when none would be", async () => {
      const highlighted: (string | undefined)[] = [];
      render(
        <Driven
          onHighlighted={(value) => {
            highlighted.push(value);
          }}
        />,
      );
      await userEvent.type(screen.getByRole("combobox"), "d{ArrowDown}");
      expect(highlighted.at(-1)).toBe("https://docs.example.com");

      await userEvent.clear(screen.getByRole("combobox"));

      expect(highlighted.at(-1)).toBeUndefined();
    });

    it("leaves Enter alone when it does not highlight", async () => {
      const taken: string[] = [];
      render(
        <Driven
          onSelected={(value) => {
            taken.push(value);
          }}
        />,
      );

      await userEvent.type(
        screen.getByRole("combobox", { name: "Address" }),
        "doc{Enter}",
      );

      expect(taken).toStrictEqual([]);
    });

    it("says so when there is nothing to suggest", async () => {
      render(<Driven suggestions={[]} />);

      await userEvent.type(
        screen.getByRole("combobox", { name: "Address" }),
        "doc",
      );

      expect(await screen.findByText("Nothing to suggest")).toBeVisible();
    });
  });
});
