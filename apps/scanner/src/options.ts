// Every setting of a scan as rows: the app's own, then the scanner's as its
// driver reports them. Only what the scanner can do is listed.

import {
  buttonsOf,
  detailsOf,
  hasDeep,
  nearestDetail,
  sourcesOf,
} from "./driver";
import { driverName } from "./driver-names";
import type { Film } from "./films";
import { filmSettings, NO_FILM } from "./films";
import type { Choice, OptionRow } from "./option-row";
import { Control, Section } from "./option-row";
import type { ScannerOption } from "./scanner-service";
import type { Value } from "./scanner-wire-types";
import type { ScanButton, Settings } from "./settings";
import { scanButtonSchema } from "./settings";

/** What the scanner's own button scans, whatever the preset. */
export type ScanButtonSetting = {
  on: ScanButton;
  onChange: (on: ScanButton) => void;
};

export type Context = {
  button: ScanButtonSetting;
  options: readonly ScannerOption[];
  settings: Settings;
  /** Changes some of the settings. */
  change: (settings: Partial<Settings>) => void;
  /** Sets one of the scanner's own options. */
  setDriver: (option: ScannerOption, value: Value) => void;
  setDriverAutomatic: (option: ScannerOption) => void;
  press: (option: ScannerOption) => void;
  /** Asks the user for a color profile and sets it. */
  chooseProfile: () => void;
  /** The paths of the profiles made from color cards. */
  profiles: readonly string[];
  /** Makes a profile from a color card. */
  matchCard: () => void;
  /** The film stocks the user saved. */
  films: readonly Film[];
  /** Saves the film in the scanner as a stock. */
  addFilm: () => void;
  removeFilm: (film: Film) => void;
};

/** All rows, in the order they show. */
export const optionRows = (context: Context): OptionRow[] => [
  ...scanRows(context),
  ...lookRows(context),
  ...advancedRows(context),
  ...namedDriverRows(context),
  ...context.options.map((option) => driverRow(option, context)),
];

const SIZE = "Size and pages";
const COLOR = "Levels and color";
const CLEAN = "Clean up";
const PREVIEW = "Preview";
const MATCHING = "Color matching";

const scanRows = (context: Context): OptionRow[] => {
  const { change, options, settings } = context;
  const set = setterFor(settings, change);
  const sources = sourcesOf(options);
  const kinds = [...new Set(sources.map(({ source }) => source))];
  const details = detailsOf(options);
  return [
    ...when(kinds.length > 1, {
      control: Control.Segments(
        set.choice(
          "source",
          SOURCES.filter(({ id }) => kinds.some((kind) => kind === id)),
        ),
      ),
      id: "source",
      section: Section.Scan,
      title: "Scan from",
      words: "source flatbed adf feeder film transparency",
    }),
    ...when(
      settings.source === "feeder" &&
        sources.some(
          ({ bothSides, source }) => source === "feeder" && !bothSides,
        ),
      {
        control: set.switch("bothSides"),
        hint: sources.some(({ bothSides }) => bothSides)
          ? undefined
          : "Turn the stack over when asked. Pages are put in order.",
        id: "both-sides",
        section: Section.Scan,
        title: "Both sides",
        words: "duplex two-sided",
      },
    ),
    ...when(settings.source === "film", {
      control: Control.Pick({
        ...set.choice("film", FILMS),
        onChange: (id) => {
          const film = FILMS.find((choice) => choice.id === id)?.id;
          if (film !== undefined) {
            change({ film, ...(settings.stock === undefined ? {} : NO_FILM) });
          }
        },
      }),
      id: "film",
      section: Section.Scan,
      title: "Film",
      words: "negative slide positive",
    }),
    ...(settings.source === "film" ? stockRows(context) : []),
    {
      control: Control.Segments(set.choice("colors", COLORS)),
      id: "colors",
      section: Section.Scan,
      title: "Color",
      words: "mode gray grayscale lineart binary",
    },
    {
      control:
        details.length === 0
          ? Control.Figure({
              max: 9600,
              min: 1,
              onChange: (dpi) => {
                change({ dpi });
              },
              unit: "dpi",
              value: settings.dpi,
            })
          : Control.Pick({
              choices: details.map(detail),
              onChange: (id) => {
                change({ dpi: Number(id) });
              },
              value: String(nearestDetail(options, settings.dpi)),
            }),
      id: "dpi",
      section: Section.Scan,
      title: "Detail",
      words: "resolution dpi",
    },
    {
      control: Control.Pick(set.choice("paper", PAPERS)),
      id: "paper",
      section: Section.Scan,
      title: "Area",
      words: "paper size crop edges geometry",
    },
    {
      control: Control.Area(),
      fold: SIZE,
      id: "area",
      section: Section.Scan,
      title: "Exact area",
      words: "position left top width height geometry tl-x tl-y br-x br-y",
    },
    {
      control: Control.Pick(set.choice("units", UNITS)),
      fold: SIZE,
      id: "units",
      section: Section.Scan,
      title: "Measure in",
      words: "units mm inches pixels",
    },
    ...when(hasDeep(options), {
      control: Control.Pick({
        choices: [
          { id: "8", label: "8 bits" },
          { id: "16", label: "16 bits" },
        ],
        onChange: (id) => {
          change({ deep: id === "16" });
        },
        value: settings.deep ? "16" : "8",
      }),
      fold: SIZE,
      hint: "16 bits keeps more to work with when editing.",
      id: "deep",
      section: Section.Scan,
      title: "Color depth",
      words: "bit depth 48-bit",
    }),
    {
      control: set.switch("straighten"),
      fold: SIZE,
      id: "straighten",
      section: Section.Scan,
      title: "Straighten",
      words: "deskew skew crooked",
    },
    {
      control: Control.Pick(set.choice("turns", TURNS)),
      fold: SIZE,
      id: "turns",
      section: Section.Scan,
      title: "Turn pages",
      words: "rotate rotation",
    },
    {
      control: set.switch("mirror"),
      fold: SIZE,
      id: "mirror",
      section: Section.Scan,
      title: "Mirror",
      words: "flip",
    },
    {
      control: set.switch("skipBlank"),
      fold: SIZE,
      id: "skip-blank",
      section: Section.Scan,
      title: "Skip blank pages",
      words: "empty swskip",
    },
    {
      control: set.switch("facing"),
      fold: SIZE,
      hint: "For an open book.",
      id: "facing",
      section: Section.Scan,
      title: "Split facing pages",
      words: "book two-page",
    },
    ...when(settings.source !== "feeder", {
      control: Control.Pick({
        choices: NEXT,
        onChange: (id) => {
          change({ nextAfter: id === "never" ? undefined : Number(id) });
        },
        value:
          settings.nextAfter === undefined
            ? "never"
            : String(settings.nextAfter),
      }),
      fold: SIZE,
      id: "next",
      section: Section.Scan,
      title: "Scan the next page",
      words: "batch interval delay timer multipage",
    }),
  ];
};

