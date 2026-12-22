import { Tabs } from "@domicile-desktop/sdk-component-library/Tabs";
import { useId, useState } from "react";

import { css } from "../../styled-system/css";
import { stack } from "../../styled-system/patterns";
import { CodeEditor } from "../CodeEditor";
import type { Report } from "../config-editor";
import type { HostFile, SettingsFiles, Target } from "../host";

type Props = {
  files: SettingsFiles;
  onWrite: (file: Target, text: string) => Promise<void>;
  report: Report;
};

/** The config and the shell as code, each in an editor. */
export const CodeGroup = ({ files, onWrite, report }: Props) => {
  const headingId = useId();
  // Kept here so switching tabs keeps an unsaved edit.
  const [drafts, setDrafts] = useState<
    Readonly<Partial<Record<Target, string>>>
  >({});
  const editor = (target: Target, file: HostFile | undefined, none: string) =>
    file === undefined ? (
      <p className={noneStyles}>{none}</p>
    ) : (
      <CodeEditor
        draft={drafts[target]}
        file={file}
        onDraft={(draft) => {
          setDrafts((current) => ({ ...current, [target]: draft }));
        }}
        onSave={(text) => {
          onWrite(target, text).then(() => {
            setDrafts((current) => ({ ...current, [target]: undefined }));
          }, report("Couldn't save"));
        }}
      />
    );
  return (
    <section aria-labelledby={headingId} className={groupStyles}>
      <h2 className={headingStyles} id={headingId}>
        Edit as code
      </h2>
      <Tabs
        defaultValue="config"
        label="File"
        tabs={[
          {
            content: editor(
              "config",
              files.config,
              "This desktop has no config file, so it runs the defaults.",
            ),
            label: "Config",
            value: "config",
          },
          {
            content: editor(
              "shell",
              files.shell,
              "This desktop's shell is a package, which has no file to edit here.",
            ),
            label: "Shell",
            value: "shell",
          },
        ]}
      />
    </section>
  );
};

const groupStyles = stack({ gap: 2.5 });

const headingStyles = css({
  fontSize: "md",
  fontWeight: "semibold",
  letterSpacing: "tight",
  margin: 0,
});

const noneStyles = css({ color: "muted", fontSize: "sm", paddingBlock: 4 });
