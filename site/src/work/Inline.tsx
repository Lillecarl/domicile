import type { ReactNode } from "react";

import { css } from "../../styled-system/css";

const TOKEN = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g;

/** Inline markdown from issue text: bold, code and https links, as text nodes. */
export const Inline = ({ text }: { text: string }) => {
  const parts: ReactNode[] = [];
  let i = 0;
  for (const piece of text.split(TOKEN)) {
    i += 1;
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      parts.push(<strong key={i}>{piece.slice(2, -2)}</strong>);
    } else if (
      piece.startsWith("`") &&
      piece.endsWith("`") &&
      piece.length > 2
    ) {
      parts.push(
        <code className={codeStyles} key={i}>
          {piece.slice(1, -1)}
        </code>,
      );
    } else {
      const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(piece);
      parts.push(
        link ? (
          <a className={linkStyles} href={link[2]} key={i}>
            {link[1]}
          </a>
        ) : (
          piece
        ),
      );
    }
  }
  return <>{parts}</>;
};

const codeStyles = css({
  backgroundColor: "fillSubtle",
  borderRadius: "sm",
  fontFamily: "code",
  fontSize: "0.9em",
  overflowWrap: "anywhere",
  paddingInline: 1,
});

const linkStyles = css({
  _hover: { textDecoration: "underline" },
  color: "accent",
});
