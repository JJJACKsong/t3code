import type { MenuAction, MenuComponentProps } from "@react-native-menu/menu";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { use, useRef, useState, type RefObject } from "react";
import type {
  AccessibilityProps,
  PressableProps,
  StyleProp,
  ViewInstance,
  ViewStyle,
} from "react-native";
import { Pressable, ScrollView, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { useHardwareBack } from "../../lib/backHandler";
import {
  deriveMenuHorizontalPlacement,
  deriveMenuVerticalPlacement,
} from "../../lib/menu-placement";
import { WindowHingeContext } from "../../native/window-hinge-context";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneMenu } from "../phone/PhoneMenu";
import { OverlayPortal } from "./OverlayPortal";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { MenuPopup } from "./MenuPopup";

const SCREEN_MARGIN = 12;
const ANCHOR_GAP = 6;

type WindowFrame = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type AndroidAnchoredMenuProps = {
  readonly actions: readonly MenuAction[];
  readonly title?: string;
  readonly onPressAction?: MenuComponentProps["onPressAction"];
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode | ((open: () => void) => ReactNode);
};

type TriggerAccessibilityProps = {
  readonly accessible?: boolean;
  readonly accessibilityRole?: AccessibilityProps["accessibilityRole"];
  readonly accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
  readonly accessibilityHint?: AccessibilityProps["accessibilityHint"];
  readonly accessibilityState?: AccessibilityProps["accessibilityState"];
  readonly importantForAccessibility?: AccessibilityProps["importantForAccessibility"];
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly disabled?: boolean;
  readonly children?: ReactNode;
};

function stripTriggerAccessibility(node: ReactNode, depth = 0): ReactNode {
  if (depth >= 3) return node;
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((child) => {
      const stripped = stripTriggerAccessibility(child, depth);
      if (stripped !== child) changed = true;
      return stripped;
    });
    return changed ? next : node;
  }
  if (!isValidElement(node)) return node;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityRole, accessibilityLabel, accessibilityHint, accessibilityState } =
    element.props;
  if (
    accessibilityRole !== undefined ||
    accessibilityLabel !== undefined ||
    accessibilityHint !== undefined ||
    accessibilityState !== undefined
  ) {
    return cloneElement(element, {
      accessible: false,
      accessibilityRole: undefined,
      accessibilityLabel: undefined,
      accessibilityHint: undefined,
      accessibilityState: undefined,
      importantForAccessibility: "no-hide-descendants",
    });
  }
  if (element.props.children !== undefined) {
    const nextChild = stripTriggerAccessibility(element.props.children, depth + 1);
    if (nextChild !== element.props.children) {
      return cloneElement(element, undefined, nextChild);
    }
  }
  return node;
}

function extractTriggerAccessibility(
  node: ReactNode,
  depth = 0,
  acc: {
    accessibilityLabel?: AccessibilityProps["accessibilityLabel"];
    accessibilityHint?: AccessibilityProps["accessibilityHint"];
    accessibilityState?: AccessibilityProps["accessibilityState"];
    hitSlop?: PressableProps["hitSlop"];
  } = {},
): TriggerAccessibilityProps {
  if (depth >= 3) return acc;
  if (Array.isArray(node)) {
    for (const child of node) {
      extractTriggerAccessibility(child, depth, acc);
    }
    return acc;
  }
  if (!isValidElement(node)) return acc;
  const element = node as ReactElement<TriggerAccessibilityProps>;
  const { accessibilityLabel, accessibilityHint, accessibilityState, hitSlop, disabled } =
    element.props;
  if (acc.accessibilityLabel === undefined && accessibilityLabel !== undefined) {
    acc.accessibilityLabel = accessibilityLabel;
  }
  if (acc.accessibilityHint === undefined && accessibilityHint !== undefined) {
    acc.accessibilityHint = accessibilityHint;
  }
  if (acc.accessibilityState === undefined) {
    const nextState = accessibilityState ?? (disabled !== undefined ? { disabled } : undefined);
    if (nextState !== undefined) acc.accessibilityState = nextState;
  }
  if (acc.hitSlop === undefined && hitSlop !== undefined) {
    acc.hitSlop = hitSlop;
  }
  if (
    acc.accessibilityLabel !== undefined &&
    acc.accessibilityHint !== undefined &&
    acc.accessibilityState !== undefined &&
    acc.hitSlop !== undefined
  ) {
    return acc;
  }
  if (element.props.children !== undefined) {
    extractTriggerAccessibility(element.props.children, depth + 1, acc);
  }
  return acc;
}

