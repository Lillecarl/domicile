import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCommand } from "./run-command";

/** What an approval signs: one pull request at one head, in one repository. */
export type ApprovalSubject = {
  readonly head: string;
  readonly pullRequest: number;
  readonly repository: string;
};

const SIGNATURE =
  /-----BEGIN PGP SIGNATURE-----\n[\s\S]+?-----END PGP SIGNATURE-----/g;

/** The text an approver signs. Its first line keeps a signature made for anything else from counting. */
export const approvalMessage = (subject: ApprovalSubject): string =>
  [
    "domicile-gate approve",
    `repository ${subject.repository}`,
    `pull-request ${subject.pullRequest}`,
    `head ${subject.head}`,
    "",
  ].join("\n");

export const signaturesIn = (comments: readonly string[]): string[] =>
  comments.flatMap((comment) => comment.match(SIGNATURE) ?? []);

/** Who may approve: the primary key fingerprints to trust, and files of armored public keys to find them in. */
export type Approvers = {
  readonly fingerprints: readonly string[];
  readonly keys: readonly string[];
};

/**
 * Whether any signature is a good signature of the subject by a subkey of an
 * approver's primary key. The keys files can come from anywhere: GnuPG takes a
 * subkey only with its primary key's binding signature, so whoever serves it
 * cannot add a key that passes for an approver's.
 */
export const isApproved = async (
  subject: ApprovalSubject,
  signatures: readonly string[],
  approvers: Approvers,
): Promise<boolean> => {
  const home = await mkdtemp(join(tmpdir(), "domicile-gate-"));
  try {
    const message = join(home, "message");
    // GnuPG merges the copies, so the newest expiry of each subkey wins.
    await gpg(home, ["--import", ...approvers.keys]);
    await writeFile(message, approvalMessage(subject));
    const signers = await Promise.all(
      signatures.map(async (signature, index) => {
        const file = join(home, `signature-${index}.asc`);
        await writeFile(file, `${signature}\n`);
        return goodSigner(home, file, message);
      }),
    );
    return signers.some(
      (signer) =>
        signer !== undefined && approvers.fingerprints.includes(signer),
    );
  } finally {
    await runCommand(["gpgconf", "--homedir", home, "--kill", "all"]);
    await rm(home, { force: true, recursive: true });
  }
};

const gpg = (home: string, args: readonly string[]): Promise<string> =>
  runCommand(["gpg", "--homedir", home, "--batch", "--quiet", ...args]);

/**
 * The primary key fingerprint of a good signature's signer. A bad, expired or
 * revoked one, or one by a key not in the keyring, has none: GnuPG reports
 * `GOODSIG` only for a signature that verifies by a key that is valid now.
 */
const goodSigner = async (
  home: string,
  signature: string,
  message: string,
): Promise<string | undefined> => {
  const child = Bun.spawn(
    [
      "gpg",
      "--homedir",
      home,
      "--batch",
      "--status-fd",
      "1",
      "--verify",
      signature,
      message,
    ],
    { stderr: "ignore", stdin: "ignore", stdout: "pipe" },
  );
  const [status] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  const lines = status.split("\n");
  const good = lines.some((line) => line.startsWith("[GNUPG:] GOODSIG "));
  const valid = lines.find((line) => line.startsWith("[GNUPG:] VALIDSIG "));
  return good && valid !== undefined ? valid.split(" ").at(-1) : undefined;
};
