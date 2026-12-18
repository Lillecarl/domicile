---
"domicile": minor
"@domicile-desktop/engine": minor
"@domicile-desktop/sdk": minor
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-notifications": major
"@domicile-desktop/manganese-bar-module-google-messages": minor
---

A `<webview>`'s `nextMatchCount(selector, count)` and
`browser.nextMatchCount(id, selector, count)` answer how many elements match
once that is no longer `count`, heard by a MutationObserver in the page rather
than read on a timer.
The Google Messages item and inbox follow their unread count with it instead
of reading it every 5 seconds, and `Inbox.Window`'s `countUnread` gets
`nextMatchCount`.
