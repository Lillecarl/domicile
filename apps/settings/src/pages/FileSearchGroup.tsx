import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";

import { css } from "../../styled-system/css";
import type { ConfigEditor } from "../config-editor";
import { DEFAULT_OMIT } from "../config-schema";
import { ListSetting } from "../ListSetting";

type Props = { editor: ConfigEditor };

/** `files.omit`: the paths the launcher's file search leaves out. */
export const FileSearchGroup = ({ editor }: Props) => {
  const { readOnly, set, settings } = editor;
  return (
    <RowGroup title="Launcher search leaves out">
      <p className={hintStyles}>
        Patterns for files under your home folder, as in a .gitignore. A pattern
        starting with ! takes a path back; the last match wins. The default
        leaves out hidden files.
      </p>
      <ListSetting
        addButton="Add pattern"
        addLabel="Add a pattern"
        disabled={readOnly !== undefined}
        items={settings.files.omit}
        onChange={(omit) => {
          set(
            ["files", "omit"],
            omit.join("\n") === DEFAULT_OMIT.join("\n") ? undefined : omit,
          );
        }}
        placeholder="Downloads/**"
      />
    </RowGroup>
  );
};

const hintStyles = css({ color: "muted", fontSize: "xs", margin: 0 });
