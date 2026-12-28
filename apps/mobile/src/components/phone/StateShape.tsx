import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { CLEAR_SHAPE, shapePath, WAITING_SHAPE } from "./expressiveShapes";
import { usePhoneColors } from "./phoneTheme";

const EMPTY_PATH = shapePath(CLEAR_SHAPE, CLEAR_SHAPE, 1);
const ERROR_PATH = shapePath(WAITING_SHAPE, WAITING_SHAPE, 1);

/** The shape over an empty page or a failure. */
export function StateShape(props: {
  readonly size: number;
  readonly error: boolean;
  readonly icon?: AppSymbolName | undefined;
}) {
  const colors = usePhoneColors();
  const { error, size } = props;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
    >
      <Svg
        width={size}
        height={size}
        viewBox="-60 -60 120 120"
        style={{ position: "absolute", left: 0, top: 0 }}
      >
        <Path d={error ? ERROR_PATH : EMPTY_PATH} fill={error ? colors.tertiary : colors.accent} />
      </Svg>
      <SymbolView
        name={props.icon ?? (error ? "exclamationmark.triangle" : "checkmark")}
        size={Math.round(size * 0.36)}
        type="monochrome"
        tintColor={error ? colors.onTertiary : colors.onAccent}
      />
    </View>
  );
}
