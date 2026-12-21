import { css } from "../../../styled-system/css";
import { DomicilePage } from "../../page/DomicilePage";
import { shared } from "../../page/shared";
import { Dashboard } from "../../work/Dashboard";

export const metadata = shared({
  description:
    "What's being built in Domicile right now: the release's sagas, work in flight, what's next, and the checks each stable gets by hand.",
  path: "/work",
  title: "Work in progress · Domicile",
});

/** domicile-desktop.com/work: the work pool and the stable checklist, live from GitHub. */
const WorkPage = () => (
  <DomicilePage>
    <main className={mainStyles}>
      <h1 className={titleStyles}>Work in progress</h1>
      <Dashboard />
    </main>
  </DomicilePage>
);

export default WorkPage;

const mainStyles = css({
  display: "grid",
  gap: 6,
  marginInline: "auto",
  maxInlineSize: "6xl",
  paddingBlock: 10,
  paddingInline: 6,
});

const titleStyles = css({
  fontFamily: "display",
  fontSize: "4xl",
  fontWeight: "bold",
  margin: 0,
});
