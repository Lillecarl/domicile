---
"@domicile-desktop/sdk-react": minor
"@domicile-desktop/manganese": patch
"@domicile-desktop/manganese-bar": patch
"@domicile-desktop/manganese-browser": patch
"@domicile-desktop/manganese-bar-module-battery": patch
"@domicile-desktop/manganese-bar-module-bluetooth": patch
"@domicile-desktop/manganese-bar-module-brightness": patch
"@domicile-desktop/manganese-bar-module-cast": patch
"@domicile-desktop/manganese-bar-module-gmail": patch
"@domicile-desktop/manganese-bar-module-google-messages": patch
"@domicile-desktop/manganese-bar-module-idle-inhibitor": patch
"@domicile-desktop/manganese-bar-module-keymap": patch
"@domicile-desktop/manganese-bar-module-network": patch
"@domicile-desktop/manganese-bar-module-sharing": patch
"@domicile-desktop/manganese-bar-module-tray": patch
"@domicile-desktop/manganese-bar-module-volume": patch
"@domicile-desktop/manganese-clipboard": patch
"@domicile-desktop/manganese-launcher": patch
"@domicile-desktop/manganese-lock": patch
"@domicile-desktop/manganese-notifications": patch
"@domicile-desktop/manganese-window-management": patch
"@domicile-desktop/test-ci-workflows": patch
---

`@domicile-desktop/sdk-react` has the helpers that were in `@domicile-desktop/manganese-host`, which is gone: `use-shell-options`, `use-requests`, `use-named-icons`, `followed-icon-theme`, `watch-host`, `use-provided` and `superseded`. JSX types for `<app>` and `<webview>` are `@domicile-desktop/sdk-react/elements`. `useProvided` throws `<what> was not provided`, and `useDomicile` and `useAppDomicile` use it.
