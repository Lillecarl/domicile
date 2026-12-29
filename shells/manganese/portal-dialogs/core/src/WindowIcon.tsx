import type { App } from "@domicile-desktop/sdk-component-library/useAppNames";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { IconOr } from "./IconOr";

/** A window's application icon, or a window outline without one that loads. */
export const WindowIcon = ({ app }: { app: App | undefined }) => (
  <IconOr fallback={<AppWindowIcon aria-hidden />} icon={app?.icon} />
);
