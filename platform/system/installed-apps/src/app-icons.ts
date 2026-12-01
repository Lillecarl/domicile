// Icon names resolved to `data:` URLs, for a desktop entry's `Icon` and
// `X-Domicile-Preview` and a tray menu's `icon-name`.
//
// The compositor finds them, by the icon theme spec, with the lookup the tray
// and notifications use: `domicile.apps.icons`.

import type { Option, Result } from "@cprussin/option-result";
import { None, Some } from "@cprussin/option-result";
import type { FoundIcon, SystemError } from "@domicile-desktop/sdk/system";
import type { AppsDesktop } from "./apps-desktop";

/** An icon by name, as a `data:` URL, or nothing if none is usable. */
export type IconLookup = (
  name: string,
) => Promise<Result<Option<string>, SystemError>>;

/** An icon found by {@link themedIcons}. */
export type ThemedIcon = Omit<FoundIcon, "name">;

export type ThemedIconLookup = (
  name: string,
) => Promise<Result<Option<ThemedIcon>, SystemError>>;

export type IconOptions = {
  /** The icon theme searched before `hicolor`, such as `readIconTheme` reads. */
  theme?: string | undefined;
  /** The size drawn at, in CSS pixels. 48, a launcher row's, by default. */
  size?: number;
};

/** {@link themedIcons}' URLs alone, for pictures that keep their own colors. */
export const appIcons = (
  domicile: Pick<AppsDesktop, "apps">,
  contexts: readonly string[] = ["apps"],
  options: IconOptions = {},
): IconLookup => {
  const lookup = themedIcons(domicile, contexts, options);
  return async (name) =>
    (await lookup(name)).map((icon) => icon.map(({ url }) => url));
};

/**
 * Icons in `contexts` (`apps`, `actions`, `status` and so on). A name with no
 * icon falls back to its `-symbolic` one. An absolute name is read as a file,
 * as the spec allows.
 *
 * Looks each name up once, and the names asked for together, such as a
 * list's rows, in one call. Make a new lookup to see newly installed icons.
 */
export const themedIcons = (
  domicile: Pick<AppsDesktop, "apps">,
  contexts: readonly string[] = ["apps"],
  { size = 48, theme }: IconOptions = {},
): ThemedIconLookup => {
  const looked = new Map<
    string,
    Promise<Result<Option<ThemedIcon>, SystemError>>
  >();
  let waiting: string[] = [];
  let batch:
    | Promise<Result<ReadonlyMap<string, ThemedIcon>, SystemError>>
    | undefined;
  const found = (): Promise<
    Result<ReadonlyMap<string, ThemedIcon>, SystemError>
  > => {
    batch ??= Promise.resolve().then(async () => {
      const names = waiting;
      waiting = [];
      batch = undefined;
      return (await domicile.apps.icons(names, { contexts, size, theme })).map(
        (icons) =>
          new Map(icons.map(({ name, ...icon }) => [name, icon] as const)),
      );
    });
    return batch;
  };
  return (name) => {
    const known = looked.get(name);
    if (known === undefined) {
      waiting.push(name);
      const lookup = found().then((icons) =>
        icons.map((byName) => {
          const icon = byName.get(name);
          return icon === undefined ? None<ThemedIcon>() : Some(icon);
        }),
      );
      looked.set(name, lookup);
      return lookup;
    } else {
      return known;
    }
  };
};
