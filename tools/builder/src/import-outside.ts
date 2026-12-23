/**
 * What `file`, a module of the user's, exports.
 *
 * A function makes the import, not this module: the runtime sandbox lets
 * only the caller of what made an object change it, and shares a module's
 * own objects with every package. Vite changes the plugins a config holds.
 */
export const importOutside = async (file: string): Promise<unknown> => {
  const { load } = await import(
    "data:text/javascript,export const load = (file) => import(file);"
  );
  return load(file);
};
