import "./globals.css";

import { fontVariables } from "@domicile-desktop/site-kit/fonts";
import { Analytics } from "@vercel/analytics/next";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  description: "You're already running two compositors. Why not make it one?",
  metadataBase: new URL("https://domicile-desktop.com"),
  title: { default: "Domicile", template: "%s · Domicile" },
};

/** Every page: the fonts, on the preset's dark theme, with Vercel Web Analytics. */
const RootLayout = ({ children }: { children: ReactNode }) => (
  <html
    className={fontVariables}
    // Tells Next to jump on a route change rather than glide.
    data-scroll-behavior="smooth"
    lang="en"
  >
    <body>
      {children}
      <Analytics />
    </body>
  </html>
);

export default RootLayout;
