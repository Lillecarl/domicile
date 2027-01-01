// The screens the library's dialogs look up to open on one of them.

import { DisplayProvider } from "@domicile-desktop/sdk-component-library/DisplayProvider";
import { useDomicile } from "@domicile-desktop/sdk-react/domicile-provider";
import type { PropsWithChildren } from "react";
import { useMemo } from "react";

/** Goes around each dialog from the library that is given a `screen`. */
export const DialogScreens = ({ children }: PropsWithChildren) => {
  const { displays } = useDomicile();
  const source = useMemo(() => {
    const list = () =>
      displays.list?.map(({ height, name, scale, width, x, y }) => ({
        name,
        position: [x, y] as const,
        scale,
        size: [width, height] as const,
      }));
    return {
      displays: list(),
      onDisplays: (
        heard: (now: NonNullable<ReturnType<typeof list>>) => void,
      ) =>
        displays.on("change", () => {
          heard(list() ?? []);
        }),
    };
  }, [displays]);
  return <DisplayProvider source={source}>{children}</DisplayProvider>;
};