const pressEvent = (id: string) =>
  ({ nativeEvent: { event: id } }) as Parameters<
    NonNullable<MenuComponentProps["onPressAction"]>
  >[0];

/**
 * A menu that hangs off its trigger, or on a phone a sheet. Both share the trigger and what is
 * open, so a foldable changes size without closing the menu or remounting what the trigger holds.
 */
export function AndroidAnchoredMenu(props: AndroidAnchoredMenuProps) {
  const phone = useAndroidPhone();
  const { scale, menuWidth: desiredMenuWidth, menuItemHeight } = useAndroidControlSizing();
  // A sheet that is no longer open stays until it has left the screen.
  const [menu, setMenu] = useState<{
    readonly open: boolean;
    readonly keyboardWasVisible: boolean;
  } | null>(null);
  const [path, setPath] = useState<readonly MenuAction[]>([]);
  const [anchor, setAnchor] = useState<WindowFrame | null>(null);
  const [overlay, setOverlay] = useState<WindowFrame | null>(null);
  const windowHinge = use(WindowHingeContext);
  const anchorRef = useRef<ViewInstance>(null);
  const overlayRef = useRef<ViewInstance>(null);

  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const popupMenu = phone ? null : menu;
  const inWindow = menu?.keyboardWasVisible === true;
  const close = () => setMenu((current) => (phone && current ? { ...current, open: false } : null));
  if (
    popupMenu &&
    // The in-window menu is pinned to the trigger's spot above the keyboard, which is stale once it hides.
    (!popupMenu.open || (popupMenu.keyboardWasVisible && !keyboardVisible))
  ) {
    setMenu(null);
  }
  if (!popupMenu && (anchor || overlay)) {
    setAnchor(null);
    setOverlay(null);
  }

  const open = () => {
    setPath([]);
    setMenu({ open: true, keyboardWasVisible: keyboardVisible });
  };
  const back = () => setPath((current) => current.slice(0, -1));

  const measure = () => {
    // Kept from the first time, so keyboard and screen reflows cannot flip the menu's direction.
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setAnchor((current) => current ?? { x, y, width, height });
    });
    overlayRef.current?.measureInWindow((x, y, width, height) => {
      setOverlay({ x, y, width, height });
    });
  };

  // Only a menu in the page needs this; a window of its own hears back itself.
  useHardwareBack(menu?.open === true && inWindow, () => {
    if (path.length > 0) back();
    else close();
    return true;
  });

  const parent = path[path.length - 1] ?? null;
  const levelActions = (parent?.subactions ?? props.actions).filter(
    (action) => !(action.attributes?.hidden ?? false),
  );

  const local =
    anchor === null || overlay === null
      ? null
      : {
          x: anchor.x - overlay.x,
          y: anchor.y - overlay.y,
          width: anchor.width,
          height: anchor.height,
        };
  const { left, width: menuWidth } =
    local === null || overlay === null
      ? { left: 0, width: desiredMenuWidth }
      : deriveMenuHorizontalPlacement({
          anchorX: local.x,
          anchorWidth: local.width,
          overlayWidth: overlay.width,
          desiredWidth: desiredMenuWidth,
          margin: SCREEN_MARGIN,
          hinge: windowHinge && { x: windowHinge.x - overlay.x, width: windowHinge.width },
        });
  const verticalPlacement =
    local === null || overlay === null
      ? null
      : deriveMenuVerticalPlacement({
          anchorY: local.y,
          anchorHeight: local.height,
          overlayHeight: overlay.height,
          // This in-window menu preserves keyboard focus; subtract the IME area so its items remain tappable.
          keyboardInset: keyboardVisible ? keyboardHeight : 0,
          gap: ANCHOR_GAP,
          margin: SCREEN_MARGIN,
          minHeight: 2 * menuItemHeight + 14 * scale,
        });

  const onPressItem = (action: MenuAction) => {
    if (action.subactions?.length) {
      setPath((current) => [...current, action]);
      return;
    }
    close();
    if (action.id !== undefined) props.onPressAction?.(pressEvent(action.id));
  };

  // The native popup is hosted on the trigger, so Compose re-places it whenever the trigger moves,
  // as a composer does when the keyboard rises or hides just after opening.
  const nativePopup =
    local === null || inWindow ? null : (
      <MenuPopup
        // Compose aligns to the trigger's start if it fits; hinge-safe triggers keep menus on their side.
        anchor={{
          x: windowHinge ? left - local.x : 0,
          y: 0,
          width: windowHinge ? menuWidth : local.width,
          height: local.height,
        }}
        menuWidth={menuWidth}
        actions={levelActions}
        title={props.title}
        parent={parent}
        onPress={onPressItem}
        onBack={back}
        onClose={close}
      />
    );

  return (
    <>
      <MenuTrigger menu={props} onOpen={open} anchorRef={anchorRef} popup={nativePopup} />
      {phone && menu ? (
        <PhoneMenu
          open={menu.open}
          inPage={inWindow}
          title={props.title}
          actions={props.actions}
          parent={parent}
          onBack={back}
          onClose={close}
          onClosed={() => setMenu(null)}
          onPress={onPressItem}
        />
      ) : null}
      {popupMenu === null ? null : (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            className="absolute inset-0"
            onLayout={measure}
          >
            <Pressable accessible={false} className="absolute inset-0" onPress={close} />
            {local === null || !inWindow ? null : (
              <View
                // No entering animation: it freezes this frame before the Compose host reports its size.
                className="absolute overflow-hidden bg-card-alt shadow-md"
                style={{
                  left,
                  width: menuWidth,
                  borderRadius: 4 * scale,
                  ...verticalPlacement,
                }}
              >
                {/* Compose DropdownMenu takes focus; in-window editor menus preserve the keyboard. */}

                {/* The first item tap must act while the keyboard is open. */}
                <ScrollView
                  contentContainerStyle={{ paddingVertical: 7 * scale }}
                  bounces={false}
                  keyboardShouldPersistTaps="always"
                  showsVerticalScrollIndicator={false}
                >
                  <MenuPopup
                    inline
                    anchor={local}
                    menuWidth={menuWidth}
                    actions={levelActions}
                    title={props.title}
                    parent={parent}
                    onPress={onPressItem}
                    onBack={back}
                    onClose={close}
                  />
                </ScrollView>
              </View>
            )}
          </View>
        </OverlayPortal>
      )}
    </>
  );
}

