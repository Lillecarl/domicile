/// <reference types="@domicile-desktop/sdk-react/elements" />

import { PageMenu } from "@domicile-desktop/manganese-browser/PageMenu";
import type {
  PageContext,
  PageMenuItem,
} from "@domicile-desktop/manganese-browser/page-menu";
import {
  chooseWindowlessCommand,
  windowlessPageMenu,
} from "@domicile-desktop/manganese-browser/page-menu";
import type { HeldRequest } from "@domicile-desktop/manganese-browser/useFileRequest";
import { useFileRequest } from "@domicile-desktop/manganese-browser/useFileRequest";
import { usePageMenu } from "@domicile-desktop/manganese-browser/usePageMenu";
import { DeviceAsk } from "@domicile-desktop/manganese-page-requests/DeviceAsk";
import { PageDialog } from "@domicile-desktop/manganese-page-requests/PageDialog";
import { PermissionAsk } from "@domicile-desktop/manganese-page-requests/PermissionAsk";
import { PickerAsk } from "@domicile-desktop/manganese-page-requests/PickerAsk";
import { useDeviceRequest } from "@domicile-desktop/manganese-page-requests/useDeviceRequest";
import { useDialogRequest } from "@domicile-desktop/manganese-page-requests/useDialogRequest";
import { usePermissionRequest } from "@domicile-desktop/manganese-page-requests/usePermissionRequest";
import type { PickerRequest } from "@domicile-desktop/manganese-page-requests/usePickerRequest";
import { usePickerRequest } from "@domicile-desktop/manganese-page-requests/usePickerRequest";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type {
  Extension,
  ExtensionPopup,
} from "@domicile-desktop/sdk/extension";
import { WEBVIEW_CLOSE_EVENT } from "@domicile-desktop/sdk/webview-element";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { FilePicker } from "@domicile-desktop/sdk-component-library/FilePicker";
import { desktopFolders } from "@domicile-desktop/sdk-component-library/folders";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { useEffect, useMemo, useState } from "react";
import { css } from "../../styled-system/css";
import { useActionMenu } from "./useActionMenu";
import { useAnsweringFocus } from "./useAnsweringFocus";
import { useContentSize } from "./useContentSize";
import { usePopupKeyboard } from "./usePopupKeyboard";
import { useShown } from "./useShown";

type Props = {
  /** Host every click goes through. */
  domicile: Domicile;
  /** Extension this action belongs to. */
  extension: Extension;
  /**
   * The action was clicked. A popup its extension then asks for with
   * `action.openPopup()` opens on this bar.
   */
  onActivate: () => void;
  /**
   * Requests a popup, or `undefined` to close it. The desktop decides, because
   * an open popup takes the keyboard from the windows (see `AppWindow`).
   */
  onOpen: (popup: ExtensionPopup | undefined) => void;
  /** The open popup on this bar, any extension's. */
  opened: ExtensionPopup | undefined;
};

/**
 * An extension's toolbar action, drawn in the bar's tray.
 *
 * Every click calls `extensions.activate`, which grants `activeTab` on the
 * focused browser window. An action with a popup then opens it in a
 * `<webview>` panel; the engine dispatches `action.onClicked` for one without.
 * The panel also opens for a popup its extension asked for with
 * `action.openPopup()`, which `opened` carries. It is withheld until the
 * popup's page has loaded, as Chrome's is.
 *
 * A right click opens the items the extension adds to its action's menu
 * (`chrome.contextMenus`), as Chrome's does; see `useActionMenu`.
 *
 * The popup's page has the keyboard once it shows (see `usePopupKeyboard`).
 * The panel closes on an outside press, Escape, or the popup's
 * `window.close()`.
 */
