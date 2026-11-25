import { describe, expect, it } from "bun:test";
import { appDesktop } from "@domicile-desktop/sdk/desktop/app-desktop";
import { wireLockReadout } from "@domicile-desktop/sdk/lock-readout";
import {
  exportedReadouts,
  lockScreenReadouts,
  recordingHost,
} from "@domicile-desktop/test-support/lock-screen-readouts";

import { lockScreenReadouts as exported } from "./lock-screen";
import { next, playPause, previous, readPlayer, watchPlayers } from "./media";

const MPV = "org.mpris.MediaPlayer2.mpv";

describe("on a lock screen", () => {
  it("exports the list recorded for it", () => {
    expect(exported.map(wireLockReadout)).toEqual(
      exportedReadouts("system-media"),
    );
  });

  it("sends only the recorded readouts", async () => {
    const { host, sent } = recordingHost();
    const domicile = appDesktop(host);
    const read = Promise.withResolvers<void>();

    const stop = watchPlayers(domicile, () => {
      read.resolve();
    });
    await read.promise;
    stop();
    await readPlayer(domicile, MPV);
    await playPause(domicile, MPV);
    await next(domicile, MPV);
    await previous(domicile, MPV);

    expect(sent).toEqual(lockScreenReadouts("system-media"));
  });
});
