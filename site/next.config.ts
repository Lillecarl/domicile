import type { NextConfig } from "next";

import { movedRedirects } from "./src/docs/moved";
import { workRedirects } from "./src/work/hosts";

const config: NextConfig = {
  // Old docs routes go to where their pages moved; /work lives on its own host.
  redirects: async () => [...movedRedirects(), ...workRedirects()],
  // The component library ships TypeScript source, not a build.
  transpilePackages: ["@domicile-desktop/sdk-component-library"],
};

export default config;