const lookRows = ({ change, settings }: Context): OptionRow[] => {
  const set = setterFor(settings, change);
  const colored = settings.colors === "color";
  const twoTone = settings.colors === "black_and_white";
  return [
    {
      control: set.switch("fix"),
      hint:
        settings.subject === "paper"
          ? "Evens out faded color and gray paper."
          : "Evens out faded color.",
      id: "fix",
      section: Section.Look,
      title: "Fix automatically",
      words: "auto levels enhance white balance",
    },
    ...when(twoTone, {
      control: set.slide("blackBelow", 0, 100, "%"),
      id: "black-below",
      section: Section.Look,
      title: "Black starts at",
      words: "threshold lineart cutoff",
    }),
    {
      control: set.slide("brightness", -100, 100),
      id: "brightness",
      section: Section.Look,
      title: "Brightness",
    },
    {
      control: set.slide("contrast", -100, 100),
      id: "contrast",
      section: Section.Look,
      title: "Contrast",
    },
    {
      control: Control.Levels(),
      fold: COLOR,
      id: "levels",
      section: Section.Look,
      title: "Levels",
      words:
        "gamma histogram shadow highlight black white point midtones red green blue curve",
    },
    ...when(colored, {
      control: set.slide("saturation", -100, 100),
      fold: COLOR,
      id: "saturation",
      section: Section.Look,
      title: "Saturation",
    }),
    ...when(colored, {
      control: set.slide("hue", -180, 180, "°"),
      fold: COLOR,
      id: "hue",
      section: Section.Look,
      title: "Hue",
    }),
    {
      control: set.switch("invert"),
      fold: COLOR,
      id: "invert",
      section: Section.Look,
      title: "Invert colors",
      words: "negative",
    },
    ...when(twoTone, {
      control: Control.Pick({
        choices: [
          { id: "solid", label: "Solid" },
          { id: "dots", label: "Dots" },
        ],
        onChange: (id) => {
          change({ dither: id === "dots" });
        },
        value: settings.dither ? "dots" : "solid",
      }),
      fold: COLOR,
      id: "dither",
      section: Section.Look,
      title: "Grays become",
      words: "halftone dither diffusion pattern",
    }),
    ...when(!colored, {
      control: Control.Pick(set.choice("leaveOut", DROPOUTS)),
      fold: COLOR,
      hint: "Drops colored form lines.",
      id: "leave-out",
      section: Section.Look,
      title: "Leave out a color",
      words: "dropout red green blue",
    }),
    {
      control: set.slide("sharpen", 0, 100),
      fold: CLEAN,
      id: "sharpen",
      section: Section.Look,
      title: "Sharpen",
      words: "unsharp",
    },
    {
      control: Control.Pick(set.choice("dots", DOTS)),
      fold: CLEAN,
      id: "dots",
      section: Section.Look,
      title: "Remove print dots",
      words: "descreen moire halftone magazine newspaper",
    },
    {
      control: set.slide("specks", 0, 100),
      fold: CLEAN,
      id: "specks",
      section: Section.Look,
      title: "Remove specks",
      words: "despeckle dust noise",
    },
    {
      control: set.slide("soften", 0, 100),
      fold: CLEAN,
      id: "soften",
      section: Section.Look,
      title: "Soften",
      words: "blur",
    },
    ...when(settings.source === "film", {
      control: set.slide("grain", 0, 100),
      fold: CLEAN,
      id: "grain",
      section: Section.Look,
      title: "Reduce film grain",
    }),
    {
      control: set.switch("evenFold"),
      fold: CLEAN,
      id: "even-fold",
      section: Section.Look,
      title: "Lighten a book's fold",
      words: "shadow gutter spine",
    },
    {
      control: set.switch("whitenEdges"),
      fold: CLEAN,
      id: "whiten-edges",
      section: Section.Look,
      title: "Whiten dark edges",
      words: "border hole punch fill",
    },
  ];
};

