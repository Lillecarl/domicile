// The downloads panel holding 30 finished downloads and one still going, which
// clearing leaves.

import { Downloads } from "@domicile-desktop/manganese-bar-module-downloads";
import { desktop } from "@domicile-desktop/sdk/desktop/desktop";
import { FakeDomicileHost } from "@domicile-desktop/sdk/fake-host";
import { DomicileProvider } from "@domicile-desktop/sdk-react/domicile-provider";

import { Bar } from "../Bar";

const HOST = new FakeDomicileHost();
HOST.set({
  downloads: [
    ...Array.from({ length: 30 }, (_, index) => ({
      id: index.toString(),
      page: "https://example.com/",
      path: `/home/user/Downloads/report-${(index + 1).toString().padStart(2, "0")}.pdf`,
      receivedBytes: 1_000_000,
      state: "complete" as const,
      totalBytes: 1_000_000,
      window: "",
    })),
    {
      id: "going",
      page: "https://example.com/",
      path: "/home/user/Downloads/backup.zip",
      receivedBytes: 250_000,
      state: "in-progress",
      totalBytes: 1_000_000,
      window: "",
    },
  ],
});

export const DownloadsScene = () => (
  <DomicileProvider domicile={desktop(HOST.host)}>
    <Bar>
      <Downloads />
    </Bar>
  </DomicileProvider>
);
