---
"@domicile-desktop/engine": patch
"domicile": patch
---

Agents' browser tools wait for pages to load: `open` answers once its page
loads, with the window's id and title, and `browser_navigate`,
`browser_snapshot` and the read after an act, in a `batch` too, wait for the
page. `close_window` and `domicile close-window` close browser windows,
`browser_type` fills date and time fields, and `browser_snapshot` reads on past
its 1,500-element cut with `from`, or one part with `ref`. The engine's
`devtools` adds `Domicile.loading` and `Domicile.close`.
