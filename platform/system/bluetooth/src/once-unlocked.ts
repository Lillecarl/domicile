// Requests the lock refuses that must still be made: BlueZ goes on with what
// was started until it is told to stop. See docs/LOCK.md.

import type { Result } from "@cprussin/option-result";
import type { Domicile } from "@domicile-desktop/sdk/desktop/desktop";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

/** What tells when the desktop unlocks. */
export type LockableSession = Pick<Domicile["session"], "locked" | "on">;

/** What `ask` answers, asked again at each unlock while the lock refuses it. */
export const onceUnlocked = async <Value extends {}>(
  session: LockableSession,
  ask: () => Promise<Result<Value, SystemError>>,
): Promise<Result<Value, SystemError>> => {
  const answer = await ask();
  const refused = answer.match({
    Err: ({ kind }) => kind === SystemErrorKind.Locked,
    Ok: () => false,
  });
  if (refused) {
    await unlocked(session);
    return onceUnlocked(session, ask);
  } else {
    return answer;
  }
};

/** Settles at the next unlock, which comes after the refusal it is awaited for. */
const unlocked = (session: LockableSession): Promise<void> =>
  new Promise((resolve) => {
    const stop = session.on("lockchange", () => {
      if (session.locked === false) {
        stop();
        resolve();
      }
    });
  });
