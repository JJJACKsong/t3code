import { View } from "react-native";
import type { ReactNode } from "react";

import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneState } from "../phone/PhoneState";
import type { AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { Button } from "./Button";

interface EmptyStateProps {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
  /** Phones: what the shape above the words says. */
  readonly tone?: "empty" | "error";
  readonly icon?: AppSymbolName;
}

export function EmptyState(props: EmptyStateProps) {
  return useAndroidPhone() ? (
    <PhoneState {...props} card={props.variant !== "plain"} />
  ) : (
    <PlainEmptyState {...props} />
  );
}

function PlainEmptyState(props: EmptyStateProps) {
  if (props.variant === "plain") {
    return (
      <View className="items-center px-8 py-8">
        <Text textRole="title" className="text-center font-t3-bold text-foreground">
          {props.title}
        </Text>
        <Text
          textRole="body"
          className="mt-2 text-center font-sans leading-normal text-foreground-muted"
        >
          {props.detail}
        </Text>
        {props.action ? (
          <View className="mt-5">{props.action}</View>
        ) : props.actionLabel && props.onAction ? (
          <View className="mt-5">
            <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View className="rounded-[22px] border border-border bg-card p-5">
      <Text textRole="headline" className="font-t3-bold text-foreground">
        {props.title}
      </Text>
      <Text textRole="footnote" className="mt-2 font-sans leading-relaxed text-foreground-muted">
        {props.detail}
      </Text>
      {props.action ? (
        <View className="mt-4 self-start">{props.action}</View>
      ) : props.actionLabel && props.onAction ? (
        <View className="mt-4 self-start">
          <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
        </View>
      ) : null}
    </View>
  );
}
