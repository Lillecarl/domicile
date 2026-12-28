import { firstUri } from "@domicile-desktop/manganese-address/uri-list";
import type { DragEvent } from "react";
import { useRef } from "react";
import { oneLine } from "./one-line";

/**
 * Drag handlers for the address field: a link, an image or text dropped on it
 * replaces the address and waits for Enter, as in Chrome. A text field's own
 * drop would insert it into the middle of the address.
 *
 * `type` puts text in the field, as typing would.
 */
export const useAddressDrop = (type: (text: string) => void) => {
  // Text dragged from the field itself is an edit, which the field does.
  const draggingOwnText = useRef(false);
  return {
    onDragEnd: () => {
      draggingOwnText.current = false;
    },
    onDragStart: () => {
      draggingOwnText.current = true;
    },
    onDrop: (event: DragEvent<HTMLInputElement>) => {
      const dropped = droppedLine(event.dataTransfer);
      if (!draggingOwnText.current && dropped !== "") {
        event.preventDefault();
        type(dropped);
        event.currentTarget.focus();
      }
    },
  };
};

/** What a drop reads as in a one-line field: its first address, or its text. */
const droppedLine = (data: DataTransfer): string =>
  firstUri(data.getData("text/uri-list")) ??
  oneLine(data.getData("text/plain"));
