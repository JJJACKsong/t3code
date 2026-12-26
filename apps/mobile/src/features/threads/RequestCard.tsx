import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Children, type ReactNode } from "react";
import { Pressable, View, type ColorValue } from "react-native";

import { CardButton, CardButtons, CardQuestion } from "../../components/phone/CardParts";
import { PhoneText } from "../../components/phone/PhoneText";
import { usePhoneColors } from "../../components/phone/phoneTheme";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { AnsweringNote, ASK_CARD, useAnswering } from "../home/phone/AskCard";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { useMachine } from "./phone/useMachine";

interface RequestAnswer {
  readonly label: string;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

interface RequestCardProps {
  readonly environmentId: EnvironmentId;
  readonly asks: "secret" | "move" | "feedback" | "link";
  readonly title: string;
  readonly titleLines?: number;
  /** Why the agent asks, in its own words. */
  readonly reason?: string;
  readonly reasonSelectable?: boolean;
  /** What answering does. */
  readonly effect?: string;
  /** What the user fills in or reads before answering. */
  readonly children?: ReactNode;
  /** Left out where this session may not answer. */
  readonly answers?: {
    readonly yes: RequestAnswer;
    readonly no: RequestAnswer;
    readonly sending: boolean;
  };
  /** Said below the answers on phones. */
  readonly footnote?: ReactNode;
  /** The way to refuse where it is not a button of its own; phones show `answers.no`. */
  readonly refusal?: ReactNode;
}

/** Something an agent asks of the user beyond an approval or a question, in the conversation. */
export function RequestCard(props: RequestCardProps) {
  const phone = useAndroidPhone();
  const colors = usePhoneColors();
  const { answers } = props;
  return (
    <View
      className={cn("mb-3", !phone && "gap-3 rounded-[20px] border border-border bg-card-alt p-4")}
      style={phone ? { ...ASK_CARD, backgroundColor: colors.accent } : undefined}
    >
      {phone ? (
        <PhoneWords {...props} />
      ) : (
        <View className="gap-1">
          <Text className="font-t3-bold text-base text-foreground" numberOfLines={props.titleLines}>
            {props.title}
          </Text>
          {props.reason ? (
            <Text
              className="font-sans text-sm leading-5 text-foreground-muted"
              selectable={props.reasonSelectable}
            >
              {props.reason}
            </Text>
          ) : null}
          {props.effect ? (
            <Text className="font-sans text-xs text-foreground-muted">{props.effect}</Text>
          ) : null}
        </View>
      )}
      {/* On a surface of its own, so fields and choices keep the colors they have elsewhere. */}
      {Children.toArray(props.children).length > 0 ? (
        <View
          className="gap-3"
          style={
            phone
              ? { borderRadius: 20, padding: 12, marginBottom: 14, backgroundColor: colors.surface }
              : undefined
          }
        >
          {props.children}
        </View>
      ) : null}
      {answers === undefined ? null : phone ? (
        <PhoneAnswers environmentId={props.environmentId} {...answers} />
      ) : (
        <>
          <Button {...answers.yes} tone="primary" fullWidth />
          {props.refusal ?? <Button {...answers.no} tone="text" />}
        </>
      )}
      {phone ? props.footnote : null}
    </View>
  );
}

function PhoneWords(props: RequestCardProps) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { machine } = useMachine(props.environmentId);
  const line = {
    secret: gt`Needs a key, on ${{ machine }}`,
    move: gt`Wants to move this conversation away from ${{ machine }}`,
    feedback: gt`Wants to report a problem from ${{ machine }}`,
    link: gt`Wants to link a machine to ${{ machine }}`,
  }[props.asks];
  return (
    <>
      <PhoneText size={13} color={colors.onAccent} style={{ opacity: 0.85 }}>
        {line}
      </PhoneText>
      <CardQuestion>{props.title}</CardQuestion>
      {[props.reason, props.effect].map((text) =>
        text ? (
          <PhoneText
            key={text}
            size={14}
            selectable
            color={colors.onAccent}
            style={{ marginBottom: 10 }}
          >
            {text}
          </PhoneText>
        ) : null,
      )}
    </>
  );
}

const NO_SENDS = new Map<string, never>();

function PhoneAnswers(
  props: NonNullable<RequestCardProps["answers"]> & { readonly environmentId: EnvironmentId },
) {
  const { no, sending, yes } = props;
  const on = useMachine(props.environmentId);
  const { note } = useAnswering(null, on, NO_SENDS);
  const away = on.link !== "live";
  return (
    <>
      <CardButtons>
        <CardButton
          primary
          label={yes.label}
          disabled={yes.disabled === true || away}
          onPress={yes.onPress}
        />
        <CardButton label={no.label} disabled={no.disabled === true || away} onPress={no.onPress} />
      </CardButtons>
      <AnsweringNote sending={sending} failed={false} note={note} />
    </>
  );
}

/** What is left of a request once it needs nothing more here. */
export function SettledRequest(props: {
  readonly icon: AppSymbolName;
  readonly iconColor: ColorValue;
  readonly label: string;
  /** Set where there is more to show. */
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly children?: ReactNode;
}) {
  const phone = useAndroidPhone();
  const colors = usePhoneColors();
  return (
    <View className="mb-3 gap-2 px-1">
      <Pressable
        accessible={props.onToggle !== undefined}
        accessibilityRole={props.onToggle ? "button" : undefined}
        accessibilityState={props.onToggle ? { expanded: props.expanded === true } : undefined}
        disabled={props.onToggle === undefined}
        hitSlop={phone ? { top: 6, bottom: 6 } : undefined}
        onPress={props.onToggle}
        className={cn("min-h-9 flex-row items-center gap-2", phone && "self-start")}
        style={
          phone
            ? {
                maxWidth: "100%",
                borderRadius: 18,
                paddingHorizontal: 14,
                paddingVertical: 6,
                backgroundColor: colors.card,
              }
            : undefined
        }
      >
        <SymbolView name={props.icon} size={13} tintColor={props.iconColor} type="monochrome" />
        {phone ? (
          <PhoneText
            size={13}
            weight="semibold"
            numberOfLines={2}
            color={colors.textMuted}
            style={{ flexShrink: 1 }}
          >
            {props.label}
          </PhoneText>
        ) : (
          <Text className="flex-1 font-sans text-sm text-foreground-muted" numberOfLines={2}>
            {props.label}
          </Text>
        )}
      </Pressable>
      {props.children}
    </View>
  );
}
