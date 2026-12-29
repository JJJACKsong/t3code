import { useState, type ComponentProps } from "react";
import { Modal } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PhoneSheetLayer } from "./PhoneSheet";

/** A `PhoneSheet` in a window of its own, for a place that does not reach the edges of the page. */
export function PhoneSheetWindow(
  props: ComponentProps<typeof PhoneSheetLayer> & {
    /** Where the system's back leads, when that is not out of the sheet. */
    readonly onBack?: () => void;
  },
) {
  const [mounted, setMounted] = useState(props.open);
  if (props.open && !mounted) setMounted(true);
  if (!mounted) return null;
  return (
    <Modal
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={props.onBack ?? props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <PhoneSheetLayer
            {...props}
            onClosed={() => {
              setMounted(false);
              props.onClosed?.();
            }}
          />
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}
