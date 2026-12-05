import type { LockingWindows } from "@domicile-desktop/sdk/pointer-lock";
import { followPointerLock } from "@domicile-desktop/sdk/pointer-lock";
import { useEffect } from "react";

/**
 * Locks the pointer for a game or VM viewer that asked, while its window has
 * the keyboard. See {@link followPointerLock}.
 */
export const usePointerLock = (windows: LockingWindows) => {
  useEffect(() => followPointerLock(windows, document), [windows]);
};
