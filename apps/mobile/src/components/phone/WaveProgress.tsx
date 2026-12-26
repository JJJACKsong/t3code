import { useState } from "react";
import { View } from "react-native";
import Svg, { Line, Path } from "react-native-svg";

import { wavePath } from "./expressiveShapes";
import { usePhoneColors } from "./phoneTheme";

const HEIGHT = 14;
const STROKE = 4;
const GAP = 8;

/** How far something got: a wave up to there, a line for the rest. It stands still. */
export function WaveProgress(props: { readonly fraction: number; readonly color?: string }) {
  const colors = usePhoneColors();
  const [width, setWidth] = useState(0);
  const end = STROKE + (width - 2 * STROKE) * props.fraction;
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
      style={{ height: HEIGHT }}
    >
      {width > 0 ? (
        <Svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
          {props.fraction > 0 ? (
            <Path
              d={wavePath(0, end + 2)}
              fill="none"
              stroke={props.color ?? colors.primary}
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {end + GAP < width - STROKE ? (
            <Line
              x1={props.fraction > 0 ? end + GAP : STROKE}
              x2={width - STROKE}
              y1={HEIGHT / 2}
              y2={HEIGHT / 2}
              stroke={colors.raised}
              strokeWidth={STROKE}
              strokeLinecap="round"
            />
          ) : null}
        </Svg>
      ) : null}
    </View>
  );
}
