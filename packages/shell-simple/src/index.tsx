// Entry point: `Shell` takes the desktop and mounts the React desktop.
// Importing this module only installs its stylesheet.

import type { Shell as ShellModule } from "@domicile-desktop/sdk/shell";
import { mount } from "@domicile-desktop/sdk-react/mount";

import { Shell as Desktop } from "./Shell";

import "./shell.css";

/** The simple desktop, mounted into `root`. */
export const Shell: ShellModule = mount(Desktop);
