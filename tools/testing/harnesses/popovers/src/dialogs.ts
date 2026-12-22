// Every dialog the harness checks. Add one by adding its scene here.

import type { ComponentType } from "react";
import { GrowingDialogScene } from "./scenes/growing-dialog";

/** A dialog whose contents change height. */
export type ResizingDialog = {
  /** Names it in the harness's command line and the story's `dialog` arg. */
  id: string;
  /**
   * What is pressed, in turn: a button's or choice's name starts with it.
   * Each press must change the dialog's height.
   */
  presses: readonly string[];
  /** Draws it open. */
  Scene: ComponentType;
};

export const DIALOGS: readonly ResizingDialog[] = [
  {
    id: "growing-dialog",
    presses: ["Show all", "Hide all"],
    Scene: GrowingDialogScene,
  },
];
