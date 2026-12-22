import {
  fakeDesktop,
  installedApp,
} from "@domicile-desktop/system-apps/fake-desktop";
import type { Meta, StoryObj } from "@storybook/react-vite";

import { AppChooser as AppChooserComponent } from "./AppChooser";

/** An orange circle, as an application's icon. */
const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#d97757"/></svg>';

/**
 * Two installed applications, the browser with an icon; the browser is the
 * default for PDFs.
 */
const installed = fakeDesktop({}, undefined, undefined, {
  defaults: { "application/pdf": ["firefox.desktop"] },
  icons: { firefox: `data:image/svg+xml;base64,${btoa(ICON)}` },
  installed: [
    installedApp("firefox.desktop", "Firefox", { icon: "firefox" }),
    installedApp("org.gnome.Evince.desktop", "Document Viewer"),
  ],
});

const meta = {
  args: {
    onCancel: () => {
      /* no-op */
    },
    onChoose: () => {
      /* no-op */
    },
  },
  argTypes: {
    address: { control: "text", table: { category: "Contents" } },
    asker: { control: "text", table: { category: "Contents" } },
    choices: { control: "object", table: { category: "Contents" } },
    contentType: { control: "text", table: { category: "Contents" } },
    domicile: { control: false, table: { category: "Behavior" } },
    filterable: { control: "boolean", table: { category: "Behavior" } },
    lastChoice: { control: "text", table: { category: "Behavior" } },
    note: { control: "text", table: { category: "Contents" } },
    onCancel: { control: false, table: { category: "Events" } },
    onChoose: { control: false, table: { category: "Events" } },
    opened: { control: "text", table: { category: "Contents" } },
    screen: { control: "text", table: { category: "Behavior" } },
  },
  component: AppChooserComponent,
  parameters: {
    docs: {
      description: {
        component:
          "A dialog that picks an application to open a file or URI with, read from the applications installed on the desk `domicile` reaches. With one application and an asker, it asks whether to open that one.",
      },
    },
  },
  tags: ["autodocs"],
  title: "Overlays/AppChooser",
} satisfies Meta<typeof AppChooserComponent>;
export default meta;

type Story = StoryObj<typeof AppChooserComponent>;

/** The user asked to choose: every application is listed. */
export const Default: Story = {
  args: {
    address: undefined,
    asker: undefined,
    choices: ["org.gnome.Evince", "firefox", "org.example.Unknown"],
    contentType: "application/pdf",
    domicile: installed,
    filterable: false,
    lastChoice: undefined,
    note: undefined,
    opened: "invoice.pdf",
    screen: undefined,
  },
};

/** An application asks, with several to choose from. */
export const Asked: Story = {
  args: {
    ...Default.args,
    asker: "Mail",
    lastChoice: "org.gnome.Evince",
  },
};

/** More applications than the list shows at once. */
const APPS = [
  "Archive Manager",
  "Calculator",
  "Document Viewer",
  "Files",
  "Firefox",
  "Image Viewer",
  "Music",
  "Text Editor",
  "Videos",
];

/** A file no application is set up for: every application, with a filter. */
export const EveryApplication: Story = {
  args: {
    ...Default.args,
    choices: APPS,
    contentType: "application/x-krita",
    domicile: fakeDesktop({}, undefined, undefined, {
      icons: { firefox: `data:image/svg+xml;base64,${btoa(ICON)}` },
      installed: APPS.map((name) =>
        installedApp(`${name}.desktop`, name, { icon: name.toLowerCase() }),
      ),
    }),
    filterable: true,
    note: "No app is set up for .kra files. Pick any app to try.",
    opened: "drawing.kra",
  },
};

const signInLink = `claude://claude.ai/magic-link?anon_id=${"0123456789abcdef".repeat(4)}`;

/** An application asks to open a link only one application opens. */
export const OneApplication: Story = {
  args: {
    ...Default.args,
    address: signInLink,
    asker: "Chromium",
    choices: ["firefox"],
    contentType: "x-scheme-handler/claude",
    opened: "this link",
  },
};

/** A link no installed application opens. */
export const NoApplication: Story = {
  args: {
    ...OneApplication.args,
    choices: [],
  },
};
