import { CheckboxGroup } from "@base-ui/react/checkbox-group";
import type { PortalDialogProps } from "@domicile-desktop/manganese-portal-dialog/portal-dialog-props";
import type { Presence } from "@domicile-desktop/manganese-portal-dialog/presence";
import { WindowIcon } from "@domicile-desktop/manganese-portal-dialog/WindowIcon";
import type {
  AgentBody,
  AgentWindow,
  PortalAnswer,
  PortalKind,
} from "@domicile-desktop/sdk/portal";
import { PortalAnswer as Answer } from "@domicile-desktop/sdk/portal";
import { Button } from "@domicile-desktop/sdk-component-library/Button";
import {
  CheckboxRow,
  ChoiceList,
  RadioRow,
} from "@domicile-desktop/sdk-component-library/ChoiceRow";
import { EmptyState } from "@domicile-desktop/sdk-component-library/EmptyState";
import { ModalDialog } from "@domicile-desktop/sdk-component-library/ModalDialog";
import { Switch } from "@domicile-desktop/sdk-component-library/Switch";
import type { App } from "@domicile-desktop/sdk-component-library/useAppNames";
import { AppWindowIcon } from "@phosphor-icons/react/dist/ssr/AppWindow";
import { GlobeIcon } from "@phosphor-icons/react/dist/ssr/Globe";
import { MonitorIcon } from "@phosphor-icons/react/dist/ssr/Monitor";
import { WarningIcon } from "@phosphor-icons/react/dist/ssr/Warning";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { css } from "../styled-system/css";
import { flex } from "../styled-system/patterns";

/** {@link AgentDialog}, drawn for a {@link PortalKind.Agent} request. */
export const AgentPortalDialog = ({
  answer,
  apps,
  presence,
  request,
  screen,
}: PortalDialogProps<PortalKind.Agent>) => (
  <AgentDialog
    answer={answer}
    apps={apps}
    body={request.body}
    presence={presence}
    screen={screen}
  />
);

type Props = {
  answer: (answer: PortalAnswer) => void;
  apps: (appId: string) => App;
  body: AgentBody;
  /** Whether it is up; see {@link Presence}. */
  presence: Presence;
  screen: string | undefined;
};

/** What the user lets the agent reach. */
type Reach = "desk" | "windows";

/**
 * Whether an agent, such as Claude Code, may see and use the desk: full
 * control, which warns what that hands over, or only the windows the user
 * checks, which none are at first. Allow stays off until one is. With full
 * control, Remember lets it in without asking next time. Dismissing it
 * denies.
 *
 * Asked to change what an agent reaches, it starts from what it reaches
 * now, and dismissing it keeps that.
 */
export const AgentDialog = ({
  answer,
  apps,
  body,
  presence,
  screen,
}: Props) => {
  const changing = body.current !== undefined;
  const [reach, setReach] = useState<Reach>(
    body.current?.kind === "windows" ? "windows" : "desk",
  );
  const [checked, setChecked] = useState<readonly string[]>(() =>
    body.current?.kind === "windows"
      ? body.current.windows.map((window) => window.id)
      : [],
  );
  const [remember, setRemember] = useState(body.remembered);
  const warning = useId();
  const picked = body.windows.filter((window) => checked.includes(window.id));
  return (
    <ModalDialog
      closeButton={false}
      footer={
        <>
          <Button
            onClick={() => {
              answer(Answer.Canceled());
            }}
            variant="outline"
          >
            Cancel
          </Button>
          <Button
            disabled={reach === "windows" && picked.length === 0}
            onClick={() => {
              answer(
                reach === "desk"
                  ? Answer.Agent({ kind: "desk" }, remember)
                  : Answer.Agent({ kind: "windows", windows: picked }),
              );
            }}
            variant={reach === "desk" ? "danger" : "primary"}
          >
            {allowLabel(reach, changing)}
          </Button>
        </>
      }
      onOpenChange={(open) => {
        if (!open) {
          answer(Answer.Canceled());
        }
      }}
      {...presence}
      screen={screen}
      title={
        changing
          ? `Change what ${body.agent} can use`
          : `Let ${body.agent} use your desktop?`
      }
    >
      <p className={textStyles}>
        {changing
          ? "It keeps what it has if you cancel."
          : "Stop it any time from the bar."}
      </p>
      <div className={choicesStyles}>
        <ChoiceList<Reach>
          aria-label="What it can use"
          onValueChange={(value) => {
            setReach(value);
          }}
          value={reach}
        >
          <RadioRow
            aria-describedby={warning}
            detail="Everything you can do: every window, your pointer and keyboard, and any app or program."
            icon={<MonitorIcon aria-hidden />}
            name="Full control"
            value="desk"
          />
          <Reveal shown={reach === "desk"}>
            <div className={warningStyles} id={warning} role="note">
              <WarningIcon aria-hidden className={warningIconStyles} />
              <div>
                <strong className={warningTitleStyles}>
                  {`This hands ${body.agent} your computer`}
                </strong>
                It can do anything you can, including:
                <ul className={warningListStyles}>
                  <li>Run programs and read or change your files</li>
                  <li>Run code in any page and in the desktop itself</li>
                  <li>Act as you on sites you're signed in to</li>
                </ul>
                Only allow agents you trust.
              </div>
            </div>
            <div className={rememberStyles}>
              <Switch
                checked={remember}
                label={`Remember for ${body.agent}`}
                onCheckedChange={setRemember}
              />
            </div>
          </Reveal>
          <RadioRow
            detail="It sees and uses only the windows you pick. Your pointer and keyboard stay yours."
            icon={<AppWindowIcon aria-hidden />}
            name="Only these windows"
            value="windows"
          />
        </ChoiceList>
        <Reveal shown={reach === "windows"}>
          <CheckboxGroup
            aria-label="Windows it can use"
            className={windowsStyles}
            onValueChange={(value) => {
              setChecked(value);
            }}
            value={[...checked]}
          >
            {body.windows.map((window) => (
              <CheckboxRow
                detail={kindOf(apps, window)}
                icon={<Icon apps={apps} window={window} />}
                key={window.id}
                name={window.title === "" ? "Untitled window" : window.title}
                value={window.id}
              />
            ))}
            {body.windows.length === 0 && (
              <EmptyState layout="inline" title="No windows are open" />
            )}
            <p className={noteStyles}>Private windows are never shared.</p>
          </CheckboxGroup>
        </Reveal>
      </div>
    </ModalDialog>
  );
};

