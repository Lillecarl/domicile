import type { Result } from "@cprussin/option-result";
import type { SystemError } from "@domicile-desktop/sdk/system";

/**
 * Whether hardware is absent: not looked for yet, or
 * not there. A failed look shows the item, since the hardware may be there.
 */
export const isAbsent = (
  present: Result<boolean, SystemError> | undefined,
): boolean =>
  present === undefined ||
  present.match({ Err: () => false, Ok: (has) => !has });
