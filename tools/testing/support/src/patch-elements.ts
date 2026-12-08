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
