#!/usr/bin/env node
// Asks the desktop's file chooser portal once and prints its answer as JSON:
// how `chooseFileSync` blocks the host until the user answers.
// `choose-file.ts <bus address> '{"method":"OpenFile","title":"Open","options":{…}}'`.

// First: before any module makes a schema.
import "./zod-without-eval.ts";

import { connectBus } from "./bus.ts";
import { chooseFile } from "./desktop.ts";
import type { ChooserMethod, ChooserOptions } from "./electron/dialog.ts";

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
  // biome-ignore lint/suspicious/noConsole: the process's last words, as Node's own for an uncaught error
  console.error(error);
  process.exit(1);
});
