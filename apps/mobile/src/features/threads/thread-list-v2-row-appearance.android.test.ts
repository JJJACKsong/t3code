import {
  T3_CODE_DARK_THEME_COLORS,
  T3_CODE_LIGHT_THEME_COLORS,
} from "@t3tools/shared/themePalettes";
import { describe, expect, it } from "vite-plus/test";

import { createMobileThemeVariables } from "../../lib/mobileTheme";
import { resolveThreadListV2CardLayout } from "./threadListV2";
import {
  THREAD_LIST_V2_CARD_RADIUS,
  getThreadListV2RowAppearance,
} from "./thread-list-v2-row-appearance.android";

describe("resolveThreadListV2CardLayout", () => {
  it("uses two-line title, hides project/env, and places metadata on bottom line for folder children", () => {
    expect(resolveThreadListV2CardLayout(true)).toEqual({
      titleNumberOfLines: 2,
      showProjectAndEnvironment: false,
      metaOnBottomLine: true,
    });
    expect(resolveThreadListV2CardLayout(false)).toEqual({
      titleNumberOfLines: 2,
      showProjectAndEnvironment: true,
      metaOnBottomLine: false,
    });
  });
});

describe("getThreadListV2RowAppearance (android card framing)", () => {
  const lightTheme = createMobileThemeVariables(T3_CODE_LIGHT_THEME_COLORS, "light");
  const darkTheme = createMobileThemeVariables(T3_CODE_DARK_THEME_COLORS, "dark");

  it("renders standalone rows with card fill, subtle border, rounded corners, and spacing in both themes", () => {
    for (const theme of [lightTheme, darkTheme]) {
      const appearance = getThreadListV2RowAppearance(theme, false, false, {
        cardGroupPosition: "solo",
      });
      expect(appearance.showsGroupDivider).toBe(false);
      expect(appearance.swipeContainerStyle).toEqual({
        borderTopLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderTopRightRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderBottomLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderBottomRightRadius: THREAD_LIST_V2_CARD_RADIUS,
        overflow: "hidden",
        marginHorizontal: 12,
        marginBottom: 8,
      });
      expect(appearance.cardStyle).toEqual({
        backgroundColor: theme["--color-card"],
        borderColor: theme["--color-border-subtle"],
        borderLeftWidth: 1,
        borderRightWidth: 1,
        borderTopWidth: 1,
        borderBottomWidth: 1,
        borderTopLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderTopRightRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderBottomLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
        borderBottomRightRadius: THREAD_LIST_V2_CARD_RADIUS,
      });
    }
  });

  it("connects expanded folder header, middle children, and last child cleanly with group dividers", () => {
    const first = getThreadListV2RowAppearance(darkTheme, false, false, {
      cardGroupPosition: "first",
    });
    const middle = getThreadListV2RowAppearance(darkTheme, false, false, {
      cardGroupPosition: "middle",
    });
    const last = getThreadListV2RowAppearance(darkTheme, false, true, {
      cardGroupPosition: "last",
    });

    expect(first.showsGroupDivider).toBe(true);
    expect(first.cardStyle).toMatchObject({
      borderTopLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
      borderTopRightRadius: THREAD_LIST_V2_CARD_RADIUS,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderTopWidth: 1,
      borderBottomWidth: 0,
    });
    expect(first.swipeContainerStyle).toMatchObject({ marginBottom: 0 });

    expect(middle.showsGroupDivider).toBe(true);
    expect(middle.cardStyle).toMatchObject({
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
      borderTopWidth: 0,
      borderBottomWidth: 0,
    });
    expect(middle.swipeContainerStyle).toMatchObject({ marginBottom: 0 });

    expect(last.showsGroupDivider).toBe(false);
    expect(last.cardStyle).toMatchObject({
      backgroundColor: darkTheme["--color-thread-selected"],
      borderColor: darkTheme["--color-border"],
      borderTopLeftRadius: 0,
      borderTopRightRadius: 0,
      borderBottomLeftRadius: THREAD_LIST_V2_CARD_RADIUS,
      borderBottomRightRadius: THREAD_LIST_V2_CARD_RADIUS,
      borderTopWidth: 0,
      borderBottomWidth: 1,
    });
    expect(last.swipeContainerStyle).toMatchObject({ marginBottom: 8 });
  });

  it("keeps sidebarPane rows flat on drawer surface without card margins", () => {
    const sidebar = getThreadListV2RowAppearance(lightTheme, true, false, {
      cardGroupPosition: "solo",
    });
    expect(sidebar.showsGroupDivider).toBe(false);
    expect(sidebar.cardStyle).toMatchObject({
      backgroundColor: lightTheme["--color-drawer"],
      borderRadius: 20,
    });
  });
});
