import { useFormattingLocale } from "../../i18n/formattingLocale";
import { PhoneSmallButton } from "../../components/phone/PhoneSmallButton";
import { PhoneSegments } from "../../components/phone/PhoneSegments";
import { EmptyState } from "../../components/ui/EmptyState";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useAndroidPhone } from "../layout/useAndroidPhone";
import { cn } from "../../lib/cn";
import { machineCache } from "../../state/machineCache";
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
import { useGT, useMessages } from "gt-react-native";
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

const WINDOWS = [30, 1440] as const;

const machines = createMachineMonitorAtom(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
  environmentCatalog.catalogValueAtom,
  machineCache,
);
function subscribe(listener: () => void) {
  const sub = AppState.addEventListener("change", listener);
  return () => sub.remove();
}
export function MachinesScreen() {
  const focused = useIsFocused();
  const phone = useAndroidPhone();
  const active = useSyncExternalStore(subscribe, () => AppState.currentState === "active");
  const rows = useAtomValue(focused && active ? machines : idleMachines);
  const registry = useContext(RegistryContext);
  const m = useMessages();
  const gt = useGT();
  const projects = useProjects();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const selectDetail = useSelectWorkspaceDetail();
  const { setSelectedEnvironmentId, setSelectedProjectKey } = useHomeListOptions(
    new Set(rows?.map((row) => row.id)),
  );
  return (
    <SettingsScreen
      title={m(copy.title)}
      {...(phone
        ? {
            actions: [
              {
                accessibilityLabel: m(copy.refresh),
                icon: "arrow.clockwise" as const,
                onPress: () => registry.refresh(machines),
              },
            ],
          }
        : {})}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-3 px-4 pb-12 pt-3"
      >
        {phone ? null : (
          <Action title={m(copy.refresh)} onPress={() => registry.refresh(machines)} />
        )}
        {rows?.length === 0 ? (
          phone ? (
            <EmptyState
              variant="plain"
              title={m(copy.empty)}
              detail={gt`Once a machine is connected, its load shows up here.`}
            />
          ) : (
            <Text className="text-foreground-muted">{m(copy.empty)}</Text>
          )
        ) : null}
        {rows?.map((row) => {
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
  const phone = useAndroidPhone();
  if (phone) return <PhoneSmallButton label={title} onPress={onPress} />;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      className="min-h-11 justify-center rounded-lg bg-card px-3 active:opacity-60"
    >
      <Text className="text-sm font-t3-medium text-link">{title}</Text>
    </Pressable>
  );
}
function Card({ row, children }: { row: MachineRow; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [window, setWindow] = useState<30 | 1440>(30);
  const m = useMessages();
  const phone = useAndroidPhone();
  const view = machineView(row, m, useFormattingLocale());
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
          <Text
            className={
              view.warning && !view.stale
                ? phone
                  ? "text-danger-foreground"
                  : "text-warning"
                : "text-foreground-muted"
            }
          >
            {view.status} {phone ? null : open ? "⌃" : "⌄"}
          </Text>
          {phone ? (
            <SymbolView
              name={open ? "chevron.up" : "chevron.down"}
              size={13}
              tintColorClassName="accent-chevron"
            />
          ) : null}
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
              {phone ? (
                <PhoneSegments
                  variant="card"
                  size="compact"
                  options={WINDOWS.map((n) => ({
                    value: n,
                    label: m(n === 30 ? copy.recent : copy.day),
                  }))}
                  selected={window}
                  onSelect={setWindow}
                />
              ) : (
                <View className="flex-row">
                  {WINDOWS.map((n) => (
                    <Action
                      key={n}
                      title={(window === n ? "✓ " : "") + m(n === 30 ? copy.recent : copy.day)}
                      onPress={() => setWindow(n)}
                    />
                  ))}
                </View>
              )}
              {trendFields(points).map((field) => (
                <View key={field} className="flex-row items-center">
                  <Text className="w-24 text-xs text-foreground-muted">
                    {m(copy[field === "busyTurns" ? "turns" : field])}
                  </Text>
                  <View className="flex-1 flex-row items-end gap-px" style={{ height: 24 }}>
                    {trend(points, window, field).map(({ slot, ratio: n }) => (
                      <View
                        key={slot}
                        className={cn("flex-1 bg-primary", phone && "rounded-t-xs")}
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
          <View className={cn("flex-row flex-wrap", phone && "gap-x-2 gap-y-4 pt-1")}>
            {children}
          </View>
        </View>
      ) : null}
    </View>
  );
}
