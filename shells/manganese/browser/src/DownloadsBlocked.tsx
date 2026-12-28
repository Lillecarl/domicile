import { hostOf } from "@domicile-desktop/manganese-page-requests/site-host";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { DownloadSimpleIcon } from "@phosphor-icons/react/dist/ssr/DownloadSimple";
import { useState } from "react";
import { css } from "../styled-system/css";
import { hstack } from "../styled-system/patterns";
import { panelStyles, siteStyles } from "./site-panel-styles";

type Props = {
  /** Lets the page's site download as many files as it wants. */
  onAllowSite: () => void;
  /** The page's address. */
  url: string;
};

/**
 * The chip at the address field's end while the page may not download, as
 * Chrome's blocked downloads icon, with a panel that says why and allows it.
 */
export const DownloadsBlocked = ({ onAllowSite, url }: Props) => {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      align="end"
      onOpenChange={setOpen}
      open={open}
      side="bottom"
      title={<span className={siteStyles}>{hostOf(url) ?? "This page"}</span>}
      trigger={
        <Button
          beforeIcon={<DownloadSimpleIcon size={14} />}
          // Its icon alone in a narrow address bar. See `AddressBar`.
          data-chip=""
          size="sm"
          variant="ghost"
        >
          Downloads blocked
        </Button>
      }
      wide
    >
      <div className={panelStyles}>
        <span className={reasonStyles}>
          This page tried to download several files at once and wasn’t allowed
          to. Its downloads are blocked until you allow them or reload the page.
        </span>
        <div className={footerStyles}>
          <Button
            onClick={() => {
              setOpen(false);
              onAllowSite();
            }}
            size="sm"
            variant="ghost"
          >
            Always allow on this site
          </Button>
          <Button
            onClick={() => {
              setOpen(false);
            }}
            size="sm"
            variant="ghost"
          >
            Done
          </Button>
        </div>
      </div>
    </Popover>
  );
};

const reasonStyles = css({
  color: "muted",
  fontSize: "sm",
  maxInlineSize: 72,
});

const footerStyles = hstack({
  borderBlockStart: "1px solid {colors.border}",
  gap: 1.5,
  justifyContent: "space-between",
  paddingBlockStart: 3,
});
