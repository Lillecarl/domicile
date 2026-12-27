import { css } from "../../styled-system/css";

/** How much of something is done, as a bar and in words. */
export const DoneBar = ({ done, total }: { done: number; total: number }) => (
  <>
    <span aria-hidden className={barStyles}>
      <span
        className={barFillStyles}
        style={{ inlineSize: `${String((100 * done) / total)}%` }}
      />
    </span>
    <span className={wordsStyles}>
      {done} of {total} done
    </span>
  </>
);

const barStyles = css({
  backgroundColor: "fill",
  blockSize: 2,
  borderRadius: "full",
  flex: "1 1 8rem",
  maxInlineSize: "16rem",
  overflow: "hidden",
});

const barFillStyles = css({
  backgroundColor: "success",
  blockSize: "100%",
  display: "block",
});

const wordsStyles = css({ color: "muted", fontSize: "sm", margin: 0 });
