import { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  View,
  type ScrollViewInstance,
} from "react-native";

import { PhoneChip } from "../../components/phone/PhoneChip";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { TaskboardCard } from "./TaskboardCard";

type Section = "overview" | "fields" | "append" | "timeline";
const TOP_GAP = 8;

export function TaskboardDetailScroll(props: {
  readonly overview: ReactNode;
  readonly fields: ReactNode;
  readonly append: ReactNode;
  readonly timeline: ReactNode;
  readonly hasEvents: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const phone = useAndroidPhone();
  const reduceMotion = useReduceMotionEnabled();
  const scroll = useRef<ScrollViewInstance>(null);
  const [selected, setSelected] = useState<Section | null>("overview");
  const position = useRef({
    overview: 0,
    fields: Infinity,
    append: Infinity,
    timeline: Infinity,
    timelineEnd: 0,
    height: 0,
    contentHeight: 0,
    y: 0,
    active: "overview" as Section | null,
    clampedTo: null as Section | null,
  });

  function syncSection() {
    const p = position.current;
    const bottom = p.contentHeight - p.height;
    const y = p.y + 1;
    let next: Section | null = "overview";
    if (p.height && p.contentHeight && bottom <= 1) {
      next = null;
    } else if (p.y > 0 && y >= bottom) {
      // Short final sections can share the same clamped scroll destination.
      next = p.clampedTo ?? "timeline";
    } else if (y >= p.timeline) {
      next = "timeline";
    } else if (props.append && y >= p.append) {
      next = "append";
    } else if (y >= p.fields) {
      next = "fields";
    }
    if (p.active !== next) {
      p.active = next;
      setSelected(next);
    }
  }

  function jump(section: Section, latest = false) {
    const p = position.current;
    if (!Number.isFinite(p[section])) return;
    Keyboard.dismiss();
    const target = latest ? Math.max(p.timeline, p.timelineEnd - p.height + TOP_GAP) : p[section];
    const y = Math.max(0, Math.min(target, p.contentHeight - p.height));
    p.clampedTo = target >= p.contentHeight - p.height ? section : null;
    scroll.current?.scrollTo({ y, animated: !reduceMotion });
    if (Math.abs(y - p.y) <= 1) syncSection();
  }

  function link(section: Section, label: string) {
    const active = selected === section;
    if (phone) return <PhoneChip label={label} selected={active} onPress={() => jump(section)} />;
    return (
      <Pressable
        hitSlop={5}
        testID={`taskboard-jump-${section}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active }}
        onPress={() => jump(section)}
        className="min-h-11 min-w-0 grow shrink items-center justify-center px-1 active:opacity-70"
      >
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          className={cn(
            "text-xs",
            active ? "font-t3-bold text-primary-text" : "font-t3-medium text-foreground-secondary",
          )}
        >
          {label}
        </Text>
        {active ? <View className="absolute bottom-0 h-0.5 w-6 rounded-full bg-primary" /> : null}
      </Pressable>
    );
  }

  const links = (
    <>
      {link("overview", gt`Overview`)}
      {link("fields", gt`Next step`)}
      {props.append ? link("append", gt`Add update`) : null}
      {link("timeline", gt`Timeline`)}
      {props.hasEvents ? (
        <Pressable
          hitSlop={3}
          testID="taskboard-jump-latest"
          accessibilityRole="button"
          accessibilityLabel={gt`Jump to latest activity`}
          className={cn(
            "items-center justify-center active:opacity-70",
            phone ? "size-12" : "size-11",
          )}
          onPress={() => jump("timeline", true)}
        >
          <SymbolView name="arrow.down.circle" size={20} tintColorClassName="accent-primary" />
        </Pressable>
      ) : null}
    </>
  );
  return (
    <>
      {!selected ? null : phone ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          className="grow-0"
          contentContainerClassName="items-center gap-1.5 px-4"
        >
          {links}
        </ScrollView>
      ) : (
        <View className="flex-row items-center border-b border-border-subtle bg-screen px-3">
          {links}
        </View>
      )}
      <ScrollView
        ref={scroll}
        testID="taskboard-detail-scroll"
        className="flex-1"
        contentContainerClassName="gap-4 px-4 pt-2 pb-10"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        scrollEventThrottle={32}
        onLayout={({ nativeEvent }) => {
          position.current.clampedTo = null;
          position.current.height = nativeEvent.layout.height;
          syncSection();
        }}
        onContentSizeChange={(_, height) => {
          position.current.clampedTo = null;
          position.current.contentHeight = height;
          syncSection();
        }}
        onScrollBeginDrag={() => {
          position.current.clampedTo = null;
        }}
        onScroll={({ nativeEvent }) => {
          position.current.y = nativeEvent.contentOffset.y;
          syncSection();
        }}
      >
        {props.overview}
        <TaskboardCard
          testID="taskboard-section-fields"
          className="gap-3"
          onLayout={({ nativeEvent }) => {
            position.current.fields = nativeEvent.layout.y - TOP_GAP;
            syncSection();
          }}
        >
          {props.fields}
        </TaskboardCard>
        {props.append ? (
          <TaskboardCard
            testID="taskboard-section-append"
            className="gap-2.5"
            onLayout={({ nativeEvent }) => {
              position.current.append = nativeEvent.layout.y - TOP_GAP;
              syncSection();
            }}
          >
            {props.append}
          </TaskboardCard>
        ) : null}
        <TaskboardCard
          testID="taskboard-section-timeline"
          className="gap-3"
          onLayout={({ nativeEvent: { layout } }) => {
            position.current.timeline = layout.y - TOP_GAP;
            position.current.timelineEnd = layout.y + layout.height;
            syncSection();
          }}
        >
          {props.timeline}
        </TaskboardCard>
        {props.children}
      </ScrollView>
    </>
  );
}