const advancedRows = (context: Context): OptionRow[] => {
  const { button, change, options, settings } = context;
  return [
    ...profileRows(context),
    {
      control: Control.Pick({
        choices: [50, 75, 150, 300].map(detail),
        onChange: (id) => {
          change({ previewDpi: Number(id) });
        },
        value: String(settings.previewDpi),
      }),
      fold: PREVIEW,
      id: "preview-dpi",
      section: Section.Advanced,
      title: "Preview detail",
      words: "preview resolution",
    },
    {
      control: setterFor(settings, change).switch("previewInGray"),
      fold: PREVIEW,
      hint: "Faster on old scanners.",
      id: "preview-in-gray",
      section: Section.Advanced,
      title: "Preview in gray",
      words: "preview-in-gray monochrome",
    },
    ...when(buttonsOf(options).length > 0, {
      control: Control.Pick({
        choices: BUTTON,
        onChange: (id) => {
          button.onChange(scanButtonSchema.parse(id));
        },
        value: button.on,
      }),
      fold: "Scanner",
      id: "button",
      section: Section.Advanced,
      title: "Scan button on the scanner",
      words: "hardware button scanbd",
    }),
  ];
};

/** The stocks saved for the kind of film chosen. */
const stockRows = ({
  addFilm,
  change,
  films,
  removeFilm,
  settings,
}: Context): OptionRow[] => {
  const stocks = films.filter(({ kind }) => kind === settings.film);
  const chosen = stocks.find(({ id }) => id === settings.stock);
  return [
    {
      control: Control.Pick({
        choices: [
          { id: ANY_FILM, label: "Any film" },
          ...stocks.map(({ id, name }) => ({ id, label: name })),
          { id: ADD_FILM, label: "Add a film…" },
        ],
        onChange: (id) => {
          const stock = stocks.find((film) => film.id === id);
          if (id === ADD_FILM) {
            addFilm();
          } else {
            change(stock === undefined ? NO_FILM : filmSettings(stock));
          }
        },
        value: chosen?.id ?? ANY_FILM,
      }),
      id: "stock",
      section: Section.Scan,
      title: "Film stock",
      words: "medium kodak fuji agfa ilford",
    },
    ...(chosen === undefined
      ? []
      : [
          {
            control: Control.Press(() => {
              removeFilm(chosen);
              change(NO_FILM);
            }, "Remove"),
            fold: SIZE,
            id: "remove-stock",
            section: Section.Scan,
            title: `Remove ${chosen.name}`,
            words: "film stock delete",
          },
        ]),
  ];
};

/** Not ids of films, which are random. */
const ANY_FILM = "any";
const ADD_FILM = "add";

