// The shell guard-asks-promise.sh drives. It asks for `old` files and at once
// for `new` ones, then for `crash` ones, which the compositor dies on, and
// reports how each promise settled:
//
//   GUARD listening                   the channel is bound
//   GUARD asks old=<…> new=<…>
//   GUARD replaced                    `compositorreplaced` fired
//   GUARD across-restart crash=<…>

const settled = (promise, read) =>
  promise.then(read, (error) => error?.name ?? String(error));

export const HostShell = (_root, desktop) => {
  const host = desktop;
  if (host === null || host === undefined) {
    throw new Error(
      "guard-asks-promise: no desktop was handed to Shell, so this document" +
        " was not served by the forked engine",
    );
  }
  // Reading binds the channel, which is what has the compositor speak.
  void host.windows;
  console.log("GUARD listening");
  host.addEventListener("compositorreplaced", () => {
    console.log("GUARD replaced");
  });

  // Asked once the compositor has welcomed the channel.
  setTimeout(async () => {
    const old = host.searchFiles("old");
    const fresh = host.searchFiles("new");
    const [oldSays, newSays] = await Promise.all([
      settled(old, (found) => found.files.join(",")),
      settled(fresh, (found) => found.files.join(",")),
    ]);
    console.log(`GUARD asks old=${oldSays} new=${newSays}`);
    const crash = await settled(host.searchFiles("crash"), (found) =>
      found.files.join(","),
    );
    console.log(`GUARD across-restart crash=${crash}`);
  }, 1000);
};
