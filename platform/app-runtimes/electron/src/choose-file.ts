#!/usr/bin/env bun
// Asks the desktop's file chooser portal once and prints its answer as JSON:
// how `chooseFileSync` blocks the host until the user answers.
// `choose-file.ts <bus address> '{"method":"OpenFile","title":"Open","options":{…}}'`.

// First: before any module makes a schema.
import "./zod-without-eval";

import { connectBus } from "./bus";
import { chooseFile } from "./desktop";
import type { ChooserMethod, ChooserOptions } from "./electron/dialog";

const [address = "", request = ""] = process.argv.slice(2);
const { method, options, title } = JSON.parse(request) as {
  method: ChooserMethod;
  title: string;
  options: ChooserOptions;
};
const ask = async () => {
  const bus = connectBus(address);
  try {
    process.stdout.write(
      JSON.stringify(await chooseFile(bus, method, title, options)),
    );
  } finally {
    bus.disconnect();
  }
};

// Not awaited at the top level, which the sandbox's compartments can't run.
ask().catch((error: unknown) => {
  // biome-ignore lint/suspicious/noConsole: the process's last words, as Bun's own for an uncaught error
  console.error(error);
  process.exit(1);
});
