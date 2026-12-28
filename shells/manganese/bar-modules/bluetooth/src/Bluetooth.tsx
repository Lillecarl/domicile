import type { Result } from "@cprussin/option-result";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { AnimatedBluetoothIcon } from "@domicile-desktop/sdk-component-library/AnimatedBluetoothIcon";
import { Panel } from "@domicile-desktop/sdk-component-library/Panel";
import { Popover } from "@domicile-desktop/sdk-component-library/Popover";
import { Tooltip } from "@domicile-desktop/sdk-component-library/Tooltip";
import type { SharedWatch } from "@domicile-desktop/sdk-react/shared-watch";
import { useSharedWatch } from "@domicile-desktop/sdk-react/use-shared-watch";
import { isAbsent } from "@domicile-desktop/sdk-react/watch-presence";
import type { Bluetooth as Reading } from "@domicile-desktop/system-bluetooth/bluetooth";
import { cva } from "../styled-system/css";
import { barButton } from "../styled-system/patterns";
import { BluetoothPanel } from "./BluetoothPanel";
import type { BluetoothActions } from "./bluetooth-actions";
import { BLUETOOTH_ACTIONS } from "./bluetooth-actions";
import { labelOf, unavailableLabelOf } from "./bluetooth-labels";
import { iconStateOf } from "./icon-state";

type Props = {
  /** The desk's Bluetooth, from BlueZ. */
  bluetooth: SharedWatch<Result<Reading, SystemError>>;
  /** Whether the machine has Bluetooth hardware, from `/sys`. */
  hardware: SharedWatch<Result<boolean, SystemError>>;
  /** The host whose system calls reach BlueZ. */
  domicile: Domicile;
  /**
   * Whether the desktop is locked. A locked desktop refuses power, pairing and
   * connecting, so the icon only shows the state.
   */
  locked?: boolean | undefined;
  /** Injectable so tests can see what the panel asks for. */
  actions?: BluetoothActions | undefined;
};

/**
 * The Bluetooth item on the bar: an icon for off, on or connected, named with
 * the connected devices and their batteries. Dims while off. A click opens the {@link BluetoothPanel}. On a locked
 * desktop it is the icon alone.
 *
 * Hidden only on a machine without Bluetooth hardware. With hardware and no
 * adapter from BlueZ, such as while rfkill blocks the radio or BlueZ fails, it
 * is the icon alone, saying why.
 */
export const Bluetooth = ({
  actions = BLUETOOTH_ACTIONS,
  bluetooth,
  domicile,
  hardware,
  locked = false,
}: Props) => {
  const reading = useSharedWatch(bluetooth);
  const present = useSharedWatch(hardware);
  const usable = reading?.match({
    Err: () => undefined,
    Ok: (found) => (found.adapters.length > 0 ? found : undefined),
  });
  if (usable !== undefined) {
    return locked ? (
      <Status reading={usable} />
    ) : (
      <Item actions={actions} host={domicile} reading={usable} />
    );
  } else if (isAbsent(present)) {
    return undefined;
  } else {
    return <Unavailable reading={reading} />;
  }
};

/** The icon alone, saying why BlueZ reports no adapter. */
const Unavailable = ({
  reading,
}: {
  reading: Result<Reading, SystemError> | undefined;
}) => {
  const failure = reading?.match({
    Err: (error) => error.message,
    Ok: () => undefined,
  });
  const label = unavailableLabelOf(reading === undefined, failure);
  return (
    <Tooltip
      content={label}
      tone="overPhoto"
      trigger={
        <span
          aria-label={label}
          className={statusStyles({
            dimmed: failure === undefined,
            failed: failure !== undefined,
          })}
          role="img"
        >
          <Icon connected={false} on={false} />
        </span>
      }
    />
  );
};

/** The icon alone, on a locked desktop. */
const Status = ({ reading }: { reading: Reading }) => {
  const on = reading.adapters.some(({ powered }) => powered);
  const connected = reading.devices.filter((device) => device.connected);
  const label = labelOf(on, connected);
  return (
    <Tooltip
      content={label}
      tone="overPhoto"
      trigger={
        <span
          aria-label={label}
          className={statusStyles({ dimmed: !on, failed: false })}
          role="img"
        >
          <Icon connected={connected.length > 0} on={on} />
        </span>
      }
    />
  );
};

/** The button and its panel once BlueZ has reported an adapter. */
const Item = ({
  actions,
  host,
  reading,
}: {
  actions: BluetoothActions;
  host: Domicile;
  reading: Reading;
}) => {
  const on = reading.adapters.some(({ powered }) => powered);
  const connected = reading.devices.filter((device) => device.connected);
  const label = labelOf(on, connected);
  return (
    <Popover
      align="center"
      side="bottom"
      tone="overPhoto"
      tooltip={label}
      trigger={
        <button
          aria-label={label}
          className={triggerStyles({ on })}
          type="button"
        >
          <Icon connected={connected.length > 0} on={on} />
        </button>
      }
      wide
    >
      <Panel title="Bluetooth" width="standard">
        <BluetoothPanel actions={actions} bluetooth={reading} host={host} />
      </Panel>
    </Popover>
  );
};

const Icon = ({ connected, on }: { connected: boolean; on: boolean }) => (
  <AnimatedBluetoothIcon size={15} state={iconStateOf(connected, on)} />
);

// Not the library's `Button`: its ghost variant uses `muted` text, which is
// unreadable over the wallpaper.
const triggerStyles = cva({
  base: barButton.raw(),
  variants: {
    on: {
      // Dims the icon alone, so the hover background stays as strong.
      false: { "& > svg": { opacity: "inactive" } },
      true: {},
    },
  },
});

// The button's box, so the bar's spacing is the same while locked.
const statusStyles = cva({
  base: {
    alignItems: "center",
    blockSize: 7,
    display: "inline-flex",
    flexShrink: 0,
    inlineSize: 7,
    justifyContent: "center",
  },
  variants: {
    dimmed: {
      false: {},
      true: { opacity: "inactive" },
    },
    failed: {
      false: {},
      true: { color: "warning" },
    },
  },
});
