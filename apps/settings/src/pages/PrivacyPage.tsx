import { RowGroup } from "@domicile-desktop/sdk-component-library/RowGroup";
import { Select } from "@domicile-desktop/sdk-component-library/Select";
import { useState } from "react";

import type { AdBlocking } from "../browser-profiles";
import {
  adBlockingOf,
  asWritten,
  PROTECTIONS_ON,
  profileOrder,
  withProfileChanged,
} from "../browser-profiles";
import { valueAt } from "../config-document";
import type { ConfigPageProps, Report } from "../config-editor";
import type { SettingsHost } from "../host";
import { OpenRow } from "../OpenRow";
import { Page } from "../Page";
import { PAGES, PageId } from "../pages";
import { SettingRow } from "../SettingRow";
import { SitesChangedCard } from "../SitesChangedCard";
import { SwitchRow } from "../SwitchRow";
import { useSitePrivacy } from "../useSitePrivacy";

/** Each of a browser profile's `protections`, as a person reads it. */
const PROTECTIONS = [
  {
    hint: "Stops windows a site opens without a click, and the ad windows and redirects your ad block lists name. The address bar lists each one, to open after all.",
    key: "block_popups",
    label: "Block popups",
  },
  {
    hint: "Sites see slightly different graphics, audio and processor details on each start, so they can't recognize you by them.",
    key: "hide_device_details",
    label: "Hide your device's details",
  },
  {
    hint: "Hides the pop-ups that ask you to accept cookies, without accepting them.",
    key: "hide_cookie_banners",
    label: "Hide cookie banners",
  },
  {
    hint: "Stops the sites a page embeds from following you from site to site.",
    key: "block_third_party_cookies",
    label: "Block cookies from other sites",
  },
  {
    hint: "Takes out what tells the next site which link you clicked to get there.",
    key: "remove_tracking_from_links",
    label: "Remove tracking from links",
  },
  {
    hint: "Tells every site you visit. In some places, sites must honor it by law.",
    key: "global_privacy_control",
    label: "Ask sites not to sell or share your data",
  },
  {
    hint: "Keeps video calls and other sites from learning your address on your home or office network.",
    key: "hide_local_ip_address",
    label: "Hide your local network address",
  },
] as const;

/** Each way a profile can block ads and trackers, as a person reads it. */
const AD_BLOCKING: { label: string; value: AdBlocking }[] = [
  { label: "Standard", value: "standard" },
  { label: "Strict", value: "strict" },
  { label: "Off", value: "off" },
];

type Props = ConfigPageProps & {
  host: SettingsHost;
  report: Report;
  /** Opens another page. */
  onPage: (page: PageId) => void;
};

/**
 * Each browser profile's `protections`, what its pages keep from sites, with
 * the sites whose protections the shield in a browser window changed.
 */
export const PrivacyPage = ({ editor, host, onPage, report, title }: Props) => {
  const { document, readOnly, set, settings } = editor;
  const sites = useSitePrivacy(host, report);
  const { browser } = settings;
  const [chosen, setChosen] = useState(browser.default_profile);
  // A profile removed elsewhere falls back to the default.
  const id = chosen in browser.profiles ? chosen : browser.default_profile;
  const profile = browser.profiles[id];
  if (profile === undefined) {
    throw new Error(`The config has no browser profile ${id}`);
  }
  return (
    <Page
      end={
        <Select
          aria-label="Profile"
          onValueChange={(each) => {
            if (each !== null) {
              setChosen(each);
            }
          }}
          options={profileOrder(browser).map((each) => ({
            label: browser.profiles[each]?.name ?? each,
            value: each,
          }))}
          size="sm"
          value={id}
          width={36}
        />
      }
      readOnly={readOnly}
      title={title}
    >
      <RowGroup title="Website protections">
        <SettingRow
          hint="Standard blocks ads and trackers that other sites put on a page. Strict also blocks the site's own, which can break some sites."
          title="Block ads and trackers"
        >
          <Select
            aria-label="Block ads and trackers"
            disabled={readOnly !== undefined}
            onValueChange={(ads) => {
              if (ads === null) {
                return;
              }
              if (
                valueAt(document, ["browser", "profiles", id]) === undefined
              ) {
                // As a switch's change does, below.
                set(
                  ["browser"],
                  asWritten(
                    withProfileChanged(browser, id, {
                      protections: {
                        ...profile.protections,
                        block_ads_and_trackers: ads,
                      },
                    }),
                  ),
                );
              } else {
                const fallback = adBlockingOf({
                  ...profile,
                  protections: PROTECTIONS_ON,
                });
                set(
                  [
                    "browser",
                    "profiles",
                    id,
                    "protections",
                    "block_ads_and_trackers",
                  ],
                  ads === fallback ? undefined : ads,
                );
              }
            }}
            options={AD_BLOCKING}
            size="sm"
            value={adBlockingOf(profile)}
            width={36}
          />
        </SettingRow>
        {PROTECTIONS.map(({ hint, key, label }) => (
          <SwitchRow
            checked={profile.protections[key]}
            disabled={readOnly !== undefined}
            hint={hint}
            key={key}
            label={label}
            onChange={(on) => {
              if (
                valueAt(document, ["browser", "profiles", id]) === undefined
              ) {
                // The file has no such profile, only the default ones: it
                // gets them all, as it would on the Profiles page.
                set(
                  ["browser"],
                  asWritten(
                    withProfileChanged(browser, id, {
                      protections: { ...profile.protections, [key]: on },
                    }),
                  ),
                );
              } else {
                set(
                  ["browser", "profiles", id, "protections", key],
                  on ? undefined : false,
                );
              }
            }}
            path={["browser", "profiles", id, "protections", key]}
          />
        ))}
      </RowGroup>
      <SitesChangedCard
        failure={sites.failure}
        onSet={sites.set}
        profile={id}
        sites={sites.sites}
      />
      <RowGroup title="What sites have">
        <OpenRow
          hint="What each site may use, such as the camera or your location."
          onOpen={onPage}
          page={PageId.Permissions}
          title={PAGES[PageId.Permissions].title}
        />
        <OpenRow
          hint="What each site stores on this computer, such as cookies."
          onOpen={onPage}
          page={PageId.SiteData}
          title={PAGES[PageId.SiteData].title}
        />
      </RowGroup>
    </Page>
  );
};
