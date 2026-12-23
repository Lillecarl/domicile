import type { Metadata } from "next";

import { Dashboard } from "../dashboard/Dashboard";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  description:
    "What's being built in Domicile right now: the release's sagas, work in flight, what's next, and the checks each stable gets by hand.",
  metadataBase: new URL("https://work.domicile-desktop.com"),
  title: "Work in progress · Domicile",
};

/** work.domicile-desktop.com: the work pool and the stable checklist, live from GitHub. */
const WorkPage = () => (
  <main>
    <Dashboard />
  </main>
);

export default WorkPage;
