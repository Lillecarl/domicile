import { addressParts } from "@domicile-desktop/manganese-address/address-parts";

import { css } from "../styled-system/css";

/**
 * The page's address as the address field draws it while nobody types.
 *
 * Without room for all of it, the page's part goes first, then the start of
 * the site, as in Chrome.
 */
export const RestingAddress = ({ address }: { address: string }) => {
  const { rest, site } = addressParts(address);
  return (
    <span className={addressStyles}>
      {/* Right to left, so the ellipsis is at the start. `bdi` keeps the site
          itself left to right. */}
      <span className={siteStyles} dir="rtl">
        <bdi dir="ltr">{site}</bdi>
      </span>
      <span className={restStyles}>{rest}</span>
    </span>
  );
};

const addressStyles = css({
  color: "foreground",
  display: "flex",
  // The field's own size, which the bar sets.
  fontSize: "ui",
  minInlineSize: 0,
  whiteSpace: "pre",
});

const siteStyles = css({
  flex: "0 1 auto",
  minInlineSize: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
});

// Shrinks to nothing before the site shrinks at all.
const restStyles = css({
  flex: "0 99999 auto",
  minInlineSize: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
});
