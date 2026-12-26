import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation, useIsFocused } from "@react-navigation/native";
import {
  createMachineMonitorAtom,
  idleMachines,
  machineCopy as copy,
  machineView,
  trend,
  trendFields,
  type MachineRow,
} from "@t3tools/client-runtime/machine-monitor";
import { File, Paths } from "expo-file-system";
import { useMessages } from "gt-react-native";
import { useContext, useState, useSyncExternalStore } from "react";
import { View, AppState, Pressable } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { useHomeListOptions } from "../home/home-list-options";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { SettingsScreen } from "../settings/components/SettingsScreen";

const file = () => new File(Paths.cache, "machine-load-v1.json");
const machines = createMachineMonitorAtom(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
  environmentCatalog.catalogValueAtom,
  {
    read: async () => (file().exists ? file().text() : null),
    save: async (text) => {
      file().write(text);
    },
  },
);
function subscribe(listener: () => void) {
  const sub = AppState.addEventListener("change", listener);
  return () => sub.remove();
}
export function MachinesScreen() {
  const focused = useIsFocused();
  const active = useSyncExternalStore(subscribe, () => AppState.currentState === "active");
  const rows = useAtomValue(focused && active ? machines : idleMachines);
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const projects = useProjects();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const selectDetail = useSelectWorkspaceDetail();
  const { setSelectedEnvironmentId, setSelectedProjectKey } = useHomeListOptions(
    new Set(rows.map((row) => row.id)),
  );
  return (
    <SettingsScreen title={m(copy.title)}>
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-3 px-4 pb-12 pt-3"
      >
        <Action title={m(copy.refresh)} onPress={() => registry.refresh(machines)} />
        {rows.length === 0 ? <Text className="text-foreground-muted">{m(copy.empty)}</Text> : null}
        {rows.map((row) => {
          const project = projects.find((p) => p.environmentId === row.id && p.archivedAt == null);
          const direct = row.direct?.connected;
          return (
            <Card key={row.id} row={row}>
              {direct ? (
                <Action
                  title={m(copy.open)}
                  onPress={() => {
                    setSelectedProjectKey(null);
                    setSelectedEnvironmentId(row.id);
                    selectTab("threads");
                  }}
                />
              ) : null}
              {direct || row.status === "online" ? (
                <Action
                  title={m(copy.board)}
                  onPress={() =>
                    navigation.navigate("Taskboard", {
                      environmentId: row.source?.id ?? row.id,
                      ...(!direct ? { targetEnvironmentId: row.id } : {}),
                    })
                  }
                />
              ) : null}
              {project && direct ? (
                <Action
                  title={m(copy.create)}
                  onPress={() =>
                    selectDetail({
                      name: "Thread",
                      params: {
                        draft: {
                          requestId: uuidv4(),
                          environmentId: row.id,
                          projectId: project.id,
                          title: project.title,
                        },
                      },
                    })
                  }
                />
              ) : null}
            </Card>
          );
        })}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
function Action({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-11 justify-center rounded-lg bg-card px-3 active:opacity-60"
    >
      <Text className="text-sm font-t3-medium text-primary">{title}</Text>
    </Pressable>
  );
}
function Card({ row, children }: { row: MachineRow; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [window, setWindow] = useState<30 | 1440>(30);
  const m = useMessages();
  const view = machineView(row, m);
  const points = window === 30 ? row.sample?.recent : row.sample?.day;
  return (
    <View className="gap-3 rounded-2xl bg-card p-4">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        className="gap-2"
      >
        <View className="flex-row items-center justify-between gap-2">
          <Text className="flex-1 font-t3-bold text-foreground">{row.label}</Text>
          <Text className={view.warning && !view.stale ? "text-warning" : "text-foreground-muted"}>
            {view.status} {open ? "⌃" : "⌄"}
          </Text>
        </View>
        {view.via ? (
          <Text className="text-xs text-foreground-muted">
            {m(copy.via)} {view.via}
          </Text>
        ) : null}
        <View className={view.stale ? "flex-row flex-wrap opacity-50" : "flex-row flex-wrap"}>
          {view.metrics.map((metric) => (
            <View key={metric.label} className="w-1/2 py-1">
              <Text className="text-xs text-foreground-muted">{metric.label}</Text>
              <Text className="text-sm tabular-nums text-foreground">{metric.value}</Text>
            </View>
          ))}
        </View>
        {view.timestamp ? (
          <Text className="text-xs text-foreground-muted">
            {m(copy.sample)} {view.timestamp}
          </Text>
        ) : null}
      </Pressable>
      {open ? (
        <View className="gap-2 border-t border-border-subtle pt-2">
          <Text className="text-sm text-foreground">{view.platform}</Text>
          {points?.length ? (
            <>
              <View className="flex-row">
                {([30, 1440] as const).map((n) => (
                  <Action
                    key={n}
                    title={(window === n ? "✓ " : "") + m(n === 30 ? copy.recent : copy.day)}
                    onPress={() => setWindow(n)}
                  />
                ))}
              </View>
              {trendFields(points).map((field) => (
                <View key={field} className="flex-row items-center">
                  <Text className="w-24 text-xs text-foreground-muted">
                    {m(copy[field === "busyTurns" ? "turns" : field])}
                  </Text>
                  <View className="flex-1 flex-row items-end gap-px" style={{ height: 24 }}>
                    {trend(points, window, field).map(({ slot, ratio: n }) => (
                      <View
                        key={slot}
                        className="flex-1 bg-primary"
                        style={{ height: n == null ? 0 : Math.max(1, n * 24) }}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </>
          ) : null}
          {view.details.map(([label, value]) => (
            <View key={label} className="flex-row flex-wrap justify-between gap-1">
              <Text className="text-sm text-foreground-muted">{label}</Text>
              <Text className="text-sm text-foreground">{value}</Text>
            </View>
          ))}
          <View className="flex-row flex-wrap">{children}</View>
        </View>
      ) : null}
    </View>
  );
}
