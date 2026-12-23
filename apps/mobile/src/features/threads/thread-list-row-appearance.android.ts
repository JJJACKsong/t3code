import { mSource, msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { MobileThemeVariables } from "../../lib/mobileTheme";

export const THREAD_LIST_ROW_CONTENT_CLASS_NAME = "px-3 py-2.5";
export const THREAD_LIST_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[37px] pr-3";
/** Starts an open folder's threads under its icon: past the chevron and its gap. */
export const THREAD_LIST_FOLDER_CHILD_INDENT_CLASS_NAME = "pl-[31px]";
export const THREAD_LIST_SIDEBAR_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[30px] pr-3";
export const THREAD_LIST_ROW_DIVIDERS = false;
export const THREAD_LIST_SIDEBAR_ROW_STYLE = {
  borderRadius: 20,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 20,
  overflow: "hidden",
  marginHorizontal: 8,
  marginVertical: 2,
} satisfies ViewStyle;

export const THREAD_LIST_GROUP_INSETS = {
  headingClassName: "pl-3",
  railClassName: "left-3",
  // Match the inset around each Android row so the chevron stays above the rail.
  marginLeft: THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE.marginHorizontal,
};

/** The group connector's opacity in light mode; dark mode uses 0.2 and 0.4. */
export const THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY = { idle: 0.3, active: 0.5 };

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export function getThreadListNewBranchMenuTitle(
  branch: string,
  resolve: MessageResolver = mSource,
) {
  return resolve(msg`New thread on ${{ branch }}`);
}

export const THREAD_LIST_CARD_RADIUS = 12;

export type ThreadListCardGroupPosition = "solo" | "first" | "middle" | "last";

export function getThreadListRowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
  options?: {
    readonly cardGroupPosition?: ThreadListCardGroupPosition | undefined;
  },
) {
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const cardGroupPosition = options?.cardGroupPosition;
  const useGroupedCardFrame = !sidebarPane && cardGroupPosition !== undefined;
  const backgroundColor = useGroupedCardFrame
    ? theme["--color-card"]
    : theme[sidebarPane ? "--color-drawer" : "--color-screen"];
  const surfaceColor = selected ? selectedBackgroundColor : backgroundColor;
  const borderColor = selected ? theme["--color-border"] : theme["--color-border-subtle"];

  let style: ViewStyle;
  let swipeContainerStyle: ViewStyle;

  if (!useGroupedCardFrame) {
    style = {
      backgroundColor: surfaceColor,
      borderRadius: THREAD_LIST_SIDEBAR_ROW_STYLE.borderRadius,
    };
    swipeContainerStyle = THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE;
  } else {
    const topRounded = cardGroupPosition === "solo" || cardGroupPosition === "first";
    const bottomRounded = cardGroupPosition === "solo" || cardGroupPosition === "last";
    const topRadius = topRounded ? THREAD_LIST_CARD_RADIUS : 0;
    const bottomRadius = bottomRounded ? THREAD_LIST_CARD_RADIUS : 0;
    const marginBottom = cardGroupPosition === "solo" || cardGroupPosition === "last" ? 8 : 0;

    style = {
      backgroundColor: surfaceColor,
      borderColor,
      borderLeftWidth: 1,
      borderRightWidth: 1,
      borderTopWidth: topRounded ? 1 : 0,
      borderBottomWidth: bottomRounded ? 1 : 0,
      borderTopLeftRadius: topRadius,
      borderTopRightRadius: topRadius,
      borderBottomLeftRadius: bottomRadius,
      borderBottomRightRadius: bottomRadius,
    };
    swipeContainerStyle = {
      borderTopLeftRadius: topRadius,
      borderTopRightRadius: topRadius,
      borderBottomLeftRadius: bottomRadius,
      borderBottomRightRadius: bottomRadius,
      overflow: "hidden",
      marginHorizontal: 12,
      marginBottom,
    };
  }

  return {
    className: undefined,
    interactionClassName: sidebarPane ? "bg-thread-hover" : "bg-row-hover",
    interactionOpacity: selected ? 0 : 1,
    foregroundClassName: sidebarPane ? "text-drawer-foreground" : "text-foreground",
    mutedForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-muted",
    tertiaryForegroundClassName: sidebarPane
      ? "text-drawer-foreground-muted"
      : "text-foreground-tertiary",
    mutedIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-muted",
    tertiaryIconTintClassName: sidebarPane
      ? "accent-drawer-foreground-muted"
      : "accent-foreground-tertiary",
    style,
    cardStyle: sidebarPane ? { ...style, ...THREAD_LIST_SIDEBAR_ROW_STYLE } : style,
    swipeContainerStyle,
    swipeBackgroundColor: surfaceColor,
    providerIconSurfaceColor: surfaceColor,
    showsGroupDivider:
      useGroupedCardFrame && (cardGroupPosition === "first" || cardGroupPosition === "middle"),
  };
}
