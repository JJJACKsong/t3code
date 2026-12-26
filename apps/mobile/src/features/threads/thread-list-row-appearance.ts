import { mSource, msg } from "gt-react-native";
import type { ViewStyle } from "react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { MobileThemeVariables } from "../../lib/mobileTheme";

export const THREAD_LIST_ROW_CONTENT_CLASS_NAME = "px-5 py-2.5";
export const THREAD_LIST_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[45px] pr-5";
/** Starts an open folder's threads under its icon: past the chevron and its gap. */
export const THREAD_LIST_FOLDER_CHILD_INDENT_CLASS_NAME = "pl-[39px]";
export const THREAD_LIST_SIDEBAR_FOLDER_ROW_CONTENT_CLASS_NAME = "pl-[38px] pr-3";
export const THREAD_LIST_ROW_DIVIDERS = true;
export const THREAD_LIST_SIDEBAR_ROW_STYLE = {
  borderRadius: 12,
  paddingHorizontal: 12,
  paddingVertical: 10,
} satisfies ViewStyle;
export const THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE = {
  borderRadius: 12,
  overflow: "hidden",
} satisfies ViewStyle;

export const THREAD_LIST_GROUP_INSETS = {
  headingClassName: "pl-5",
  railClassName: "left-5",
  marginLeft: 0,
};

/** The group connector's opacity in light mode; dark mode uses 0.2 and 0.4. */
export const THREAD_LIST_GROUP_RAIL_LIGHT_OPACITY = { idle: 0.2, active: 0.4 };

export const selectedThreadRowColors = {
  foregroundClassName: "text-thread-selected-foreground",
  mutedForegroundClassName: "text-thread-selected-foreground-muted",
  iconTintClassName: "accent-thread-selected-foreground",
  mutedIconTintClassName: "accent-thread-selected-foreground-muted",
};

export function getThreadListNewBranchMenuTitle(
  _branch: string,
  resolve: MessageResolver = mSource,
) {
  return resolve(msg("New thread on branch"));
}

import type { ThreadListCardGroupPosition } from "@t3tools/client-runtime/state/thread-list";
export type { ThreadListCardGroupPosition };

/** Where a row's conversation belongs, in a list that groups by workspace. */
export interface ThreadRowPlace {
  readonly workspaceKey: string;
  readonly workspaceTitle: string;
  /** The machine, named only where one workspace is on several. */
  readonly machine: string | null;
  /** A heading above the row names the workspace, so the row does not. */
  readonly underHeading: boolean;
  /** Listed with what waits for the user. */
  readonly waits: boolean;
}

export function threadRowPlacesAreEqual(
  a: ThreadRowPlace | undefined,
  b: ThreadRowPlace | undefined,
): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.workspaceKey === b.workspaceKey &&
      a.workspaceTitle === b.workspaceTitle &&
      a.machine === b.machine &&
      a.underHeading === b.underHeading &&
      a.waits === b.waits)
  );
}

/** The line that names where a row belongs, or null under a heading that does. */
export const threadRowOverline = (place: ThreadRowPlace | undefined): string | null =>
  place === undefined || place.underHeading
    ? null
    : [place.machine, place.workspaceTitle].filter(Boolean).join(" · ");

export function getThreadListRowAppearance(
  theme: MobileThemeVariables,
  sidebarPane: boolean,
  selected: boolean,
  _options?: {
    readonly cardGroupPosition?: ThreadListCardGroupPosition | undefined;
  },
) {
  const selectedBackgroundColor = theme["--color-thread-selected"];
  const style: ViewStyle | undefined = sidebarPane
    ? {
        backgroundColor: selected ? selectedBackgroundColor : theme["--color-drawer"],
        borderRadius: THREAD_LIST_SIDEBAR_ROW_STYLE.borderRadius,
      }
    : undefined;
  const swipeContainerStyle: ViewStyle | undefined = sidebarPane
    ? THREAD_LIST_SIDEBAR_ROW_CONTAINER_STYLE
    : undefined;

  return {
    className: sidebarPane ? undefined : "bg-screen",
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
    cardStyle: sidebarPane ? { ...style, ...THREAD_LIST_SIDEBAR_ROW_STYLE } : undefined,
    swipeContainerStyle,
    swipeBackgroundColor: theme[sidebarPane ? "--color-drawer" : "--color-screen"],
    providerIconSurfaceColor: sidebarPane
      ? selected
        ? selectedBackgroundColor
        : theme["--color-drawer"]
      : theme["--color-screen"],
    showsGroupDivider: false,
  };
}
