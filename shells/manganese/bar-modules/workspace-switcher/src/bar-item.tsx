import { useBar } from "@domicile-desktop/manganese-bar/bar-context";
import { workspacesOn } from "@domicile-desktop/manganese-window-management/window-state";
import { useWorkspaces } from "@domicile-desktop/manganese-window-management/workspaces-context";
import { useMemo } from "react";

import { hstack } from "../styled-system/patterns";
import { OverviewButton } from "./OverviewButton";
import { Workspaces } from "./Workspaces";

/**
 * The overview button, then this screen's workspaces, with the visible one
 * marked.
 */
export const WorkspaceSwitcher = () => {
  const { screen } = useBar();
  const {
    agents,
    current,
    focused,
    homes,
    overviewOpen,
    select,
    shared,
    titles,
    toggleOverview,
    urgent,
  } = useWorkspaces();
  const workspaces = useMemo(
    () => workspacesOn({ homes }, screen),
    [homes, screen],
  );
  return (
    <div className={rowStyles}>
      <OverviewButton onToggle={toggleOverview} open={overviewOpen} />
      <Workspaces
        agents={agents}
        current={shownOn(current, screen)}
        focused={focused === screen}
        onSelect={select}
        overviewOpen={overviewOpen}
        shared={shared}
        titles={titles}
        urgent={urgent}
        workspaces={workspaces}
      />
    </div>
  );
};

/** The workspace `screen` shows. Throws for a screen with none. */
const shownOn = (
  current: Readonly<Record<string, string>>,
  screen: string,
): string => {
  const workspace = current[screen];
  if (workspace === undefined) {
    throw new Error(`manganese: screen ${screen} shows no workspace`);
  } else {
    return workspace;
  }
};

const rowStyles = hstack({ gap: 1 });
