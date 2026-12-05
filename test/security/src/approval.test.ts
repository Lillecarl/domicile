import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { approvalMessage, isApproved, signaturesIn } from "./approval";

const SUBJECT = { head: "abc123", pullRequest: 42, repository: "o/r" };
const HELD = { held: "f00d", pullRequest: 42, repository: "o/r" };

describe("approvalMessage", () => {
  it("names the repository, the pull request and the head", () => {
    expect(approvalMessage(SUBJECT)).toBe(
      "domicile-gate approve\nrepository o/r\npull-request 42\nhead abc123\n",
    );
  });

  it("or the findings' fingerprint", () => {
    expect(approvalMessage(HELD)).toBe(
      "domicile-gate approve\nrepository o/r\npull-request 42\nheld f00d\n",
    );
  });
});

describe("signaturesIn", () => {
  it("finds every armored signature in the comments", () => {
    const signature =
      "-----BEGIN PGP SIGNATURE-----\n\niHUEABYKAB0=\n=abcd\n-----END PGP SIGNATURE-----";
    expect(
      signaturesIn([
        "no signature",
        `Approved.\n\n\`\`\`\n${signature}\n\`\`\``,
      ]),
    ).toEqual([signature]);
  });
});

describe("isApproved", () => {
  let home = "";
  let keys = "";
  let approver = "";
  const sign = (user: string, message: string): Promise<string> =>
    Bun.$`gpg --homedir ${home} --batch --local-user ${user} --armor --detach-sign < ${new Response(message)}`.text();

  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "approval-"));
    for (const user of ["approver@t", "stranger@t"]) {
      await Bun.$`gpg --homedir ${home} --batch --passphrase "" --quick-gen-key ${user} ed25519 sign never`.quiet();
    }
    // The downloaded keys hold the stranger's too: only the pinned fingerprint counts.
    keys = join(home, "keys.asc");
    await writeFile(
      keys,
      await Bun.$`gpg --homedir ${home} --armor --export approver@t stranger@t`.text(),
    );
    approver =
      (
        await Bun.$`gpg --homedir ${home} --with-colons --fingerprint approver@t`.text()
      )
        .split("\n")
        .find((line) => line.startsWith("fpr:"))
        ?.split(":")[9] ?? "";
  });

  afterAll(async () => {
    await Bun.$`gpgconf --homedir ${home} --kill all`.quiet();
    await rm(home, { force: true, recursive: true });
  });

  it("accepts an approver's signature of this head", async () => {
    const signature = await sign("approver@t", approvalMessage(SUBJECT));
    expect(
      await isApproved([HELD, SUBJECT], [signature], {
        fingerprints: [approver],
        keys: [keys],
      }),
    ).toBe(true);
  });

  it("accepts an approver's signature of the findings' fingerprint", async () => {
    const signature = await sign("approver@t", approvalMessage(HELD));
    expect(
      await isApproved([HELD, SUBJECT], [signature], {
        fingerprints: [approver],
        keys: [keys],
      }),
    ).toBe(true);
  });

  it("refuses a signature of another fingerprint, as a head or for another pull request", async () => {
    const signatures = await Promise.all([
      sign("approver@t", approvalMessage({ ...HELD, held: "beef" })),
      sign(
        "approver@t",
        approvalMessage({ head: "f00d", pullRequest: 42, repository: "o/r" }),
      ),
      sign("approver@t", approvalMessage({ ...HELD, pullRequest: 43 })),
    ]);
    expect(
      await isApproved([HELD], signatures, {
        fingerprints: [approver],
        keys: [keys],
      }),
    ).toBe(false);
  });

  it("refuses a signature of another head, or by someone else", async () => {
    const otherHead = await sign(
      "approver@t",
      approvalMessage({ ...SUBJECT, head: "def456" }),
    );
    const stranger = await sign("stranger@t", approvalMessage(SUBJECT));
    expect(
      await isApproved([HELD, SUBJECT], [otherHead, stranger], {
        fingerprints: [approver],
        keys: [keys],
      }),
    ).toBe(false);
  });
});
