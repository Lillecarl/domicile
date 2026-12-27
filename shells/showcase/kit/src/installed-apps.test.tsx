import { describe, expect, it } from "bun:test";
import { Ok } from "@cprussin/option-result";
import { FakeDesktop } from "@domicile-desktop/sdk/fake-desktop";
import type { InstalledApp } from "@domicile-desktop/sdk/system";
import { FakeDomicile } from "@domicile-desktop/sdk-react/fake-domicile";
import { act, render } from "@testing-library/react";

import { useInstalledApps } from "./installed-apps";

const installed = (name: string, noDisplay = false): InstalledApp => ({
  command: [name],
  comment: undefined,
  genericName: undefined,
  icon: undefined,
  id: `${name}.desktop`,
  keywords: [],
  mimeTypes: [],
  name,
  noDisplay,
  origin: undefined,
  preview: undefined,
  terminal: false,
  windowClass: undefined,
});

describe("useInstalledApps", () => {
  it("reads them each time it is wanted, by name, less the hidden", async () => {
    const fake = new FakeDesktop();
    const apps = [installed("Zed"), installed("Ark"), installed("Bg", true)];
    fake.answer("apps.installed", () => Ok(apps));
    let shown: readonly InstalledApp[] = [];
    const Shell = ({ wanted }: { wanted: boolean }) => {
      shown = useInstalledApps(wanted);
      return undefined;
    };
    const drawn = (wanted: boolean) => (
      <FakeDomicile fake={fake}>
        <Shell wanted={wanted} />
      </FakeDomicile>
    );
    const { rerender } = render(drawn(false));
    expect(fake.calls.map(([name]) => name)).not.toContain("apps.installed");
    await act(async () => {
      rerender(drawn(true));
      await Bun.sleep(0);
    });
    expect(shown.map(({ name }) => name)).toEqual(["Ark", "Zed"]);
  });
});
