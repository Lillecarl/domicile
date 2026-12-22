---
"@domicile-desktop/app-settings": minor
"@domicile-desktop/sdk-component-library": minor
"domicile": minor
---

Settings lists its pages in groups and searches them: `/` or Ctrl+F finds a
page, a setting or an option the shell declares, and opens it with its row
marked.

- Apps holds startup commands, what the launcher's search leaves out, and what
  apps may do. Advanced holds logs, the config and the shell as code. Site
  permissions and Site data open from Privacy, and the shell's options from
  Appearance. The old pages' addresses, such as `domicile-settings startup`,
  open the page that holds them.
- In a narrow window the list and the page take turns.
- The component library adds `RowGroup`, a raised group of rows under a
  heading, and the color tokens `page` and `raised`.
- Focus stays in the window as pages open and close, and Escape then Tab
  leaves the code editor. `Tabs` takes a `label`, its tab bar's name.