export const ExtensionAction = ({
  domicile,
  extension,
  onActivate,
  onOpen,
  opened,
}: Props) => {
  const { id, popup, profile } = extension;
  // `null` because React passes it to a callback ref on unmount.
  const [view, setView] = useState<HTMLWebViewElement | null>(null);
  const shown = useShown(view);
  usePopupKeyboard(domicile.keyboard, view, shown, () => {
    onOpen(undefined);
  });
  const shownPopup = opened?.id === id ? opened : undefined;
  const menu = useActionMenu(domicile, extension);
  return (
    <>
      <Popover
        align="start"
        flush
        onOpenChange={(opening, { event, reason }) => {
          if (opening) {
            onActivate();
            domicile.extensions.activate(id);
            if (popup !== undefined) {
              onOpen({ id, popup, profile });
            }
          } else if (!(reason === "escape-key" && event.defaultPrevented)) {
            // An Escape that something over the page took, such as its file
            // picker, closes only that.
            onOpen(undefined);
          }
        }}
        open={shownPopup !== undefined}
        side="bottom"
        // The engine keeps a popup within Chrome's 800x600.
        tall
        trigger={
          <Button
            label={extension.title}
            onContextMenu={(event) => {
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              menu.show({ x: box.left, y: box.bottom });
            }}
            size="sm"
            variant="ghost"
          >
            <Icon extension={extension} />
          </Button>
        }
        withheld={!shown}
      >
        {shownPopup !== undefined && (
          <PopupView
            domicile={domicile}
            // A popup in another profile is another page.
            key={shownPopup.profile}
            name={extension.name}
            onClose={() => {
              onOpen(undefined);
            }}
            popup={shownPopup.popup}
            profile={shownPopup.profile}
            setView={setView}
            view={view}
          />
        )}
      </Popover>
      {menu.opened}
    </>
  );
};

/** An action's icon, with its badge over the corner when it has one. */
const Icon = ({ extension }: { extension: Extension }) => (
  <span className={iconStyles}>
    <img
      alt=""
      className={imageStyles}
      // Dragging reorders the tray, so the image itself is not draggable.
      draggable={false}
      src={extension.icon}
    />
    {extension.badgeText !== "" && (
      <span
        className={badgeStyles}
        // Inline because Panda can't read runtime values. `#rrggbbaa`,
        // transparent when the extension set none.
        style={{ backgroundColor: extension.badgeColor }}
      >
        {extension.badgeText}
      </span>
    )}
  </span>
);

type PopupViewProps = {
  /** Lists directories for the file picker. */
  domicile: Domicile;
  /** The extension's name, for its permission requests. */
  name: string;
  /** The popup called `window.close()`. */
  onClose: () => void;
  popup: string;
  /** The browser profile the extension is in, which the popup opens in. */
  profile: string;
  /** Takes the view, as a callback ref. */
  setView: (view: HTMLWebViewElement | null) => void;
  /** The view `setView` took. */
  view: HTMLWebViewElement | null;
};

/**
 * The popup page in a `<webview>`.
 *
 * The view reports `window.close()` as `domicile-close` and leaves closing to
 * the shell. Like Chrome's popup, it sizes to the size its page sized itself
 * to (see `contentWidth` in `@domicile-desktop/sdk/webview-element`).
 *
 * The page's permission and device requests are asked above it. A grant is
 * the extension's, so it holds in the extension's other pages too. Its
 * dialogs, file picker and form controls' pickers cover it, and take focus
 * until answered. The panel grows for a picker larger than the page.
 */
