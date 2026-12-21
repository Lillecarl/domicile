import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { ToggleGroup } from "@domicile-desktop/sdk-component-library/ToggleGroup";
import { css } from "../../styled-system/css";
import { Tool } from "./marks";
import type { Markup } from "./useMarkup";
import { COLORS } from "./useMarkup";

const TOOLS = [
  { label: "Pen", value: Tool.Pen },
  { label: "Highlight", value: Tool.Highlight },
  { label: "Arrow", value: Tool.Arrow },
  { label: "Box", value: Tool.Box },
  { label: "Circle", value: Tool.Circle },
  { label: "Text", value: Tool.Text },
  { label: "Hide", value: Tool.Hide },
] as const;

const SWATCHES = COLORS.map(({ label, swatch }) => ({
  label,
  swatch,
  value: swatch,
}));

/**
 * The tools a screenshot is marked up with: what a drag draws, its color, and
 * undo and redo.
 */
export const MarkupTools = ({
  color,
  marking,
  redo,
  setColor,
  setTool,
  tool,
  undo,
}: Markup) => (
  <div className={toolsStyles}>
    <ToggleGroup
      label="Tool"
      onValueChange={setTool}
      options={TOOLS}
      value={tool}
    />
    <span className={dividerStyles} />
    <ToggleGroup
      label="Color"
      onValueChange={(picked) => {
        // Pressing the color picked again keeps it: there is always one.
        if (picked !== undefined) {
          setColor(picked);
        }
      }}
      options={SWATCHES}
      value={color}
    />
    <span className={dividerStyles} />
    <Button
      disabled={marking.marks.length === 0}
      onClick={undo}
      size="sm"
      variant="ghost"
    >
      Undo
    </Button>
    <Button
      disabled={marking.undone.length === 0}
      onClick={redo}
      size="sm"
      variant="ghost"
    >
      Redo
    </Button>
  </div>
);

const toolsStyles = css({
  alignItems: "center",
  display: "flex",
  flexWrap: "wrap",
  gap: 1,
});

const dividerStyles = css({
  alignSelf: "stretch",
  backgroundColor: "border",
  inlineSize: "1px",
  marginBlock: 1,
  marginInline: 1,
});
