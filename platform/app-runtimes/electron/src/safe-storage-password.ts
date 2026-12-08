#!/usr/bin/env bun
// Reads an app's safe storage password from the Secret Service, creating it
// the first time, and prints `{"password": …}` as JSON (null with no Secret
// Service): how `safeStoragePasswordSync` blocks the host until it has it.
// `safe-storage-password.ts <bus address> <application>`.

// First: before any module makes a schema.
import "./zod-without-eval";

import { connectBus } from "./bus";
import { readSafeStoragePassword } from "./secret-service";

const [address = "", application = ""] = process.argv.slice(2);
const read = async () => {
  const bus = connectBus(address);
  try {
    const password = await readSafeStoragePassword(bus, application);
    process.stdout.write(JSON.stringify({ password: password ?? null }));
  } finally {
    bus.disconnect();
  }
};

// Not awaited at the top level, which the sandbox's compartments can't run.
read().catch((error: unknown) => {
  // biome-ignore lint/suspicious/noConsole: the process's last words, as Bun's own for an uncaught error
  console.error(error);
  process.exit(1);
});
