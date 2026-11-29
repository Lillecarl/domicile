import type { NotificationsHandle } from "@domicile-desktop/manganese-notifications/notifications-context";
import { bellId } from "@domicile-desktop/manganese-notifications/notifications-context";
import { AnimatedBellIcon } from "@domicile-desktop/sdk-component-library/AnimatedBellIcon";
import { CountBadge } from "@domicile-desktop/sdk-component-library/CountBadge";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { Tooltip } from "@domicile-desktop/sdk-component-library/Tooltip";

import { barButton } from "../styled-system/patterns";

type Props = {
  /** Opens the drawer under this bell. */
  handle: NotificationsHandle;
  /** Toasts are held back; the bell is struck through. */
  paused: boolean;
  /** The bar's monitor. */
  screen: string;
  /** How many arrived since the drawer was last opened. */
  unread: number;
};

/**
 * The bar's bell: opens the notification drawer under itself and shows the
 * unseen count.
 *
 * It swings when the count goes up, to point back to notifications whose
 * toasts have gone, and not when they are read.
 */
export const NotificationBell = ({ handle, paused, screen, unread }: Props) => {
  const label = [
    "Notifications",
    ...(unread === 0 ? [] : [`${unread} unread`]),
    ...(paused ? ["paused"] : []),
  ].join(", ");
  return (
    <Tooltip
      content={label}
      tone="overPhoto"
      trigger={
        <Popover.Trigger
          aria-label={label}
          className={buttonStyles}
          // For `screenOfBell`.
          data-bell-screen={screen}
          data-unread={unread > 0 ? "" : undefined}
          handle={handle}
          id={bellId(screen)}
        >
          <AnimatedBellIcon
            cue={unread === 0 ? undefined : unread}
            off={paused}
            size={15}
          />
          <CountBadge count={unread} />
        </Popover.Trigger>
      }
    />
  );
};

const buttonStyles = barButton({ position: "relative" });
