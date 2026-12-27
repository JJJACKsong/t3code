import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import type { ReactElement, ReactNode } from "react";
import type { ColorValue } from "react-native";

export type NativeStackHeaderIcon = NonNullable<
  Extract<NativeStackHeaderItem, { type: "button" }>["icon"]
>;
export type NativeStackHeaderAxisBehavior = Extract<
  NativeStackHeaderItem,
  { type: "button" }
>["axisBehavior"];
export type NativeStackHeaderVisibilityPriority = Extract<
  NativeStackHeaderItem,
  { type: "button" }
>["visibilityPriority"];

export interface NativeHeaderToolbarRootProps {
  readonly placement?: "left" | "right" | "bottom";
  readonly children?: ReactNode;
}

export interface NativeHeaderToolbarButtonProps {
  readonly accessibilityLabel?: string;
  readonly axisBehavior?: NativeStackHeaderAxisBehavior;
  readonly disabled?: boolean;
  readonly icon?: string | Extract<NativeStackHeaderIcon, { type: "image" }>;
  readonly label?: string;
  readonly onPress?: () => void;
  readonly separateBackground?: boolean;
  readonly tintColor?: ColorValue;
  readonly variant?: "plain" | "done" | "prominent";
  readonly identifier?: string;
  readonly visibilityPriority?: NativeStackHeaderVisibilityPriority;
}

export interface NativeHeaderToolbarMenuProps {
  readonly accessibilityLabel?: string;
  readonly axisBehavior?: NativeStackHeaderAxisBehavior;
  readonly children?: ReactNode;
  readonly disabled?: boolean;
  readonly icon?: string;
  readonly identifier?: string;
  readonly inline?: boolean;
  readonly separateBackground?: boolean;
  readonly tintColor?: ColorValue;
  readonly title?: string;
  readonly variant?: "plain" | "done" | "prominent";
}

export interface NativeHeaderToolbarMenuActionProps {
  readonly children?: ReactNode;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly discoverabilityLabel?: string;
  readonly icon?: string;
  readonly isOn?: boolean;
  readonly onPress?: () => void;
  readonly subtitle?: string;
}

export interface NativeHeaderToolbarCustomProps {
  readonly children: ReactElement;
}

export interface NativeHeaderToolbarLabelProps {
  readonly children?: ReactNode;
}

export interface NativeHeaderToolbarSpacerProps {
  readonly flexible?: boolean;
  readonly sharesBackground?: boolean;
  readonly width?: number;
}
