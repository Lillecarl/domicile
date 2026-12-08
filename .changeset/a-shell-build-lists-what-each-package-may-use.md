---
"@domicile-desktop/builder": patch
"@domicile-desktop/sdk": minor
"@domicile-desktop/sdk-vite": minor
"@domicile-desktop/test-security": patch
---

`shellBuild` writes `policies.json` beside the module: each bundled module's
package and what that package may use. A module no package owns fails the
build. `@domicile-desktop/sdk/policy-schema` builds the schema of a package's `policy` from the caller's zod.
