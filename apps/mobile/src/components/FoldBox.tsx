import type { ReactNode } from "react";
import { View } from "react-native";

/** Shows only the top of its children while folded. */
export function FoldBox(props: {
  /** How much stays in sight, or null to show everything. */
  readonly foldedTo: number | null;
  /** "scroll" clips without squeezing the children, so their full height can be measured. */
  readonly overflow?: "hidden" | "scroll";
  readonly children: ReactNode;
}) {
  return (
    // Unfolding would let Android flatten this view away. A view flattened right after it mounts
    // can be lost, and folding it again then crashes (react/react-native#60018, fixed in 0.89).
    <View
      collapsable={false}
      style={
        props.foldedTo === null
          ? undefined
          : { maxHeight: props.foldedTo, overflow: props.overflow ?? "hidden" }
      }
    >
      {props.children}
    </View>
  );
}
