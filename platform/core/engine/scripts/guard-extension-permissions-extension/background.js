// Fixture for guard-extension-permissions.sh. Asks permissions.request for its
// optional permissions once at startup, with no user gesture, and then once
// per click of its button, in the order of `CLICKS`.
//
// Prints `GUARD <name> <answer> has=<what it holds then>` for each, and puts
// `<name>` in the button's title, which tells the shell to click again.
//
// Read from `globalThis` because the repo's linter does not know the
// extension global `chrome`.
// A block, so its names stay its own rather than the page's globals.
{
  const { action, permissions } = globalThis.chrome;

  const ALL = {
    origins: ["http://127.0.0.1/*"],
    permissions: ["alarms", "downloads"],
  };
  // Chrome has no warning for this one, and gives it unasked.
  const QUIET = { permissions: ["alarms"] };

  // What each click asks for. The shell answers by the name.
  const CLICKS = [
    ["no-tab", [ALL]],
    ["dismissed", [ALL]],
    ["unclaimed", [ALL]],
    ["quiet", [QUIET]],
    ["twice", [ALL, ALL]],
    ["accepted", [ALL]],
    // Given and then removed, which Chrome gives again unasked.
    ["again", [ALL]],
    ["locked", [ALL]],
    ["locked-meanwhile", [ALL]],
    ["gone", [ALL]],
  ];

  const say = (what) => {
    console.log(`GUARD ${what}`);
  };

  const held = async () => {
    const { origins = [], permissions: names = [] } =
      await permissions.getAll();
    return [...names, ...origins].sort().join(",") || "nothing";
  };

  // Asks before anything is awaited, which would lose the click's gesture.
  const ask = async (name, wanted) => {
    const answers = await Promise.all(
      wanted.map((one) =>
        permissions.request(one).catch((error) => `refused: ${error.message}`),
      ),
    );
    say(`${name} ${answers.join(" ")} has=${await held()}`);
    if (answers.includes(true)) {
      await permissions.remove(ALL);
      say(`${name} removed has=${await held()}`);
    }
  };

  let clicks = 0;
  action.onClicked.addListener(() => {
    const [name, wanted] = CLICKS[clicks];
    clicks += 1;
    ask(name, wanted)
      .then(() => action.setTitle({ title: name }))
      .catch((error) => {
        say(`failed ${name} ${error.message}`);
      });
  });

  ask("no-gesture", [ALL])
    .then(() => action.setTitle({ title: "no-gesture" }))
    .catch((error) => {
      say(`failed no-gesture ${error.message}`);
    });
}