function MenuTrigger(props: {
  readonly menu: AndroidAnchoredMenuProps;
  readonly onOpen: () => void;
  readonly anchorRef: RefObject<ViewInstance | null>;
  /** Drawn inside the trigger, so it moves along. */
  readonly popup?: ReactNode;
}) {
  const { anchorRef, menu, onOpen, popup } = props;
  const triggerAccessibility =
    typeof menu.children === "function" ? {} : extractTriggerAccessibility(menu.children);
  const triggerLabel =
    menu.accessibilityLabel ?? triggerAccessibility.accessibilityLabel ?? menu.title;
  const triggerHint = menu.accessibilityHint ?? triggerAccessibility.accessibilityHint;
  const triggerState = menu.accessibilityState ?? triggerAccessibility.accessibilityState;
  const triggerHitSlop = menu.hitSlop ?? triggerAccessibility.hitSlop;

  return typeof menu.children === "function" ? (
    <View ref={anchorRef} collapsable={false} className={menu.className} style={menu.style}>
      {menu.children(onOpen)}
      {popup}
    </View>
  ) : (
    <Pressable
      ref={anchorRef}
      accessibilityRole="button"
      accessibilityLabel={triggerLabel}
      accessibilityHint={triggerHint}
      accessibilityState={triggerState}
      hitSlop={triggerHitSlop}
      className={menu.className}
      collapsable={false}
      style={menu.style}
      onPress={onOpen}
    >
      <View
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        {stripTriggerAccessibility(menu.children)}
      </View>
      {popup}
    </Pressable>
  );
}
