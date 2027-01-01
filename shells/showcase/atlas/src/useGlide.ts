// Zooming over a moment rather than at once. The stylesheet moves the map, so
// the desk draws nothing again on the way.

import type { Box } from "@domicile-desktop/sdk/desktop/windows";
import { useEffect, useRef, useState } from "react";

import type { Camera } from "./camera";
import { sweptTo, zoomedTo } from "./camera";
import type { Point } from "./sheet";

/** The zoom is over once nothing has asked for more for this long. */
const SETTLED_MS = 300;

/**
 * `zoomTo` glides to a zoom and `zoomBy` to `by` times nearer, keeping what is
 * at `point` of the page there. `stop` ends the glide at once.
 */
export const useGlide = (
  camera: Camera,
  setCamera: (camera: Camera) => void,
  view: Box,
) => {
  // The furthest and nearest looks of this glide, or none at rest.
  const [swept, setSwept] = useState<readonly Camera[]>([]);
  // Ahead of `camera` when several steps come before the next render.
  const latest = useRef(camera);
  useEffect(() => {
    latest.current = camera;
  }, [camera]);
  useEffect(() => {
    if (swept.length === 0) {
      return undefined;
    } else {
      const settled = setTimeout(() => {
        setSwept([]);
      }, SETTLED_MS);
      return () => {
        clearTimeout(settled);
      };
    }
  }, [swept]);
  const zoomTo = (point: Point, zoom: number) => {
    const from = latest.current;
    const to = zoomedTo(from, view, point, zoom);
    latest.current = to;
    setCamera(to);
    setSwept((was) => sweptTo(was.length === 0 ? [from] : was, to));
  };
  return {
    gliding: swept.length > 0,
    stop: () => {
      setSwept([]);
    },
    swept,
    zoomBy: (point: Point, by: number) => {
      zoomTo(point, latest.current.zoom * by);
    },
    zoomTo,
  };
};
