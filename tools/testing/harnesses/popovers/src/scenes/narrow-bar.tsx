// The address bar of a browser window `width` pixels wide, with every control
// a page on an ordinary site has. The page asks for the camera if `asking`.

import { ConnectionSafety } from "@domicile-desktop/manganese-address/connection-safety";
import { AddressBar } from "@domicile-desktop/manganese-browser/AddressBar";

type Props = { asking: boolean; width: number };

export const NarrowBarScene = ({ asking, width }: Props) => (
  // Inline because the width is the story's.
  <div style={{ inlineSize: width }}>
    <AddressBar
      address="https://nix.dev/"
      canGoBack={false}
      canGoForward={false}
      copiedText={nothing}
      downloadsBlocked={false}
      history={undefined}
      holdZoom={false}
      isPrivate={false}
      loading={false}
      loadProgress={0}
      onBack={nothing}
      onBackInNewWindow={nothing}
      onForward={nothing}
      onForwardInNewWindow={nothing}
      onLeave={nothing}
      onNavigate={nothing}
      onNavigateInNewWindow={nothing}
      onOpenBlockedPopup={nothing}
      onOpenPrivacySettings={nothing}
      onReload={nothing}
      onSetAdBlocking={nothing}
      onSetPrivacyProtection={nothing}
      onSetSitePermission={nothing}
      onShowAllHistory={nothing}
      onShowHidden={nothing}
      onStop={nothing}
      onZoomIn={nothing}
      onZoomOut={nothing}
      onZoomReset={nothing}
      permissionRequest={asking ? CAMERA_REQUEST : undefined}
      privacy={{
        blocked: 12,
        blockedPopups: [],
        hidden: [],
        mode: "standard",
        protections: {},
        setFor: "profile",
        site: "nix.dev",
      }}
      profile={{
        onMove: nothing,
        onOpenInNew: nothing,
        onPin: nothing,
        onSwitchExtension: nothing,
        profile: WORK,
        profiles: [WORK],
      }}
      security={ConnectionSafety.Secure}
      sitePermissions={[]}
      visited={[]}
      zoom={1}
    />
  </div>
);

const WORK = {
  color: "#0d9488",
  configSites: [],
  enabledExtensions: [],
  extensions: [],
  id: "work",
  isDefault: true,
  isDefaultPrivate: false,
  isPrivate: false,
  lockedExtensions: [],
  name: "Work",
  pinnedSites: [],
};

const CAMERA_REQUEST = {
  allow: () => undefined,
  deny: () => undefined,
  dismiss: () => undefined,
  origin: "https://nix.dev",
  permissions: ["camera"],
} as const;

const nothing = () => undefined;
