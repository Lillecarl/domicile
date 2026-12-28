import type { ReactNode, RefObject } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import "../stylesheet";

type Props = {
  children: ReactNode;
  /** What the popups inside are drawn over, as a key. Any change closes them. */
  scene: string;
};

/**
 * Closes every popup opened inside whenever `scene` changes: popovers, menus,
 * tooltips and lists. A shell keys it on whatever moves or covers what popups
 * point at, such as an overview opening or a window going fullscreen, so no
 * popup is left over the wrong thing. A `persistent` popover stays: its owner
 * takes it away.
 *
 * Scenes nest: a popup closes when its own scene or any outer one changes.
 * `PopupBoundary` is one, keyed on its box.
 */
export const PopupScene = ({ children, scene }: Props) => {
  const outer = useContext(Scene);
  const [{ announce, subscribe }] = useState(createChanges);
  const announced = useRef(scene);
  // Before the effects in which popups that open with this scene subscribe,
  // so those stay open.
  useLayoutEffect(() => {
    if (announced.current !== scene) {
      announced.current = scene;
      announce();
    }
  }, [announce, scene]);
  useEffect(() => outer(announce), [announce, outer]);
  return <Scene value={subscribe}>{children}</Scene>;
};

/** Calls `onChange` at each change of a scene, until the returned call. */
type Subscribe = (onChange: () => void) => () => void;

/** A scene's changes, and who hears of them. */
const createChanges = (): { announce: () => void; subscribe: Subscribe } => {
  const listeners = new Set<() => void>();
  return {
    announce: () => {
      for (const onChange of listeners) {
        onChange();
      }
    },
    subscribe: (onChange) => {
      listeners.add(onChange);
      return () => {
        listeners.delete(onChange);
      };
    },
  };
};

/**
 * How a popup hears that a scene around it changed. The context holds this
 * rather than the scene, which would render every closed popup inside at each
 * change: on a desk, several for each window at each workspace switch.
 */
const Scene = createContext<Subscribe>(() => () => undefined);

/** A popup root's imperative close, from its `actionsRef`. */
type Closer = { close: () => void };

/** Whether a popup root is open, as its props say. */
type Openness<Details> = {
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean, details: Details) => void) | undefined;
  /** Set for a controlled popup. */
  open?: boolean | undefined;
  /** Whether it stays open as the scene changes. */
  persistent?: boolean | undefined;
};

/**
 * Closes a popup when the scene around it changes while it is open. See
 * {@link PopupScene}.
 *
 * Returns the `onOpenChange` to give its root, which hears whether an
 * uncontrolled popup is open. A closed one is left alone, so its owner hears
 * no close it did not ask for.
 */
export const useClosedWithScene = <Details,>(
  actions: RefObject<Closer | null>,
  {
    defaultOpen = false,
    onOpenChange,
    open,
    persistent = false,
  }: Openness<Details>,
): ((open: boolean, details: Details) => void) => {
  const subscribe = useContext(Scene);
  const [heard, setHeard] = useState(defaultOpen);
  const shown = open ?? heard;
  // Counted, so scenes that change together close it once.
  const [changes, setChanges] = useState(0);
  const handled = useRef(changes);
  useEffect(
    () =>
      shown && !persistent
        ? subscribe(() => {
            setChanges((count) => count + 1);
          })
        : undefined,
    [persistent, shown, subscribe],
  );
  useEffect(() => {
    if (handled.current !== changes) {
      handled.current = changes;
      if (shown) {
        closeWith(actions);
      }
    }
  }, [actions, changes, shown]);
  return useCallback(
    (next: boolean, details: Details) => {
      setHeard(next);
      onOpenChange?.(next, details);
    },
    [onOpenChange],
  );
};

/** Closes the popup whose root holds `actions`, which is mounted with it. */
const closeWith = (actions: RefObject<Closer | null>) => {
  if (actions.current === null) {
    throw new Error("PopupScene: an open popup has no actions to close it");
  } else {
    actions.current.close();
  }
};
