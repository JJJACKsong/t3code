import type { LegendListRef } from "@legendapp/list/react-native";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { ComponentProps, RefObject } from "react";
import { Platform } from "react-native";
import type { SharedValue } from "react-native-reanimated";

import { useAndroidPhone } from "../layout/useAndroidPhone";
import {
  PHONE_THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
} from "./threadFeedEndFollow";

/** The scrolling part of a chat, which runs on behind its message box and the keyboard. */
export function ChatList<Item>(
  props: Omit<
    ComponentProps<typeof KeyboardAwareLegendList<Item>>,
    | "ref"
    | "contentInsetEndAdjustment"
    | "keyboardLiftBehavior"
    | "maintainScrollAtEnd"
    | "maintainScrollAtEndThreshold"
  > & {
    readonly listRef: RefObject<LegendListRef | null>;
    /** How much of the end the message box covers. */
    readonly contentInsetEndAdjustment: SharedValue<number>;
    /** False while something else decides where the list stands. */
    readonly followsEnd?: boolean;
    /** A card with buttons is in view, and must stay so as the keyboard comes up. */
    readonly keepsCardsInReach?: boolean;
    readonly sendingWithKeyboard?: boolean;
  },
) {
  const phone = useAndroidPhone();
  const {
    listRef,
    followsEnd = true,
    keepsCardsInReach = false,
    sendingWithKeyboard = false,
    ...list
  } = props;
  const { contentInsetEndAdjustment } = list;
  const attachList = (attached: LegendListRef | null) => {
    listRef.current = attached;
    const bottom = contentInsetEndAdjustment.get();
    if (attached && bottom > 0) attached.reportContentInset({ bottom });
  };
  return (
    /* oxlint-disable-next-line t3code/require-registered-list-scroll -- a chat that needs one passes its own ScrollViewComponent */
    <KeyboardAwareLegendList
      ref={attachList}
      // RN 0.81+ drops inset-area touches (facebook/react-native#54123), making blank post-send space unscrollable.
      applyWorkaroundForContentInsetHitTestBug
      contentInsetAdjustmentBehavior="never"
      // A send with the keyboard open scrolls to the end once the keyboard has closed; following
      // the new row while it closes jumps the feed against the keyboard.
      maintainScrollAtEnd={
        !followsEnd || sendingWithKeyboard
          ? false
          : phone
            ? PHONE_THREAD_FEED_MAINTAIN_SCROLL_AT_END
            : THREAD_FEED_MAINTAIN_SCROLL_AT_END
      }
      maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
      maintainVisibleContentPosition
      keyboardShouldPersistTaps="always"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
      // Android scrolls a tapped selectable message into view when it takes focus, which reads
      // as a user scroll and drops end following before the keyboard closes.
      scrollsChildToFocus={false}
      keyboardLiftBehavior={
        sendingWithKeyboard ? "persistent" : keepsCardsInReach ? "always" : "whenAtEnd"
      }
      {...list}
    />
  );
}
