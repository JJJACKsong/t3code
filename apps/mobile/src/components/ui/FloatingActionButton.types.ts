import type { StyleProp, ViewStyle } from "react-native";
import type { AppSymbolName } from "./AppSymbol";

export type FloatingActionButtonProps = {
  readonly onPress: () => void;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
};
