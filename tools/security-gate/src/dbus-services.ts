/**
 * What a program's reach over D-Bus counts as: a service that starts a
 * program for whoever asks is as good as starting it.
 */

/**
 * The entry a policy lists under `programs` for a call to a service named at
 * run time: any service, one that starts programs among them, but not a
 * program started by the code itself, which is `{}`.
 */
export const ANY_SERVICE = "D-Bus {}";

/**
 * Names that start whatever program a call gives them, or set the
 * environment of what the bus starts.
 */
const STARTS =
  /^(?:org\.freedesktop\.(?:systemd1|machine1|portable1|PackageKit|Flatpak|portal\.Flatpak)|org\.gnome\.Shell|org\.kde\.klauncher\d*|UpdateActivationEnvironment)$/u;

/** Services that send what they are asked off the machine. */
const NETWORK = /^org\.freedesktop\.(?:resolve1|import1)$/u;

/** What naming the D-Bus service `name` counts as, if anything. */
export const serviceKey = (
  name: string,
): "network" | "programs" | undefined => {
  if (STARTS.test(name)) {
    return "programs";
  } else if (NETWORK.test(name)) {
    return "network";
  } else {
    return undefined;
  }
};

/** Each name `serviceKey` counts anywhere in `text`, JSON say. */
export const servicesIn = (text: string): string[] =>
  (text.match(/[\w-]+(?:\.[\w-]+)*/gu) ?? []).filter(
    (name) => serviceKey(name) !== undefined,
  );
