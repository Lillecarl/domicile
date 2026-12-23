import type {
  ConfigEnv,
  InlineConfig,
  UserConfig,
  UserConfigExport,
} from "vite";
import { mergeConfig, resolveConfig } from "vite";
import { z } from "zod";

import { importOutside } from "./import-outside";

const isObject = (value: unknown): boolean =>
  typeof value === "object" && value !== null;

/** What a vite config exports: a config, or what makes one. */
const exported = z.object({
  default: z.custom<UserConfigExport>(
    (value) => typeof value === "function" || isObject(value),
  ),
});

const configSchema = z.custom<UserConfig>(
  isObject,
  "a vite config must export or return an object",
);

/**
 * `ours` over what the vite config `file` exports, as Vite merges a config
 * file with its options.
 *
 * Vite isn't given the file. To load it, Vite writes it to a module of its own
 * or changes how `require` loads files, and the runtime sandbox refuses both.
 */
export const withViteConfig = async (
  file: string | undefined,
  command: ConfigEnv["command"],
  ours: UserConfig,
): Promise<InlineConfig> => {
  if (file === undefined) {
    return { ...ours, configFile: false };
  } else {
    const mode = command === "build" ? "production" : "development";
    // Sets NODE_ENV if it's unset, which Vite does before it loads a config,
    // since one may read it.
    await resolveConfig(
      { configFile: false, envDir: false },
      command,
      mode,
      mode,
    );
    const { default: config } = exported.parse(await importOutside(file));
    const made = await (typeof config === "function"
      ? config({ command, isPreview: false, isSsrBuild: false, mode })
      : config);
    return {
      ...mergeConfig(configSchema.parse(made), ours),
      configFile: false,
    };
  }
};
