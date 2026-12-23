// `Properties.GetAll` on the objects of one of the network services.

import type { Result } from "@cprussin/option-result";
import { allProperties } from "@domicile-desktop/sdk/desktop/dbus-properties";
import type { SystemError } from "@domicile-desktop/sdk/system";
import { Bus } from "@domicile-desktop/sdk/system";
import type { z } from "zod";

import type { NetworkDesktop } from "./network-state";

/** Reads the properties of a system bus service's (`on`'s) objects. */
export const propertiesOn =
  (on: { readonly destination: string }) =>
  <T extends NonNullable<unknown>>(
    domicile: NetworkDesktop,
    path: string,
    interfaceName: string,
    schema: z.ZodType<T>,
  ): Promise<Result<T, SystemError>> =>
    allProperties(
      domicile.dbus,
      { ...on, bus: Bus.System, interface: interfaceName, path },
      schema,
    );
