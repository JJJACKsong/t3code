import type { PressableProps } from "react-native";

export interface SegmentedControlProps<Value extends number | string> {
  readonly options: readonly {
    readonly value: Value;
    readonly label: string;
    readonly accessibilityLabel?: string;
    /** A count after the label; name what it counts in `accessibilityLabel`. */
    readonly badge?: { readonly label: string; readonly tone: "muted" | "attention" };
  }[];
  readonly selected: Value;
  readonly onSelect: (value: Value) => void;
  /** Compact uses a 32-point capsule; default uses 36 points on iOS and 40 on Android. */
  readonly size?: "default" | "compact";
  readonly variant?: "standalone" | "card";
  readonly role?: "tab" | "button";
  /** Extends each segment's touch target past the capsule. Ignored by the native iOS control. */
  readonly hitSlop?: PressableProps["hitSlop"];
  readonly className?: string;
}
