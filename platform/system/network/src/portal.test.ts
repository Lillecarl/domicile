import { describe, expect, it } from "bun:test";
import type { Result } from "@cprussin/option-result";
import { Err, None, Ok, Some } from "@cprussin/option-result";
import type { Ran, SystemError } from "@domicile-desktop/sdk/system";
import { SystemErrorKind } from "@domicile-desktop/sdk/system";

import { checkPortal, PORTAL_PROBE } from "./portal";

/** Processes whose `curl` exits with `code` and writes `stdout`. */
const curl = (code: number, stdout: string) => ({
  argv: [] as readonly string[],
  run(argv: readonly string[]): Promise<Result<Ran, SystemError>> {
    this.argv = argv;
    const ran: Ran = { code, signal: undefined, stderr: "", stdout };
    return Promise.resolve(Ok(ran));
  },
});

describe("checkPortal", () => {
  it("asks for the probe without following its redirect", async () => {
    const system = curl(0, "204 ");
    await checkPortal({ processes: system });
    expect(system.argv[0]).toBe("curl");
    expect(system.argv).not.toContain("--location");
    expect(system.argv.at(-1)).toBe(PORTAL_PROBE);
  });

  it("outlasts a name lookup that waits out two dead nameservers", async () => {
    // glibc gives each nameserver 5 seconds before asking the next.
    const system = curl(0, "204 ");
    await checkPortal({ processes: system });
    const patience = system.argv[system.argv.indexOf("--max-time") + 1];
    expect(Number(patience)).toBeGreaterThan(10);
  });

  it("finds no portal when the probe answers 204", async () => {
    expect(await checkPortal({ processes: curl(0, "204 ") })).toStrictEqual(
      Ok(None()),
    );
  });

  it("signs in where a portal redirects the probe", async () => {
    expect(
      await checkPortal({
        processes: curl(0, "302 http://10.0.0.1/login?orig=gstatic"),
      }),
    ).toStrictEqual(Ok(Some("http://10.0.0.1/login?orig=gstatic")));
  });

  it.each([
    "file:///etc/passwd",
    "chrome://settings/",
    "javascript:alert(1)",
    "data:text/html,hi",
    "nonsense",
  ])(
    "signs in at the probe when a portal redirects to %s",
    async (redirect) => {
      // The network picks the redirect, and only a web page signs in to one.
      expect(
        await checkPortal({ processes: curl(0, `302 ${redirect}`) }),
      ).toStrictEqual(Ok(Some(PORTAL_PROBE)));
    },
  );

  it("signs in at the probe when a portal answers it with a page", async () => {
    expect(await checkPortal({ processes: curl(0, "200 ") })).toStrictEqual(
      Ok(Some(PORTAL_PROBE)),
    );
  });

  it("signs in at the probe when a portal answers that it must", async () => {
    expect(await checkPortal({ processes: curl(0, "511 ") })).toStrictEqual(
      Ok(Some(PORTAL_PROBE)),
    );
  });

  it.each(["403 ", "503 "])(
    "finds no portal when a filter refuses the probe with %s",
    async (answer) => {
      expect(await checkPortal({ processes: curl(0, answer) })).toStrictEqual(
        Ok(None()),
      );
    },
  );

  it("fails when curl gets no answer", async () => {
    // curl's code for a host it could not resolve.
    expect(await checkPortal({ processes: curl(6, "000 ") })).toStrictEqual(
      Err({
        kind: SystemErrorKind.Other,
        message: "curl exited 6 asking for the portal probe",
      }),
    );
  });
});