/**
 * What a choice opens under it while picked. Both choices' ease together, so
 * the dialog's height goes straight from one's to the other's.
 */
const Reveal = ({
  children,
  shown,
}: {
  children: ReactNode;
  shown: boolean;
}) => (
  <div
    aria-hidden={!shown}
    className={revealStyles}
    data-shown={shown ? "" : undefined}
    inert={!shown}
  >
    <div className={revealRowStyles}>{children}</div>
  </div>
);

/** The button that lets it in: plain words only for some windows. */
const allowLabel = (reach: Reach, changing: boolean): string => {
  if (reach === "desk") {
    return "Give full control";
  } else {
    return changing ? "Save" : "Allow";
  }
};

/** A browser window's globe, or a native window's application icon. */
const Icon = ({
  apps,
  window,
}: {
  apps: (appId: string) => App;
  window: AgentWindow;
}) =>
  window.browser ? (
    <GlobeIcon aria-hidden />
  ) : (
    <WindowIcon app={window.app === undefined ? undefined : apps(window.app)} />
  );

/** What a window is, under its title: a browser, or its application. */
const kindOf = (apps: (appId: string) => App, window: AgentWindow): string => {
  if (window.browser) {
    return "Browser";
  } else {
    return window.app === undefined ? "Window" : apps(window.app).name;
  }
};

const textStyles = css({ color: "foreground", margin: 0 });

// In line with the warning above it.
const rememberStyles = css({
  fontSize: "sm",
  marginInlineStart: 8,
  paddingBlock: 1.5,
});

const choicesStyles = flex({
  direction: "column",
  gap: 1,
  marginBlockStart: 3,
});

// Nested under "Only these windows", in line with its text.
const windowsStyles = flex({
  direction: "column",
  gap: 1,
  marginInlineStart: 8,
  paddingBlockStart: 1,
});

// Its height eases between the two grid rows' sizes. Clips here rather than on
// its row, which part way is shorter than the grid and would leave a gap, and
// only the height, so a focus ring still shows past the sides.
const revealStyles = css({
  "&[data-shown]": { gridTemplateRows: "1fr", marginBlockStart: 0, opacity: 1 },
  display: "grid",
  gridTemplateRows: "0fr",
  // Closed, it cancels the list's gap above it.
  marginBlockStart: -1,
  opacity: 0,
  overflowY: "clip",
  // main-thread animation: opens once per pick, moving what is below.
  transition:
    "grid-template-rows {durations.slow} {easings.outQuart}, margin-block-start {durations.slow} {easings.outQuart}, opacity {durations.slow} {easings.outQuart}",
});

// Lets the `0fr` row close past its content.
const revealRowStyles = css({ minBlockSize: 0 });

// In line with the row's text, under its icon.
const warningStyles = flex({
  backgroundColor: "color-mix(in oklab, {colors.danger} 10%, transparent)",
  border: "1px solid color-mix(in oklab, {colors.danger} 40%, transparent)",
  borderRadius: "md",
  color: "foreground",
  fontSize: "sm",
  gap: 2.5,
  marginBlock: 1,
  marginInlineStart: 8,
  padding: 3,
});

const warningIconStyles = css({
  color: "danger",
  flexShrink: 0,
  fontSize: "lg",
});

const warningTitleStyles = css({
  color: "danger",
  display: "block",
  marginBlockEnd: 1,
});

const warningListStyles = css({
  listStyleType: "disc",
  marginBlock: 1,
  paddingInlineStart: 4,
});

const noteStyles = css({
  color: "muted",
  fontSize: "xs",
  margin: 0,
  paddingBlockStart: 1,
  paddingInline: 2.5,
});
