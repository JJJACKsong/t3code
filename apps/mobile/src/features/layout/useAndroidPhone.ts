import { useSyncExternalStore } from "react";
import { Dimensions, Platform } from "react-native";

import { isPhoneScreen } from "../../lib/layout";

// A foldable changes its screen size as it opens and closes, without a restart.
const subscribe = (onChange: () => void) => {
  const subscription = Dimensions.addEventListener("change", onChange);
  return () => subscription.remove();
};
const read = () => isPhoneScreen(Dimensions.get("screen"));

/** Whether the screen is a phone's, a closed foldable included; never a tablet's narrow window. */
export function usePhoneScreen(): boolean {
  return useSyncExternalStore(subscribe, read);
}

/** `usePhoneScreen`, for code that iOS runs too. */
export function useAndroidPhone(): boolean {
  return usePhoneScreen() && Platform.OS === "android";
}
