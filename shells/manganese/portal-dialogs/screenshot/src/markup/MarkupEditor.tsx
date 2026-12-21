import { Loading } from "@domicile-desktop/sdk-component-library/Loading";
import { PanelNote } from "@domicile-desktop/sdk-component-library/PanelNote";
import { css } from "../../styled-system/css";
import { MarkupLayer } from "./MarkupLayer";
import { MarkupTools } from "./MarkupTools";
import type { Pictured } from "./pictured";
import type { Markup } from "./useMarkup";

// The most of the screen's height the picture takes; `pictureStyles` says
// it again, as Panda reads only literal values.
const TALLEST = "60vh";

type Props = {
  markup: Markup;
  /** What is marked up; `undefined` while a window's frame is drawn. */
  pictured: Pictured | undefined;
  /** Whether the window's frame could not be drawn. */
  undrawn: boolean;
};

/** The tools above the pick, which fills the room left as its shape allows. */
export const MarkupEditor = ({ markup, pictured, undrawn }: Props) => (
  <div className={editorStyles}>
    <MarkupTools {...markup} />
    {undrawn && (
      <PanelNote tone="warning">
        This window could not be drawn to mark up.
      </PanelNote>
    )}
    {pictured === undefined ? (
      !undrawn && <Loading>Drawing the window</Loading>
    ) : (
      <>
        <div
          className={pictureStyles}
          style={{
            aspectRatio: `${String(pictured.crop.width)} / ${String(pictured.crop.height)}`,
            maxInlineSize: `calc(${TALLEST} * ${String(pictured.crop.width / pictured.crop.height)})`,
          }}
        >
          <MarkupLayer
            color={markup.color}
            crop={pictured.crop}
            density={pictured.density}
            marks={markup.marking.marks}
            onMark={markup.mark}
            picture={pictured.picture}
            size={pictured.size}
            tool={markup.tool}
          />
        </div>
        <p className={captionStyles}>
          {`${String(pictured.crop.width)} × ${String(pictured.crop.height)}`}
        </p>
      </>
    )}
  </div>
);

const editorStyles = css({
  alignItems: "center",
  display: "flex",
  flexDirection: "column",
  gap: 3,
});

const pictureStyles = css({
  border: "1px solid {colors.border}",
  borderRadius: "sm",
  inlineSize: "100%",
  maxBlockSize: "60vh",
  overflow: "hidden",
  position: "relative",
});

const captionStyles = css({ color: "muted", fontSize: "xs", margin: 0 });
