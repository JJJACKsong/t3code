import { useGT } from "gt-react-native";

import { SegmentedControl } from "../../components/ui/SegmentedControl";
import type { HomeView } from "./homeGroupFirstList";

const TOUCH_SLOP = { top: 4, bottom: 8 };

export function HomeViewTabs(props: {
  readonly view: HomeView;
  readonly attentionCount: number;
  readonly workspaceCount: number;
  readonly onViewChange: (view: HomeView) => void;
}) {
  const gt = useGT();
  return (
    <SegmentedControl<HomeView>
      className="min-w-0 flex-1"
      size="compact"
      role="tab"
      hitSlop={TOUCH_SLOP}
      selected={props.view}
      onSelect={props.onViewChange}
      options={[
        {
          value: "conversations",
          label: gt({ context: "home view tab, rooms and threads" })`Conversations`,
          ...(props.attentionCount > 0
            ? {
                accessibilityLabel: gt`Conversations, ${{ count: props.attentionCount }} waiting for you`,
                badge: {
                  label: props.attentionCount > 99 ? "99+" : String(props.attentionCount),
                  tone: "attention" as const,
                },
              }
            : {}),
        },
        {
          value: "workspaces",
          label: gt({ context: "home view tab, project folders" })`Workspaces`,
          accessibilityLabel: gt({
            context: "home view tab, project folders",
          })`Workspaces (${{ count: props.workspaceCount }})`,
          badge: { label: String(props.workspaceCount), tone: "muted" },
        },
      ]}
    />
  );
}
