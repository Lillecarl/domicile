import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { CodeIcon } from "@phosphor-icons/react/dist/ssr/Code";
import { CookieIcon } from "@phosphor-icons/react/dist/ssr/Cookie";
import { HandPalmIcon } from "@phosphor-icons/react/dist/ssr/HandPalm";
import { KeyboardIcon } from "@phosphor-icons/react/dist/ssr/Keyboard";
import { LockIcon } from "@phosphor-icons/react/dist/ssr/Lock";
import { MonitorIcon } from "@phosphor-icons/react/dist/ssr/Monitor";
import { PaletteIcon } from "@phosphor-icons/react/dist/ssr/Palette";
import { PuzzlePieceIcon } from "@phosphor-icons/react/dist/ssr/PuzzlePiece";
import { RobotIcon } from "@phosphor-icons/react/dist/ssr/Robot";
import { ShieldCheckIcon } from "@phosphor-icons/react/dist/ssr/ShieldCheck";
import { SlidersHorizontalIcon } from "@phosphor-icons/react/dist/ssr/SlidersHorizontal";
import { UserCircleIcon } from "@phosphor-icons/react/dist/ssr/UserCircle";

import { PageId } from "./pages";

/** A page's icon, in the sidebar and in search results. */
export const PageIcon = ({ page }: { page: PageId }) => {
  switch (page) {
    case PageId.Appearance:
      return <PaletteIcon size={18} />;
    case PageId.Displays:
      return <MonitorIcon size={18} />;
    case PageId.Keyboard:
      return <KeyboardIcon size={18} />;
    case PageId.Power:
      return <LockIcon size={18} />;
    case PageId.Apps:
      return <AppWindowIcon size={18} />;
    case PageId.Profiles:
      return <UserCircleIcon size={18} />;
    case PageId.Privacy:
      return <ShieldCheckIcon size={18} />;
    case PageId.Extensions:
      return <PuzzlePieceIcon size={18} />;
    case PageId.Agents:
      return <RobotIcon size={18} />;
    case PageId.Advanced:
      return <CodeIcon size={18} />;
    case PageId.Shell:
      return <SlidersHorizontalIcon size={18} />;
    case PageId.Permissions:
      return <HandPalmIcon size={18} />;
    case PageId.SiteData:
      return <CookieIcon size={18} />;
  }
};
