import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as BaseToggleGroup } from "@base-ui/react/toggle-group";
import { css, cx } from "../../styled-system/css";
import { control } from "../../styled-system/recipes";
import type { ExtendProps } from "../extend-props";
import "../stylesheet";

/** One button of a {@link ToggleGroup}. */
export type ToggleOption<Value> = {
  /** Its text, or with `swatch` the name of the color it draws. */
  label: string;
  /** A CSS color drawn as a dot in place of the label. */
  swatch?: string | undefined;
  value: Value;
};

type Props<Value> = ExtendProps<
  typeof BaseToggleGroup,
  {
    /** Names the group. */
    label: string;
    /** The option picked; `undefined` when the picked one is pressed again. */
    onValueChange: (value: Value | undefined) => void;
    options: readonly ToggleOption<Value>[];
    value: Value | undefined;
  }
>;

/**
 * A row of buttons of which at most one is pressed, such as a drawing tool or
 * a color. Pressing the pressed one picks none.
 */
export const ToggleGroup = <Value,>({
  label,
  onValueChange,
  options,
  value,
  ...groupProps
}: Props<Value>) => (
  <BaseToggleGroup
    aria-label={label}
    className={groupStyles}
    {...groupProps}
    onValueChange={([pressed]) => {
      onValueChange(
        pressed === undefined ? undefined : optionAt(options, pressed).value,
      );
    }}
    value={options.flatMap((option, index) =>
      option.value === value ? [String(index)] : [],
    )}
  >
    {options.map((option, index) =>
      option.swatch === undefined ? (
        <Toggle
          className={cx(control({ size: "sm" }), toggleStyles)}
          key={option.label}
          value={String(index)}
        >
          {option.label}
        </Toggle>
      ) : (
        <Toggle
          aria-label={option.label}
          className={swatchStyles}
          key={option.label}
          value={String(index)}
        >
          <span
            className={dotStyles}
            style={{ backgroundColor: option.swatch }}
          />
        </Toggle>
      ),
    )}
  </BaseToggleGroup>
);

const groupStyles = css({
  alignItems: "center",
  display: "inline-flex",
  gap: 0.5,
});

const toggleStyles = css({
  _focusVisible: {
    outline: "{spacing.0.5} solid {colors.accent}",
    outlineOffset: 0,
  },
  _hover: { backgroundColor: "fillSubtle", color: "foreground" },
  "&[data-pressed]": { backgroundColor: "fillSelected", color: "foreground" },
  backgroundColor: "transparent",
  border: "1px solid transparent",
  color: "muted",
  cursor: "pointer",
  transition:
    "background-color {durations.fast} {easings.default}, color {durations.fast} {easings.default}",
});

// A ring around a dot of its color, lit when pressed.
const swatchStyles = css({
  _focusVisible: {
    outline: "{spacing.0.5} solid {colors.accent}",
    outlineOffset: 0,
  },
  _hover: { borderColor: "muted" },
  "&[data-pressed]": { borderColor: "foreground" },
  alignItems: "center",
  backgroundColor: "transparent",
  blockSize: 6,
  border: "{spacing.0.5} solid transparent",
  borderRadius: "full",
  cursor: "pointer",
  display: "inline-flex",
  flexShrink: 0,
  inlineSize: 6,
  justifyContent: "center",
  padding: 0,
  transition: "border-color {durations.fast} {easings.default}",
});

const dotStyles = css({
  blockSize: 3.5,
  borderRadius: "full",
  inlineSize: 3.5,
});

/** The option base-ui's `pressed` value names: its index. */
const optionAt = <Value,>(
  options: readonly ToggleOption<Value>[],
  pressed: string,
): ToggleOption<Value> => {
  const option = options[Number(pressed)];
  if (option === undefined) {
    throw new Error(`no toggle option ${pressed}`);
  } else {
    return option;
  }
};
