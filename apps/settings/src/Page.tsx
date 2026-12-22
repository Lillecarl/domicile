import { Button } from "@domicile-desktop/sdk-component-library/Button";
import { IconButton } from "@domicile-desktop/sdk-component-library/IconButton";
import { ArrowLeftIcon } from "@phosphor-icons/react/dist/ssr/ArrowLeft";
import type { ReactNode } from "react";

import { css } from "../styled-system/css";
import { flex } from "../styled-system/patterns";
import { Notice } from "./Notice";
import { changesUnder, useTemporaryChanges } from "./temporary-changes";

type Props = {
  title: string;
  /** A control for the whole page, beside its title. */
  end?: ReactNode;
  /** Goes back to the page that opened this one, if one did. */
  onBack?: (() => void) | undefined;
  /** Why the page's settings cannot change, shown above them. */
  readOnly?: string | undefined;
  children?: ReactNode;
};

/**
 * A page's heading, its read-only notice or what it changes only until the
 * desktop restarts, and its settings.
 */
export const Page = ({ children, end, onBack, readOnly, title }: Props) => (
  <article className={pageStyles}>
    <header className={headerStyles}>
      {onBack !== undefined && (
        <IconButton label="Back" onClick={onBack}>
          <ArrowLeftIcon size={16} />
        </IconButton>
      )}
      {/* Takes focus when the control that opened the page is gone. */}
      <h1 className={titleStyles} tabIndex={-1}>
        {title}
      </h1>
      {end}
    </header>
    {readOnly === undefined ? (
      <TemporaryNotice />
    ) : (
      <Notice tone="locked">{readOnly}</Notice>
    )}
    {children}
  </article>
);

/**
 * How many of the page's settings a temporary change has, with a button to
 * end them; and, on a config the desktop cannot write, that changes made here
 * are temporary.
 */
const TemporaryNotice = () => {
  const changes = useTemporaryChanges();
  if (changes === undefined) {
    return undefined;
  } else {
    const { length } = changesUnder(changes.overrides, changes.sections);
    if (length === 0 && !changes.temporary) {
      return undefined;
    } else if (length === 0) {
      return (
        <Notice>
          Your config file can't be changed here, so changes you make last until
          the desktop restarts or your config changes them.
        </Notice>
      );
    } else {
      return (
        <Notice>
          <span className={temporaryStyles}>
            <span>
              {length === 1
                ? "1 setting differs from your config until the desktop restarts or your config changes it."
                : `${String(length)} settings differ from your config until the desktop restarts or your config changes them.`}
            </span>
            <Button
              onClick={() => {
                changes.reset(changes.sections);
              }}
              size="sm"
              variant="outline"
            >
              Reset all
            </Button>
          </span>
        </Notice>
      );
    }
  }
};

const pageStyles = flex({
  animation: "rise {durations.normal} {easings.out}",
  direction: "column",
  gap: 7,
  marginInline: "auto",
  maxInlineSize: 180,
  paddingBlockEnd: 16,
  paddingBlockStart: 9,
  paddingInline: 6,
});

const headerStyles = flex({ align: "center", gap: 2, minBlockSize: 9 });

const titleStyles = css({
  color: "foreground",
  flexGrow: 1,
  fontSize: "2xl",
  fontWeight: "semibold",
  letterSpacing: "tight",
  margin: 0,
  minInlineSize: 0,
  outline: "none",
});

const temporaryStyles = flex({
  alignItems: "center",
  gap: 3,
  justify: "space-between",
  wrap: "wrap",
});
