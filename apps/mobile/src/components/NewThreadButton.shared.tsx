import { T, useGT } from "gt-react-native";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";

import { cn } from "../lib/cn";
import { AppText } from "./ui/AppText";
import { SymbolView } from "./ui/AppSymbol";

export function NewThreadButton(props: {
  readonly onPress: () => void;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityLabel={gt`New thread`}
      accessibilityRole="button"
      onPress={props.onPress}
      className={cn(
        "h-[56px] flex-row items-center justify-center gap-[8px] rounded-[16px] bg-primary px-[16px] shadow-lg active:opacity-70",
        props.className,
      )}
      style={props.style}
    >
      <SymbolView
        name="square.and.pencil"
        size={24}
        tintColorClassName="accent-primary-foreground"
        type="monochrome"
      />
      <AppText className="text-[16px] font-t3-medium text-primary-foreground">
        <T>New thread</T>
      </AppText>
    </Pressable>
  );
}
