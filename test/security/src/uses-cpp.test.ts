import { describe, expect, it } from "bun:test";

import { cppUses, gnUses } from "./uses-cpp";

/** What `uses` holds, each as `key entry`, in order. */
const shown = (uses: ReturnType<typeof cppUses>) =>
  uses
    .sort((a, b) => a.at - b.at)
    .map((use) => ("entry" in use ? `${use.key} ${use.entry}` : use.key));

describe(cppUses, () => {
  it("names each variable read, and {} for one named at run time", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          `constexpr char kVariable[] = "DOMICILE_X";
void F(const char* name) {
  getenv("HOME");
  std::getenv(kVariable);
  env->GetVar(name, &value);
  // getenv("COMMENTED");
}`,
        ),
      ),
    ).toEqual(["env HOME", "env DOMICILE_X", "env {}"]);
  });

  it("reads each start of a program as {}, and network headers", () => {
    expect(
      shown(
        cppUses(
          "a.cc",
          `#include "net/base/net_errors.h"
#include "base/files/file_path.h"
void F() { base::LaunchProcess(command_line, options); execvp(argv[0], argv); }`,
        ),
      ),
    ).toEqual(["network", "programs {}", "programs {}"]);
  });
});

describe(gnUses, () => {
  it("reads a dependency on a network target", () => {
    expect(
      shown(
        gnUses(
          "BUILD.gn",
          'deps = [\n  "//net",\n  # "//services/network/public",\n  "//base",\n]',
        ),
      ),
    ).toEqual(["network"]);
  });
});
