// Which media player the keyboard's player keys act on.

import type { Player } from "@domicile-desktop/system-media/media";

type Playing = Pick<Player, "name" | "status">;

/**
 * `players`, the one that started playing last first: those `recent` doesn't
 * have as playing, then the rest in `recent`'s order, then the new ones.
 */
export const recentPlayers = <P extends Playing>(
  recent: readonly P[],
  players: readonly P[],
): readonly P[] => {
  const before = new Map(recent.map(({ name, status }) => [name, status]));
  const started = players.filter(
    ({ name, status }) =>
      status === "Playing" && before.get(name) !== "Playing",
  );
  const rest = players.filter((player) => !started.includes(player));
  return [
    ...started,
    ...recent.flatMap(({ name }) => rest.filter((each) => each.name === name)),
    ...rest.filter(({ name }) => !before.has(name)),
  ];
};

/** The player that is playing, else the last that did. */
export const chosenPlayer = <P extends Playing>(
  recent: readonly P[],
): P | undefined =>
  recent.find(({ status }) => status === "Playing") ?? recent[0];
