import "./globals.css";

import { fontVariables } from "@domicile-desktop/site-kit/fonts";
import type { ReactNode } from "react";

/** Every page: the site's fonts, in the theme `ThemeSwitch` sets. */
const RootLayout = ({ children }: { children: ReactNode }) => (
  <html className={fontVariables} lang="en">
    <body>{children}</body>
  </html>
);

export default RootLayout;
