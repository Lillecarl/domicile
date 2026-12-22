import type { ConfigPageProps } from "../config-editor";
import { Page } from "../Page";
import { AppLimitsGroup } from "./AppLimitsGroup";
import { FileSearchGroup } from "./FileSearchGroup";
import { StartupGroup } from "./StartupGroup";

/** What opens at startup, what the launcher finds, and what apps may do. */
export const AppsPage = ({ editor, title }: ConfigPageProps) => (
  <Page readOnly={editor.readOnly} title={title}>
    <StartupGroup editor={editor} />
    <FileSearchGroup editor={editor} />
    <AppLimitsGroup editor={editor} />
  </Page>
);
