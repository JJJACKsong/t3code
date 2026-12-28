import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { SymbolView, type AppSymbolName } from "../ui/AppSymbol";
import { lobedShape, shapePath } from "./expressiveShapes";
import { usePhoneColors } from "./phoneTheme";
import { shapeColors } from "./workspaceLook";

const pathOf = (lobes: number, amount: number) => {
  const shape = lobedShape(lobes, amount);
  return shapePath(shape, shape, 1);
};
const PATHS = {
  good: pathOf(8, 0.09),
  bad: pathOf(4, 0.07),
  yours: pathOf(6, 0.09),
  done: pathOf(9, 0.08),
  calm: pathOf(0, 0),
};
const GREEN = 145;
const RED = 25;

export type StandingTone = keyof typeof PATHS;

/** How something stands, told by its shape and sign as well as its color. */
export function StandingShape(props: {
  readonly tone: StandingTone;
  readonly icon: AppSymbolName;
  readonly size: number;
}) {
  const { size, tone } = props;
  const colors = usePhoneColors();
  const dark = useAppearancePreferences().themeAppearance === "dark";
  const look =
    tone === "good"
      ? shapeColors(GREEN, dark)
      : tone === "bad"
        ? shapeColors(RED, dark)
        : tone === "yours"
          ? { fill: colors.tertiary, text: colors.onTertiary }
          : tone === "done"
            ? { fill: colors.accent, text: colors.onAccent }
            : { fill: colors.raised, text: colors.textMuted };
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
        <Path d={PATHS[tone]} fill={look.fill} />
      </Svg>
      <SymbolView
        name={props.icon}
        size={Math.round(size * 0.42)}
        type="monochrome"
        tintColor={look.text}
      />
    </View>
  );
}
