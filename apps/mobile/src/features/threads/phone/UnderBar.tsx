import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";

import { usePhoneColors } from "../../../components/phone/phoneTheme";

const UnderBarContext = createContext<((content: ReactNode) => void) | null>(null);

const GAP = 8;

/** The body of a page, with a place right under its title bar that lies over what scrolls there. */
export function UnderBarHost(props: {
  readonly top?: number;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}) {
  const [content, setContent] = useState<ReactNode>(null);
  return (
    <UnderBarContext value={setContent}>
      <View className="flex-1" onLayout={props.onLayout}>
        {props.children}
        {content === null ? null : (
          <View
            pointerEvents="box-none"
            style={{
              position: "absolute",
              zIndex: 20,
              top: (props.top ?? 0) + GAP,
              left: 12,
              right: 12,
            }}
          >
            {content}
          </View>
        )}
      </View>
    </UnderBarContext>
  );
}

/** Shows its children under the title bar of the page, where they take no room from anything. */
export function UnderBar(props: { readonly children: ReactNode }) {
  const colors = usePhoneColors();
  const show = use(UnderBarContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- React Native has no createPortal, so the host draws the content after each commit
  useEffect(() => {
    show?.(
      <View
        style={{
          borderRadius: 26,
          paddingHorizontal: 6,
          backgroundColor: colors.card,
          boxShadow: colors.shadow,
        }}
      >
        {props.children}
      </View>,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the host when this goes
  useEffect(() => () => show?.(null), [show]);
  return null;
}