const PopupView = ({
  domicile,
  name,
  onClose,
  popup,
  profile,
  setView,
  view,
}: PopupViewProps) => {
  const size = useContentSize(view);
  const request = usePermissionRequest(view);
  const deviceRequest = useDeviceRequest(view);
  const dialogRequest = useDialogRequest(view);
  const [dialogBox, setDialogBox] = useState<HTMLElement | null>(null);
  const folders = useMemo(() => desktopFolders(domicile.files), [domicile]);
  const fileRequest = useFileRequest(view, folders);
  const [fileBox, setFileBox] = useState<HTMLElement | null>(null);
  const picker = usePickerRequest(view);
  const [pickerBox, setPickerBox] = useState<HTMLElement | null>(null);
  const [menu, dismissMenu] = usePageMenu(view);
  const menuItems = menu === undefined ? [] : windowlessPageMenu(menu.context);
  useAnsweringFocus(view, fileBox ?? dialogBox ?? pickerBox);

  useEffect(() => {
    if (view === null) {
      return undefined;
    } else {
      view.addEventListener(WEBVIEW_CLOSE_EVENT, onClose);
      return () => {
        view.removeEventListener(WEBVIEW_CLOSE_EVENT, onClose);
      };
    }
  }, [onClose, view]);

  return (
    <>
      {request === undefined ? undefined : (
        <div className={askStyles}>
          <PermissionAsk asker={name} request={request} />
        </div>
      )}
      {deviceRequest === undefined ? undefined : (
        <div className={askStyles}>
          <DeviceAsk request={deviceRequest} />
        </div>
      )}
      <div
        className={pageStyles}
        data-asking={askingOf(fileRequest, picker)}
        // Inline because Panda can't read runtime values.
        style={
          picker === undefined
            ? undefined
            : {
                minBlockSize:
                  picker.anchor.y + picker.anchor.height + PICKER_ROOM,
              }
        }
      >
        <webview
          className={viewStyles}
          // Marks the page as an action popup rather than a tab, so extensions
          // that lay out differently in a tab match Chrome. Read once, when the
          // view loads its page.
          extensionpopup=""
          // The extension's own profile, where its storage and sign-ins are.
          // Read once, when the view makes its page.
          profile={profile}
          ref={setView}
          src={popup}
          // Inline because Panda can't read runtime values.
          style={
            size === undefined
              ? undefined
              : { blockSize: size.height, inlineSize: size.width }
          }
        />
        {dialogRequest !== undefined && (
          <PageDialog
            asker={name}
            key={`dialog ${dialogRequest.serial.toString()}`}
            ref={setDialogBox}
            request={dialogRequest}
          />
        )}
        {picker !== undefined && (
          <PickerAsk
            // A new picker per request, so each starts at the page's value.
            key={[
              picker.kind,
              picker.value,
              picker.anchor.x,
              picker.anchor.y,
            ].join("\n")}
            ref={setPickerBox}
            request={picker}
          />
        )}
        {fileRequest !== undefined && (
          <FilePicker
            // A new picker per request, so each starts empty.
            key={`files ${fileRequest.serial.toString()}`}
            ref={setFileBox}
            request={fileRequest}
          />
        )}
        {menu !== undefined && hasItems(menu.context, menuItems) && (
          <PageMenu
            at={menu.at}
            extensionItems={menu.context.extensionItems}
            items={menuItems}
            onChoose={(item) => {
              chooseWindowlessCommand(item, menu.context);
            }}
            onChooseExtensionItem={menu.context.runExtensionItem}
            onClose={dismissMenu}
          />
        )}
      </div>
    </>
  );
};

// Positions the badge.
const iconStyles = css({ display: "inline-flex", position: "relative" });

// Chrome's 16px toolbar icon size, in CSS pixels. The engine renders the PNG at
// the page's density.
const imageStyles = css({ blockSize: 4, inlineSize: 4 });

// Over the icon's lower corner, with white text, as in Chrome.
const badgeStyles = css({
  borderRadius: "sm",
  color: "white",
  fontSize: "2xs",
  fontVariantNumeric: "tabular-nums",
  insetBlockEnd: -1,
  insetInlineEnd: -1.5,
  lineHeight: "none",
  paddingBlock: 0.25,
  paddingInline: 0.5,
  position: "absolute",
  whiteSpace: "nowrap",
});

/** The height the tallest picker, a color's, takes under its control. */
const PICKER_ROOM = 380;

/** Whether the page's menu has anything in it. Over plain text it may not. */
const hasItems = (context: PageContext, items: PageMenuItem[][]): boolean =>
  items.length > 0 || context.extensionItems.length > 0;

/** What covers the page and may need more room than it, if anything. */
const askingOf = (
  file: HeldRequest | undefined,
  picker: PickerRequest | undefined,
): "file" | "picker" | undefined => {
  if (file === undefined) {
    return picker === undefined ? undefined : "picker";
  } else {
    return "file";
  }
};

// Places what the page asks over it. A popup can be smaller than a picker.
const pageStyles = css({
  "&[data-asking=file]": {
    minBlockSize: 120,
    minInlineSize: "min({spacing.180}, var(--available-width))",
  },
  "&[data-asking=picker]": { minInlineSize: 80 },
  position: "relative",
});

// The panel is flush, so the request gets its own inset.
const askStyles = css({ padding: 2 });

// `display: block` avoids a line-box gap under it in the panel.
const viewStyles = css({ borderStyle: "none", display: "block" });
