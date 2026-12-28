import {
  TypedAddressKind,
  typedAddress,
} from "@domicile-desktop/manganese-address/typed-address";
import type { Point } from "@domicile-desktop/sdk-component-library/ContextMenu";
import { ContextMenu } from "@domicile-desktop/sdk-component-library/ContextMenu";
import type { MouseEvent } from "react";
import { useRef, useState } from "react";
import { oneLine } from "./one-line";

/** The address field and the clipboard, as its menu opened. */
type AskedMenu = {
  at: Point;
  /** What Paste puts in the field, or nothing with no text to paste. */
  copied: string | undefined;
  field: HTMLInputElement;
};

type Params = {
  /** Reads the text on the clipboard, or nothing when it has none. */
  copiedText: () => string | undefined;
  /** Puts text in the field, as typing would. */
  type: (text: string) => void;
};

/** The address field's context menu, and the handler that opens it. */
export const useAddressMenu = ({ copiedText, type }: Params) => {
  const [asked, setAsked] = useState<AskedMenu | undefined>(undefined);
  return {
    asked,
    close: () => {
      setAsked(undefined);
    },
    onContextMenu: (event: MouseEvent<HTMLInputElement>) => {
      event.preventDefault();
      const field = event.currentTarget;
      const copied = oneLine(copiedText() ?? "");
      // Keeps a suggestion the field shows, which goes with its list as the
      // menu takes the keyboard.
      type(field.value);
      setAsked({
        at: { x: event.clientX, y: event.clientY },
        copied: copied === "" ? undefined : copied,
        field,
      });
    },
  };
};

type Props = {
  asked: AskedMenu;
  /** What edits the focused field, so that Ctrl+Z undoes it. */
  edit?: typeof FOCUSED_FIELD;
  onClose: () => void;
  /** Pastes over the whole address and goes there. */
  onPasteAndGo: (pasted: string, url: string) => void;
};

/** The address field's context menu, with Chrome's items. */
export const AddressMenu = ({
  asked: { at, copied, field },
  edit = FOCUSED_FIELD,
  onClose,
  onPasteAndGo,
}: Props) => {
  const selected = (field.selectionEnd ?? 0) - (field.selectionStart ?? 0);
  const pasted = copied === undefined ? undefined : typedAddress(copied);
  // Going to a page gives it the keyboard; an edit leaves it in the field.
  const went = useRef(false);
  // The menu has the keyboard, and an editing command runs where that is. The
  // field keeps its selection meanwhile.
  const inField = (command: () => void) => () => {
    field.focus({ preventScroll: true });
    command();
  };
  return (
    <ContextMenu
      at={at}
      finalFocus={() => (went.current ? false : field)}
      label="Address"
      onOpenChange={(open) => {
        if (!open) {
          onClose();
        }
      }}
      open
    >
      <ContextMenu.Item
        disabled={selected === 0}
        onClick={inField(() => {
          edit.cut();
        })}
      >
        Cut
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={selected === 0}
        onClick={inField(() => {
          edit.copy();
        })}
      >
        Copy
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={copied === undefined}
        onClick={inField(() => {
          if (copied !== undefined) {
            edit.paste(copied);
          }
        })}
      >
        Paste
      </ContextMenu.Item>
      <ContextMenu.Item
        disabled={pasted === undefined}
        onClick={() => {
          if (copied !== undefined && pasted !== undefined) {
            went.current = true;
            onPasteAndGo(copied, pasted.url);
          }
        }}
      >
        {pasted?.kind === TypedAddressKind.Search
          ? "Paste and search"
          : "Paste and go"}
      </ContextMenu.Item>
      <ContextMenu.Separator />
      <ContextMenu.Item
        disabled={selected === field.value.length}
        onClick={inField(() => {
          field.select();
        })}
      >
        Select all
      </ContextMenu.Item>
    </ContextMenu>
  );
};

/**
 * Edits the field with the keyboard. `execCommand` is deprecated, but nothing
 * else edits a field as its user would, with its undo history kept.
 */
const FOCUSED_FIELD = {
  copy: () => {
    document.execCommand("copy");
  },
  cut: () => {
    document.execCommand("cut");
  },
  paste: (text: string) => {
    document.execCommand("insertText", false, text);
  },
};
