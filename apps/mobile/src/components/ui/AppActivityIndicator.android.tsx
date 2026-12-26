import { NativeThemeHost } from "./NativeThemeHost.android";
import { LoadingIndicator } from "@expo/ui/jetpack-compose";
import { size as composeSize } from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useState } from "react";
import { StyleSheet, View, type ActivityIndicatorProps } from "react-native";
import { useResolveClassNames, withUniwind } from "uniwind";

import { useAndroidPhone } from "../../features/layout/useAndroidPhone";

function AndroidActivityIndicator({
  animating = true,
  color,
  colorClassName: _colorClassName,
  className: _className,
  hidesWhenStopped: _hidesWhenStopped,
  size = "small",
  style,
  ...viewProps
}: ActivityIndicatorProps) {
  const { color: primaryColor } = useResolveClassNames("text-primary");
  // Most waits on a phone end sooner; drawing nothing for them avoids a flash.
  const settled = useSettledWait(useAndroidPhone() ? 300 : 0);
  const diameter = typeof size === "number" ? size : size === "large" ? 48 : 20;

  return (
    <View
      accessible={animating}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: animating }}
      {...viewProps}
      style={[styles.container, style]}
    >
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        style={{ width: diameter, height: diameter }}
      >
        {animating && settled ? (
          <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ flex: 1 }}>
            <LoadingIndicator
              color={color ?? primaryColor}
              modifiers={[composeSize(diameter, diameter)]}
            />
          </NativeThemeHost>
        ) : null}
      </View>
    </View>
  );
}

function useSettledWait(delay: number) {
  const [settled, setSettled] = useState(delay === 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits on a timer before drawing the native indicator
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), delay);
    return () => clearTimeout(timer);
  }, [delay]);
  return settled;
}

export const AppActivityIndicator = withUniwind(AndroidActivityIndicator);

const styles = StyleSheet.create({
  container: { alignItems: "center", justifyContent: "center" },
});
