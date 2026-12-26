import { rankThreadHints, type ThreadHintSource } from "@t3tools/client-runtime/thread-hints";
import { plural, part, useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Keyboard, Pressable, View } from "react-native";

import { PhoneButton } from "../../../components/phone/PhoneButton";
import { ProgressWave } from "../../../components/phone/PhoneRow";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { ROW_GAP, rowCorners, usePhoneColors } from "../../../components/phone/phoneTheme";
import { PressMorph } from "../../../components/phone/PressMorph";
import { SheetTitle } from "../../../components/phone/SheetAction";
import { SheetScroll } from "../../../components/phone/SheetList";
import { SymbolView } from "../../../components/ui/AppSymbol";
import type { ButtonProps } from "../../../components/ui/Button.types";

/** One thing to know beside the conversation, and what can be done about it. */
export interface ThreadHint {
  readonly source: ThreadHintSource;
  /** Tells several of one source apart. */
  readonly key?: string;
  readonly text: string;
  readonly detail?: string | null;
  readonly danger?: boolean;
  /** Set on work that goes on, and new with each of its steps. */
  readonly progressKey?: string;
  readonly actions?: ReadonlyArray<ButtonProps>;
  /** Leads to the page that shows all of it. */
  readonly onOpen?: () => void;
  readonly controls?: ReactNode;
}

const hintKey = (hint: ThreadHint) => `${hint.source}:${hint.key ?? ""}`;

/** Text this long may be cut off in the line, so the line opens. */
const FITS_LINE = 40;

const tellsMore = (hint: ThreadHint) =>
  Boolean(hint.detail || hint.controls) ||
  (hint.actions?.length ?? 0) > 1 ||
  hint.text.length > FITS_LINE;

/** The one hint that matters most, on one line, and all of them in a sheet. */
export function ThreadHints(props: {
  readonly hints: ReadonlyArray<ThreadHint>;
  /** Takes the place of the message box, so the hint is told in full. */
  readonly standsAlone?: boolean;
  /** The sheet was asked for from elsewhere. */
  readonly asked?: boolean;
  readonly onAnswered?: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const { shown, all } = rankThreadHints(props.hints);
  const colors = usePhoneColors();
  const close = () => {
    setOpened(false);
    props.onAnswered?.();
  };
  const openAll = () => {
    Keyboard.dismiss();
    setOpened(true);
  };
  const more = all.length - 1;
  return (
    <>
      {shown === null ? null : props.standsAlone ? (
        <View style={{ borderRadius: 28, overflow: "hidden", backgroundColor: colors.card }}>
          <HintBlock hint={shown} />
          {more > 0 ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
              <MoreButton count={more} onPress={openAll} />
            </View>
          ) : null}
        </View>
      ) : (
        <HintLine
          key={hintKey(shown)}
          hint={shown}
          more={more}
          onPress={more > 0 || tellsMore(shown) ? openAll : shown.onOpen}
          onMore={openAll}
        />
      )}
      <HintSheet hints={all} open={opened || props.asked === true} onClose={close} />
    </>
  );
}

function MoreButton(props: { readonly count: number; readonly onPress: () => void }) {
  const gt = useGT();
  const { count } = props;
  return (
    <SmallButton
      label={gt`${plural({ count }, { one: part`${{ count }} more`, other: part`${{ count }} more` })}`}
      accessibilityHint={gt`Shows everything that goes on in this conversation`}
      onPress={props.onPress}
    />
  );
}

/** Drawn at 32 on a line of 48, all of which it answers to. */
function SmallButton(props: ButtonProps) {
  const colors = usePhoneColors();
  return (
    <PressMorph
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
      backgroundColor={colors.raised}
      radius={10}
      pressedRadius={16}
      disabled={props.disabled === true || props.loading === true}
      hitSlop={{ top: 8, bottom: 8 }}
      onPress={props.onPress}
      style={{ flexShrink: 0, maxWidth: 180, alignSelf: "center" }}
      contentStyle={{ minHeight: 32, minWidth: 48, paddingHorizontal: 11 }}
    >
      <PhoneText size={12.5} weight="semibold" inControl numberOfLines={1} color={colors.text}>
        {props.label}
      </PhoneText>
    </PressMorph>
  );
}

function HintMark(props: { readonly hint: ThreadHint }) {
  const colors = usePhoneColors();
  const { hint } = props;
  if (hint.progressKey !== undefined) return <ProgressWave progressKey={hint.progressKey} />;
  return (
    <View
      style={{
        width: 9,
        height: 9,
        borderRadius: 5,
        backgroundColor: hint.danger ? colors.danger : colors.primary,
      }}
    />
  );
}

