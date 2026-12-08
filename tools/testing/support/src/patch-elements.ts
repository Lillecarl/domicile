/**
 * Replaces `name` on every HTML element until the returned function puts it
 * back, for a test that must change a platform method or property on an
 * element it can't reach first: one a component creates and focuses as it
 * mounts, say. `replace` gets what elements had, to wrap it.
 *
 * Every test that patches elements goes through here, so the package
 * policy lists this one prototype write rather than one in each package.
 */
export const patchElements = (
  name: string,
  replace: (original: PropertyDescriptor | undefined) => PropertyDescriptor,
): (() => void) => {
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
  const original =
    own ??
    Object.getOwnPropertyDescriptor(Element.prototype, name) ??
    Object.getOwnPropertyDescriptor(Node.prototype, name);
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    ...replace(original),
  });
  return () => {
    if (own === undefined) {
      Reflect.deleteProperty(HTMLElement.prototype, name);
    } else {
      Object.defineProperty(HTMLElement.prototype, name, own);
    }
  };
};

/**
 * A getter or method for `patchElements` that hands `body` the element it is
 * called on. The security gate may read a test file that exports nothing as
 * a sloppy script, where `this` handed on could be the global object; here
 * it is surely the element.
 */
export const onElement = <A extends unknown[], R>(
  body: (element: HTMLElement, ...args: A) => R,
): ((this: HTMLElement, ...args: A) => R) =>
  ({
    method(this: HTMLElement, ...args: A): R {
      return body(this, ...args);
    },
  }).method;
