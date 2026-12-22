// /work is served from main at work.domicile-desktop.com, while the rest of
// the site stays on the release. Read by next.config.ts, so it imports nothing.

export const WORK_HOST = "work.domicile-desktop.com";
const SITE = "https://domicile-desktop.com";

/** Next's redirects that keep /work on its host and the rest off it. */
export const workRedirects = () => [
  // The released site sends /work to main's.
  {
    destination: `https://${WORK_HOST}/work`,
    has: [{ type: "host" as const, value: "(www\\.)?domicile-desktop\\.com" }],
    permanent: false,
    source: "/work",
  },
  // Main's site shows only /work: every other page goes to the released one.
  {
    destination: `${SITE}/:path*`,
    has: [{ type: "host" as const, value: WORK_HOST.replaceAll(".", "\\.") }],
    permanent: false,
    source: "/:path((?!work$|_next/|favicon|icon|apple-icon).*)",
  },
];
