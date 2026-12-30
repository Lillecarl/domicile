// Fixture for guard-extension-pages-close.sh: logs `GUARD allowed` in the
// private profile's copy, the one that may see private windows.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { extension } = globalThis.chrome;

  extension.isAllowedIncognitoAccess().then(
    (allowed) => {
      if (allowed) {
        console.log("GUARD allowed");
      }
    },
    (error) => {
      console.log(`GUARD failed ${error.message}`);
    },
  );
}
