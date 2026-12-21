import type { ReactNode } from "react";

import { DomicileMark } from "../domicile/DomicileMark";
import { Accent } from "./Accent";
import { repoFile } from "./repo";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** A page under the Domicile header and footer, such as a policy. */
export const DomicilePage = ({ children }: { children: ReactNode }) => (
  <Accent product="domicile">
    <SiteHeader
      action={{ href: "/docs/shells/quickstart", label: "Quickstart" }}
      brand={<DomicileMark />}
      links={[
        { href: "/", label: "Domicile" },
        { href: "/manganese", label: "Manganese" },
      ]}
    />
    {children}
    <SiteFooter links={[{ href: repoFile("LICENSE"), label: "MIT license" }]}>
      <span>
        Domicile runs <a href="/manganese">manganese</a>, its reference shell.
      </span>
    </SiteFooter>
  </Accent>
);