const profileRows = ({
  change,
  chooseProfile,
  matchCard,
  profiles,
  settings,
}: Context): OptionRow[] => {
  const set = setterFor(settings, change);
  const { profile } = settings;
  return [
    {
      control: Control.Pick({
        choices: [
          { id: BUILT_IN, label: "Built in" },
          ...[
            ...new Set([
              ...profiles,
              ...(profile === undefined ? [] : [profile]),
            ]),
          ].map((path) => ({ id: path, label: profileName(path) })),
          { id: OTHER_PROFILE, label: "Choose a file…" },
        ],
        onChange: (id) => {
          if (id === OTHER_PROFILE) {
            chooseProfile();
          } else {
            change({ profile: id === BUILT_IN ? undefined : id });
          }
        },
        value: profile ?? BUILT_IN,
      }),
      fold: MATCHING,
      hint: "The ICC file made for your scanner, for exact colors.",
      id: "profile",
      section: Section.Advanced,
      title: "Scanner profile",
      words: "icc icm color management",
    },
    {
      control: Control.Press(matchCard, "Start"),
      fold: MATCHING,
      hint: "Scan an IT8 card to make a profile.",
      id: "match-card",
      section: Section.Advanced,
      title: "Match with a color card",
      words: "calibrate it8 target",
    },
    ...when(profile !== undefined, {
      control: Control.Pick(set.choice("intent", INTENTS)),
      fold: MATCHING,
      id: "intent",
      section: Section.Advanced,
      title: "Out-of-range colors",
      words: "rendering intent perceptual colorimetric",
    }),
    ...when(profile !== undefined, {
      control: set.switch("matchBlack"),
      fold: MATCHING,
      hint: "Turns the darkest your scanner sees black.",
      id: "match-black",
      section: Section.Advanced,
      title: "Match black points",
      words: "black point compensation",
    }),
  ];
};

/** A profile's file name, without its ending. */
const profileName = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1).replace(/\.ic[cm]$/iu, "");

/** Not paths, which are what the other choices are. */
const BUILT_IN = "built-in";
const OTHER_PROFILE = "choose";

/** The scanner's options that have a plain name, and can be set now. */
const namedDriverRows = (context: Context): OptionRow[] =>
  context.options.flatMap((option) => {
    const named = driverName(option.name);
    return named === undefined || !option.active || !option.settable
      ? []
      : [
          {
            ...driverRow(option, context),
            fold: named.fold,
            hint: named.hint,
            id: `named-${option.name}`,
            section: named.section,
            title: named.title,
            words: `${option.name} ${option.title} ${named.words ?? ""}`,
          },
        ];
  });

const driverRow = (option: ScannerOption, context: Context): OptionRow => ({
  control: driverControl(option, context),
  disabled: !option.active || !option.settable,
  fold: option.group,
  hint: option.title,
  id: `driver-${String(option.option)}`,
  onAutomatic:
    option.automatic && option.active && option.settable
      ? () => {
          context.setDriverAutomatic(option);
        }
      : undefined,
  section: Section.Driver,
  title: option.name,
  words: option.description,
});

const driverControl = (
  option: ScannerOption,
  { press, setDriver }: Context,
): Control => {
  const { limits, value } = option;
  const numbers = value?.type === "numbers" ? value.values : [];
  const setNumbers = (values: number[]) => {
    setDriver(option, { type: "numbers", values });
  };
  switch (option.kind) {
    case "button": {
      return Control.Press(() => {
        press(option);
      });
    }
    case "switch": {
      return Control.Switch(value?.type === "switch" && value.on, (on) => {
        setDriver(option, { on, type: "switch" });
      });
    }
    case "text": {
      const text = value?.type === "text" ? value.text : "";
      const set = (next: string) => {
        setDriver(option, { text: next, type: "text" });
      };
      return limits.type === "texts"
        ? Control.Pick({
            choices: limits.values.map((id) => ({ id, label: id })),
            onChange: set,
            value: text,
          })
        : Control.Text(text, set);
    }
    case "whole":
    case "decimal": {
      const unit = UNIT_NAMES[option.unit];
      const [first = 0] = numbers;
      if (option.length > 1) {
        return Control.Text(numbers.join(" "), (text) => {
          const values = text
            .split(/[\s,]+/u)
            .filter(Boolean)
            .map(Number);
          // A list of the wrong length or with a typo is left for the user to
          // fix; the driver would take neither.
          if (
            values.length === option.length &&
            values.every(Number.isFinite)
          ) {
            setNumbers(values);
          }
        });
      } else if (limits.type === "numbers") {
        return Control.Pick({
          choices: limits.values.map((number) => ({
            id: String(number),
            label:
              unit === undefined ? String(number) : `${String(number)} ${unit}`,
          })),
          onChange: (id) => {
            setNumbers([Number(id)]);
          },
          value: String(first),
        });
      } else {
        return Control.Figure({
          max: limits.type === "range" ? limits.max : MOST,
          min: limits.type === "range" ? limits.min : -MOST,
          onChange: (number) => {
            setNumbers([number]);
          },
          unit,
          value: Math.round(first * 1000) / 1000,
        });
      }
    }
  }
};

