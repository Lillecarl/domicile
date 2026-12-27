# Work in progress

[work.domicile-desktop.com](https://work.domicile-desktop.com): the work pool
(issue #3449, written by the pool's sync) and the stable checklist (issues
labeled `verify stable`), read live from GitHub.

- Its own Vercel project, released from `main` (`vercel.json`,
  `vercel-ignore.sh`).
- The maintainer signs in with a GitHub App (Issues only, on this repository)
  to tick checks; set `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` in
  the project's Production environment. Without them the page links each list
  to GitHub.
- Tabs link as `#everything` and `#verify`.
- The header picks the theme: System (the default), Light or Dark, remembered in
  the browser.
