import { useEffect, useState } from "react";

import type { Mark, Marking, Tool } from "./marks";
import { marked, NO_MARKS, redone, undone } from "./marks";

/** The colors marks are drawn in; the first is the one picked at first. */
export const COLORS = [
  { label: "Red", swatch: "#ef4444" },
  { label: "Yellow", swatch: "#facc15" },
  { label: "Green", swatch: "#22c55e" },
  { label: "Blue", swatch: "#3b82f6" },
  { label: "White", swatch: "#ffffff" },
] as const;

/** What a screenshot is being marked up with, and the marks drawn. */
export type Markup = ReturnType<typeof useMarkup>;

/**
 * The tool and color picked and the marks drawn, starting with `initial` and
 * no marks. While `active`, Ctrl+Z undoes and Ctrl+Shift+Z redoes.
 */
export const useMarkup = (initial: Tool | undefined, active: boolean) => {
  const [tool, setTool] = useState(initial);
  const [color, setColor] = useState<string>(COLORS[0].swatch);
  const [marking, setMarking] = useState<Marking>(NO_MARKS);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (
        event.ctrlKey &&
        !event.altKey &&
        !event.metaKey &&
        event.key.toLowerCase() === "z"
      ) {
        event.preventDefault();
        setMarking(event.shiftKey ? redone : undone);
      }
    };
    if (active) {
      document.addEventListener("keydown", press);
    }
    return () => {
      document.removeEventListener("keydown", press);
    };
  }, [active]);
  return {
    /** Drops every mark, and what was undone. */
    clear: () => {
      setMarking(NO_MARKS);
    },
    color,
    mark: (mark: Mark) => {
      setMarking((before) => marked(before, mark));
    },
    marking,
    redo: () => {
      setMarking(redone);
    },
    setColor,
    setTool,
    tool,
    undo: () => {
      setMarking(undone);
    },
  };
};
