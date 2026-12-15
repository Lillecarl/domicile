---
"@domicile-desktop/test-security": patch
---

The security gate refuses an engine patch that adds hidden text in an encoded body (quoted-printable, base64), and counts every character Unicode lets a renderer show as nothing (Default_Ignorable_Code_Point) as hidden text.
