import type { ShotRect } from "@domicile-desktop/sdk/portal";
import type { PointerEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { css } from "../../styled-system/css";
import type { Mark, Point } from "./marks";
import { drawn, Mark as Marks, TEXT_SIZE, Tool } from "./marks";
import type { Shape } from "./shapes";
import { COVER, HALO, haloWidth, ShapeKind, shapesOf } from "./shapes";

type Props = {
  color: string;
  /** The part of the picture shown, filling the layer, in its pixels. */
  crop: ShotRect;
  /** The picture's pixels to the desk's logical pixel. */
  density: number;
  marks: readonly Mark[];
  onMark: (mark: Mark) => void;
  /** The picture marked up, as a `data:` URL. */
  picture: string;
  /** The picture's size in its pixels. */
  size: { height: number; width: number };
  /** What a drag draws; with none, the pointer goes to what is under it. */
  tool: Tool | undefined;
};

/**
 * Shows `crop` of a picture with marks on it, and draws a mark with each drag
 * or, for text, each click. Marks are in the picture's pixels, so the layer
 * can be shown at any size.
 */
export const MarkupLayer = ({
  color,
  crop,
  density,
  marks,
  onMark,
  picture,
  size,
  tool,
}: Props) => {
  // The points of the drag being drawn.
  const [dragged, setDragged] = useState<
    readonly [Point, ...Point[]] | undefined
  >(undefined);
  // The text being typed, and where, in the picture and as a share of the
  // layer.
  const [typing, setTyping] = useState<
    { at: Point; share: Point; text: string } | undefined
  >(undefined);
  const keepText = () => {
    if (typing !== undefined && typing.text.trim() !== "") {
      onMark(Marks.Text(typing.at, typing.text, color, TEXT_SIZE * density));
    }
  };
  const ids = useId();
  const draft =
    dragged === undefined || tool === undefined || tool === Tool.Text
      ? undefined
      : drawn(tool, dragged, color, density);
  const shapes = [...marks, ...(draft === undefined ? [] : [draft])].flatMap(
    shapesOf,
  );
  return (
    <div className={layerStyles}>
      <svg
        aria-label="Screenshot to mark up"
        className={surfaceStyles}
        data-idle={tool === undefined ? "" : undefined}
        onPointerDown={(event) => {
          if (tool !== undefined && event.button === 0) {
            event.stopPropagation();
            const point = pointOf(event, crop);
            if (tool === Tool.Text) {
              // Keeps the press from moving focus off the field it places.
              event.preventDefault();
              keepText();
              setTyping({ at: point, share: shareOf(point, crop), text: "" });
            } else {
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragged([point]);
            }
          }
        }}
        onPointerMove={(event) => {
          if (dragged !== undefined) {
            const point = pointOf(event, crop);
            setDragged(
              tool === Tool.Pen || tool === Tool.Highlight
                ? [...dragged, point]
                : [dragged[0], point],
            );
          }
        }}
        onPointerUp={(event) => {
          if (dragged !== undefined) {
            event.currentTarget.releasePointerCapture(event.pointerId);
            setDragged(undefined);
            if (draft !== undefined) {
              onMark(draft);
            }
          }
        }}
        preserveAspectRatio="none"
        role="application"
        viewBox={`${String(crop.x)} ${String(crop.y)} ${String(crop.width)} ${String(crop.height)}`}
      >
        <image height={size.height} href={picture} width={size.width} />
        {shapes.map((shape, index) =>
          drawing(shape, `${ids}-${String(index)}`),
        )}
      </svg>
      {typing !== undefined && (
        <TextField
          drop={() => {
            setTyping(undefined);
          }}
          keep={() => {
            setTyping(undefined);
            keepText();
          }}
          onType={(text) => {
            setTyping({ ...typing, text });
          }}
          share={typing.share}
          text={typing.text}
        />
      )}
    </div>
  );
};

/**
 * Where text is typed, at `share` of the layer. Enter or leaving it keeps the
 * text; Escape drops it. Keys and presses stop here, so Escape or Ctrl+C does
 * not also close or copy the screenshot, and a drag that selects text does not
 * move the area under it.
 */
const TextField = ({
  drop,
  keep,
  onType,
  share,
  text,
}: {
  drop: () => void;
  keep: () => void;
  onType: (text: string) => void;
  share: Point;
  text: string;
}) => {
  const field = useRef<HTMLInputElement>(null);
  // Placed by a click, which asked to type there.
  useEffect(() => {
    field.current?.focus();
  }, []);
  return (
    <input
      aria-label="Text"
      className={fieldStyles}
      onBlur={keep}
      onChange={(event) => {
        onType(event.currentTarget.value);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          keep();
        } else if (event.key === "Escape") {
          drop();
        }
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      ref={field}
      style={{
        left: `${String(share[0] * 100)}%`,
        top: `${String(share[1] * 100)}%`,
      }}
      value={text}
    />
  );
};

const layerStyles = css({ inset: 0, position: "absolute" });

const surfaceStyles = css({
  "&[data-idle]": { cursor: "inherit", pointerEvents: "none" },
  blockSize: "100%",
  cursor: "crosshair",
  display: "block",
  inlineSize: "100%",
  touchAction: "none",
});

const fieldStyles = css({
  backgroundColor: "card",
  border: "1px solid {colors.border}",
  borderRadius: "sm",
  boxShadow: "{shadows.lifted}",
  color: "foreground",
  fontSize: "sm",
  minInlineSize: "10rem",
  outline: "none",
  paddingBlock: 0.5,
  paddingInline: 1.5,
  position: "absolute",
});

/** `shape` as SVG, keyed by `id`. */
const drawing = (shape: Shape, id: string): ReactNode => {
  switch (shape.kind) {
    case ShapeKind.Line:
      return (
        <path
          d={shape.path}
          fill="none"
          key={id}
          opacity={shape.opacity}
          stroke={shape.color}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={shape.width}
        />
      );
    case ShapeKind.Label:
      return (
        <text
          dominantBaseline="text-before-edge"
          fill={shape.color}
          fontFamily="sans-serif"
          fontSize={shape.size}
          fontWeight={600}
          key={id}
          paintOrder="stroke"
          stroke={HALO}
          strokeLinejoin="round"
          strokeWidth={haloWidth(shape.size)}
          x={shape.at[0]}
          y={shape.at[1]}
        >
          {shape.text}
        </text>
      );
    case ShapeKind.Cover:
      return (
        <rect
          fill={COVER}
          height={shape.area.height}
          key={id}
          width={shape.area.width}
          x={shape.area.x}
          y={shape.area.y}
        />
      );
  }
};

/** Where `event` is in the picture's pixels, the layer showing `crop`. */
const pointOf = (event: PointerEvent<Element>, crop: ShotRect): Point => {
  const box = event.currentTarget.getBoundingClientRect();
  return [
    crop.x + ((event.clientX - box.left) * crop.width) / box.width,
    crop.y + ((event.clientY - box.top) * crop.height) / box.height,
  ];
};

/** Where `point` is as a share of the layer showing `crop`. */
const shareOf = (point: Point, crop: ShotRect): Point => [
  (point[0] - crop.x) / crop.width,
  (point[1] - crop.y) / crop.height,
];