function HintLine(props: {
  readonly hint: ThreadHint;
  readonly more: number;
  readonly onPress: (() => void) | undefined;
  readonly onMore: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { hint, more } = props;
  const action = hint.actions?.[0];
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48, paddingRight: 6 }}
    >
      <Pressable
        accessibilityRole={props.onPress ? "button" : undefined}
        accessibilityLabel={
          more > 0
            ? `${hint.text}, ${gt`${plural({ count: more }, { one: part`${{ count: more }} more`, other: part`${{ count: more }} more` })}`}`
            : hint.text
        }
        // Each step of the work would interrupt what is being read out.
        accessibilityLiveRegion={hint.progressKey === undefined ? "polite" : "none"}
        disabled={!props.onPress}
        android_ripple={{ color: `${colors.text}22` }}
        onPress={props.onPress}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 48,
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          paddingLeft: 12,
          paddingVertical: 4,
        }}
      >
        <HintMark hint={hint} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <PhoneText
            size={13}
            numberOfLines={action ? 2 : 1}
            color={hint.danger ? colors.danger : colors.textMuted}
          >
            {hint.text}
          </PhoneText>
          {action && more > 0 ? (
            <PhoneText size={12} inControl numberOfLines={1} color={colors.textMuted}>
              {gt`${plural({ count: more }, { one: part`${{ count: more }} more`, other: part`${{ count: more }} more` })}`}
            </PhoneText>
          ) : null}
        </View>
      </Pressable>
      {action ? (
        <SmallButton {...action} />
      ) : more > 0 ? (
        <MoreButton count={more} onPress={props.onMore} />
      ) : null}
    </View>
  );
}

/** A hint with all it says and offers. */
function HintBlock(props: { readonly hint: ThreadHint; readonly onLeave?: () => void }) {
  const colors = usePhoneColors();
  const { hint, onLeave } = props;
  const { onOpen } = hint;
  // What an action opens would come up under the sheet.
  const leaving = (act: () => void) => () => {
    onLeave?.();
    act();
  };
  const words = (
    <>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <PhoneText
          selectable={!onOpen}
          size={15}
          weight="semibold"
          color={hint.danger ? colors.danger : colors.text}
        >
          {hint.text}
        </PhoneText>
        {hint.detail ? (
          <PhoneText selectable={!onOpen} size={13} color={colors.textMuted}>
            {hint.detail}
          </PhoneText>
        ) : null}
      </View>
      {onOpen ? (
        <SymbolView name="chevron.right" size={16} type="monochrome" tintColor={colors.textMuted} />
      ) : null}
    </>
  );
  const row = {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 9,
  } as const;
  return (
    <View>
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          android_ripple={{ color: `${colors.text}22` }}
          onPress={leaving(onOpen)}
          style={row}
        >
          {words}
        </Pressable>
      ) : (
        <View style={row}>{words}</View>
      )}
      {hint.controls ? (
        <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>{hint.controls}</View>
      ) : hint.actions?.length ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 8,
            paddingHorizontal: 16,
            paddingBottom: 12,
          }}
        >
          {hint.actions.map((action) => (
            <PhoneButton
              key={action.label}
              {...action}
              size="compact"
              tone={action.tone === "danger" ? "danger" : "secondary"}
              onPress={leaving(action.onPress)}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function HintSheet(props: {
  readonly hints: ReadonlyArray<ThreadHint>;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const title = gt({ context: "sheet, what a conversation is up to" })`What's going on`;
  return (
    <PhoneSheetWindow open={props.open} label={title} onClose={props.onClose}>
      <SheetTitle>{title}</SheetTitle>
      <SheetScroll>
        {props.hints.length === 0 ? (
          <PhoneText
            size={14}
            color={colors.textMuted}
            style={{ marginHorizontal: 6, marginBottom: 12 }}
          >
            {gt`Nothing is going on here right now.`}
          </PhoneText>
        ) : (
          <View style={{ gap: ROW_GAP }}>
            {props.hints.map((hint, index) => (
              <View
                key={hintKey(hint)}
                style={[
                  rowCorners(index === 0, index === props.hints.length - 1),
                  { overflow: "hidden", backgroundColor: colors.card },
                ]}
              >
                <HintBlock hint={hint} onLeave={props.onClose} />
              </View>
            ))}
          </View>
        )}
      </SheetScroll>
    </PhoneSheetWindow>
  );
}
