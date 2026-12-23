// The work page is its own app (work/), served at work.domicile-desktop.com.
// Read by next.config.ts, so it imports nothing.

export const WORK_URL = "https://work.domicile-desktop.com/";

/** Old /work links go to the work site. */
export const workRedirects = () => [
  { destination: WORK_URL, permanent: true, source: "/work" },
];
