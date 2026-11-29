/** Runs a command with no shell and returns its stdout; throws when it fails. */
export const runCommand = async (
  args: readonly string[],
  stdin?: string,
): Promise<string> => {
  const child = Bun.spawn([...args], {
    stderr: "pipe",
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
    stdout: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code === 0) {
    return stdout;
  } else {
    throw new Error(`${args.join(" ")} exited ${code}: ${stderr}`);
  }
};
