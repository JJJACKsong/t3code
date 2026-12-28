import type { ReactNode } from "react";
import type { ViewProps } from "react-native";
import { View } from "react-native";

import { cn } from "../../lib/cn";
import { useAndroidPhone } from "../layout/useAndroidPhone";

/** One block of a task's page. */
export function TaskboardCard(props: {
  readonly testID?: string;
  readonly className: string;
  readonly tone?: "plain" | "strong" | "warning";
  readonly onLayout?: ViewProps["onLayout"];
  readonly children: ReactNode;
}) {
  const phone = useAndroidPhone();
  const { tone = "plain" } = props;
  return (
    <View
      testID={props.testID}
      onLayout={props.onLayout}
      className={cn(
        phone
          ? "rounded-[22px] bg-grouped-card p-4"
          : cn(
              "rounded-xl border bg-card p-3.5",
              tone === "warning"
                ? "border-warning-border"
                : tone === "strong"
                  ? "border-border"
                  : "border-border-subtle",
            ),
        props.className,
      )}
    >
      {props.children}
    </View>
  );
}
