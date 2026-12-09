// biome-ignore lint/style/noCommonJs: the fixture is an app as packaged, whose main is CommonJS.
const { app, BrowserWindow, clipboard } = require("electron");
app.whenReady().then(() => {
  const window = new BrowserWindow({ height: 480, width: 640 });
  window.loadFile("index.html");
  clipboard.writeText("copied by fixture");
});