/** The largest number SANE holds. */
const MOST = 2_147_483_647;

const UNIT_NAMES: Record<ScannerOption["unit"], string | undefined> = {
  bits: "bits",
  dpi: "dpi",
  microseconds: "µs",
  millimeters: "mm",
  none: undefined,
  percent: "%",
  pixels: "px",
};

const detail = (dpi: number): Choice => ({
  id: String(dpi),
  label: `${String(dpi)} dpi`,
});

type Keyed<T> = {
  [Key in keyof Settings]-?: Settings[Key] extends T ? Key : never;
}[keyof Settings];

const setterFor = (
  settings: Settings,
  change: (settings: Partial<Settings>) => void,
) => ({
  choice: <Id extends string>(
    key: Keyed<Id>,
    choices: readonly { id: Id; label: string }[],
  ) => ({
    choices,
    onChange: (id: string) => {
      change({ [key]: id });
    },
    value: settings[key] as string,
  }),
  slide: (key: Keyed<number>, min: number, max: number, unit?: string) =>
    Control.Slide({
      max,
      min,
      onChange: (value) => {
        change({ [key]: value });
      },
      unit,
      value: settings[key] as number,
    }),
  switch: (key: Keyed<boolean>) =>
    Control.Switch(settings[key] as boolean, (on) => {
      change({ [key]: on });
    }),
});

const when = (shown: boolean, row: OptionRow): OptionRow[] =>
  shown ? [row] : [];

type Choices<Key extends keyof Settings> = readonly {
  id: Extract<Settings[Key], string>;
  label: string;
}[];

const SOURCES: Choices<"source"> = [
  { id: "glass", label: "Glass" },
  { id: "feeder", label: "Feeder" },
  { id: "film", label: "Film" },
];

const FILMS: Choices<"film"> = [
  { id: "negative", label: "Color negative" },
  { id: "gray_negative", label: "Black & white negative" },
  { id: "slide", label: "Slide" },
];

const COLORS: Choices<"colors"> = [
  { id: "color", label: "Color" },
  { id: "gray", label: "Gray" },
  { id: "black_and_white", label: "Black & white" },
];

const PAPERS: Choices<"paper"> = [
  { id: "find", label: "Find edges" },
  { id: "letter", label: "Letter" },
  { id: "legal", label: "Legal" },
  { id: "a4", label: "A4" },
  { id: "a5", label: "A5" },
  { id: "photo_4x6", label: "4 × 6 in" },
  { id: "photo_5x7", label: "5 × 7 in" },
  { id: "card", label: "Business card" },
  { id: "whole", label: "Whole glass" },
  { id: "custom", label: "Custom" },
];

const UNITS: Choices<"units"> = [
  { id: "inches", label: "Inches" },
  { id: "millimeters", label: "Millimeters" },
  { id: "pixels", label: "Pixels" },
];

const TURNS: Choices<"turns"> = [
  { id: "none", label: "Don't rotate" },
  { id: "text", label: "By their text" },
  { id: "left", label: "90° left" },
  { id: "right", label: "90° right" },
  { id: "half", label: "180°" },
];

const NEXT: readonly Choice[] = [
  { id: "never", label: "When I press Scan" },
  { id: "5", label: "After 5 seconds" },
  { id: "10", label: "After 10 seconds" },
  { id: "20", label: "After 20 seconds" },
];

const BUTTON: readonly { id: ScanButton; label: string }[] = [
  { id: "chosen", label: "Use the chosen preset" },
  { id: "document", label: "Always Document" },
  { id: "photos", label: "Always Photos" },
  { id: "nothing", label: "Do nothing" },
];

const INTENTS: Choices<"intent"> = [
  { id: "relative", label: "Cut off" },
  { id: "perceptual", label: "Shift all" },
  { id: "absolute", label: "Keep tint" },
  { id: "saturation", label: "Keep vivid" },
];

const DROPOUTS: Choices<"leaveOut"> = [
  { id: "none", label: "None" },
  { id: "red", label: "Red" },
  { id: "green", label: "Green" },
  { id: "blue", label: "Blue" },
];

const DOTS: Choices<"dots"> = [
  { id: "off", label: "Off" },
  { id: "newspaper", label: "Newspaper" },
  { id: "magazine", label: "Magazine" },
  { id: "art", label: "Art print" },
];
