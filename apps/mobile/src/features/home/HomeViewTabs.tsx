import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import type { HomeView } from "./homeGroupFirstList";

function HomeViewTab(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly badge?: number;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const badge = props.badge ?? 0;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "min-h-11 flex-1 flex-row items-center justify-center gap-2 border-b-2 px-2 active:opacity-70",
        props.selected ? "border-primary" : "border-transparent",
      )}
    >
      <View>
        <SymbolView
          name={props.icon}
          size={17}
          type="monochrome"
          tintColorClassName={props.selected ? "accent-primary" : "accent-foreground-muted"}
        />
        {badge > 0 ? (
          <View className="absolute -right-2.5 -top-1.5 min-w-4 items-center rounded-full bg-warning-foreground px-1">
            <AppText className="text-3xs font-t3-bold tabular-nums text-screen">
              {badge > 99 ? "99+" : badge}
            </AppText>
          </View>
        ) : null}
      </View>
      <AppText
        textRole="footnote"
        numberOfLines={1}
        className={cn(
          "shrink",
          badge > 0 && "ml-1.5",
          props.selected ? "font-t3-bold text-foreground" : "font-t3-medium text-foreground-muted",
        )}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}

export function HomeViewTabs(props: {
  readonly view: HomeView;
  readonly attentionCount: number;
  readonly workspaceCount: number;
  readonly onViewChange: (view: HomeView) => void;
}) {
  const gt = useGT();
  const conversations = gt({ context: "home view tab, rooms and threads" })`Conversations`;
  const workspaces = gt({
    context: "home view tab, project folders",
  })`Workspaces (${{ count: props.workspaceCount }})`;
  return (
    <View
      accessibilityRole="tablist"
      testID="home-view-tabs"
      className="mb-1.5 flex-row border-b border-border-subtle bg-screen px-2"
    >
      <HomeViewTab
        icon="bubble.left.and.bubble.right"
        label={conversations}
        accessibilityLabel={
          props.attentionCount > 0
            ? gt`Conversations, ${{ count: props.attentionCount }} waiting for you`
            : conversations
        }
        badge={props.attentionCount}
        selected={props.view === "conversations"}
        onPress={() => props.onViewChange("conversations")}
      />
      <HomeViewTab
        icon="folder.fill"
        label={workspaces}
        accessibilityLabel={workspaces}
        selected={props.view === "workspaces"}
        onPress={() => props.onViewChange("workspaces")}
      />
    </View>
  );
}
