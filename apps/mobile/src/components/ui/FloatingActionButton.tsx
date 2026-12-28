import { Pressable } from "react-native";
import type { FloatingActionButtonProps } from "./FloatingActionButton.types";
import { AppText } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { cn } from "../../lib/cn";

export function FloatingActionButton(props: FloatingActionButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className={cn(
        "min-h-14 min-w-14 flex-row items-center justify-center gap-2 rounded-2xl bg-primary px-4",
        props.className,
      )}
      style={props.style}
    >
      <SymbolView name={props.icon} size={24} tintColorClassName="accent-primary-foreground" />
      <AppText textRole="footnote" className="text-primary-foreground">
        {props.label}
      </AppText>
    </Pressable>
  );
}
