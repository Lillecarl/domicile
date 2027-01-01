# Work in progress

[work.domicile-desktop.com](https://work.domicile-desktop.com): the work pool
(issue #3449, written by the pool's sync) and the verification log (issues
labeled `verify stable`), read live from GitHub.

- Its own Vercel project, released from `main` (`vercel.json`,
  `vercel-ignore.sh`).
- The maintainer signs in with a GitHub App (Issues only, on this repository)
  to log results; set `GITHUB_APP_CLIENT_ID` and `GITHUB_APP_CLIENT_SECRET` in
  the project's Production environment. Without them the page links each list
  to GitHub. A sign-in lasts until six months pass without a visit.
- Tabs link as `#everything` and `#verify`.
- The header picks the theme: System (the default), Light or Dark, remembered in
  the browser.

## Verification log

- Each stable has an issue; each check is a task-list line in it, with its
  results nested below, newest first:

  ```markdown
  - [x] **Headline.** What to try and what you should see. ([#N](url))
    - **Passed** · 2026-12-27 19:52 UTC · cprussin, by hand · stable 82e61d5 · lyra · optional note
  ```

- The box is ticked when the newest result passed. `by agent` means an agent
  drove Domicile; its pass counts. A tick with no result reads "Tested, no
  details".
- The page picks lyra and the newest stable; the login and time fill themselves in.
- Hardware is the list in issue #4755. Add to it on the page; change or remove
  one in the issue.
- A finished stable folds shut under **All**, unless it's the first one listed.
  The filters count its checks and show them.
- **Skip** sets aside an untested check that needs hardware or an account the
  maintainer lacks. It ticks the box, so the stable can finish:
  `- **Skipped** · 2026-12-27 19:52 UTC · cprussin · optional note`. A result
  logged later replaces it, and removing the skip unticks the box.
- "Needs retest" marks a passed check whose code changed by the newest stable.
  The pool's sync finds them and lists them in issue #4757.
- A stable whose issue is full keeps its passed checks in a second one, marked
  `part=2` beside the same `sha`. The pool's sync moves them.
