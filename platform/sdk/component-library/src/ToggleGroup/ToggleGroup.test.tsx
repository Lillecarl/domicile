import { describe, expect, it } from "bun:test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import { ToggleGroup } from "./ToggleGroup";

enum Tool {
  Pen,
  Arrow,
}

const OPTIONS = [
  { label: "Pen", value: Tool.Pen },
  { label: "Arrow", value: Tool.Arrow },
] as const;

const Tools = ({ initial }: { initial: Tool | undefined }) => {
  const [tool, setTool] = useState(initial);
  return (
    <>
      <ToggleGroup
        label="Tool"
        onValueChange={setTool}
        options={OPTIONS}
        value={tool}
      />
      <output>{tool === undefined ? "none" : Tool[tool]}</output>
    </>
  );
};

describe(ToggleGroup, () => {
  describe("rendering", () => {
    it("is a named group of buttons, the one picked pressed", () => {
      render(<Tools initial={Tool.Arrow} />);
      expect(screen.getByRole("group", { name: "Tool" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Arrow" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Pen" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
    });

    it("draws a swatch named by its label in place of text", () => {
      render(
        <ToggleGroup
          label="Color"
          onValueChange={() => {
            /* not pressed here */
          }}
          options={[{ label: "Red", swatch: "#ef4444", value: "red" }]}
          value="red"
        />,
      );
      expect(screen.getByRole("button", { name: "Red" })).not.toHaveTextContent(
        "Red",
      );
    });
  });

  describe("interactions", () => {
    it("picks the option pressed", async () => {
      render(<Tools initial={Tool.Arrow} />);
      await userEvent.click(screen.getByRole("button", { name: "Pen" }));
      expect(screen.getByRole("status")).toHaveTextContent("Pen");
    });

    it("picks none when the pressed option is pressed again", async () => {
      render(<Tools initial={Tool.Arrow} />);
      await userEvent.click(screen.getByRole("button", { name: "Arrow" }));
      expect(screen.getByRole("status")).toHaveTextContent("none");
    });
  });
});
