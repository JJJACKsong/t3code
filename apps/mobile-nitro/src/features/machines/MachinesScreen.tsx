import { useAtomValue } from "@effect/atom-react";
import {
  createMachineMonitorAtom,
  idleMachines,
  machineCopy as copy,
  machineView,
  trend,
  trendFields,
  type MachineRow,
} from "@t3tools/client-runtime/machine-monitor";
import { createTaskboardEnvironmentAtoms } from "@t3tools/client-runtime/taskboard";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-i18n";
import { useNavigation, type StackNavigationProp } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";
import { useState, useSyncExternalStore } from "react";
import { environmentCatalog } from "../../state/environmentCatalog.ts";
import { connectionAtomRuntime } from "../../connection/runtime.ts";
import { useMessages } from "../../i18n/messages.ts";
import { openNewChatWithDraft } from "../../navigation/rootNavigation.ts";
import { currentAppState, onAppStateChange } from "../../platform/deviceSignals.ts";
import { t3Platform } from "../../platform/native.ts";
import type { SettingsRoutes } from "../../routes.ts";
import { environmentPresentations } from "../../state/environments.ts";
import { beginNewChat, selectNewChatProject } from "../../state/newChat.ts";
import { savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentProjects } from "../../state/threads.ts";
import { NavigationBar } from "../../ui/NavigationBar.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";

const key = "machine-load-v1.json";
const machines = createMachineMonitorAtom(
  connectionAtomRuntime,
  environmentPresentations.presentationsAtom,
  environmentCatalog.catalogValueAtom,
  {
    read: async () => (await t3Platform().readCacheFile(key)) ?? null,
    save: async (data) => {
      await t3Platform().writeCacheFile(key, data);
    },
  },
);
const board = createTaskboardEnvironmentAtoms(connectionAtomRuntime);

export function MachinesScreen() {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<SettingsRoutes>>();
  const focused = useSyncExternalStore(
    (listener) => {
      const focus = navigation.addListener("focus", listener);
      const blur = navigation.addListener("blur", listener);
      const active = onAppStateChange(listener);
      return () => {
        focus();
        blur();
        active();
      };
    },
    () => navigation.isFocused() && currentAppState() === "active",
  );
  const rows = useAtomValue(focused ? machines : idleMachines);
  const projects = useAtomValue(environmentProjects.projectsAtom);
  return (
    <View layout={{ flex: 1 }}>
      <NavigationBar
        itemStyle="standard"
        actions={{
          items: [{ id: "refresh", title: m(copy.refresh), systemImage: "arrow.clockwise" }],
          onSelect: () => appAtomRegistry.refresh(machines),
        }}
      />
      <ScrollPage
        paddingTop={16}
        paddingHorizontal={16}
        paddingBottom={24}
        background={theme.screen}
      >
        {rows.length === 0 ? <Text color={theme.secondary}>{m(copy.empty)}</Text> : null}
        {rows.map((row) => {
          const project = projects.find((p) => p.environmentId === row.id && p.archivedAt == null);
          return (
            <MachineCard
              key={row.id}
              row={row}
              onOpen={() => {
                void savePreferences({
                  threadListFilters: { environmentId: row.id, projectKey: null },
                });
                navigation.push("Environment", { environmentId: row.id });
              }}
              onCreate={
                project
                  ? () => {
                      beginNewChat();
                      selectNewChatProject(row.id, project.id);
                      openNewChatWithDraft();
                    }
                  : null
              }
            />
          );
        })}
      </ScrollPage>
    </View>
  );
}
function Action({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} layout={{ paddingVertical: 12, paddingHorizontal: 6 }}>
      <Text color={theme.primary} fontSize={14}>
        {title}
      </Text>
    </Pressable>
  );
}
function MachineCard({
  row,
  onOpen,
  onCreate,
}: {
  row: MachineRow;
  onOpen: () => void;
  onCreate: (() => void) | null;
}) {
  const [open, setOpen] = useState(false);
  const [showBoard, setBoard] = useState(false);
  const [window, setWindow] = useState<30 | 1440>(30);
  const m = useMessages();
  const theme = useTheme();
  const view = machineView(row, m);
  const points = window === 30 ? row.sample?.recent : row.sample?.day;
  const direct = row.direct?.connected;
  return (
    <View
      layout={{ gap: 10, padding: 14, marginBottom: 12 }}
      style={{ cornerRadius: 18, background: theme.groupedCard }}
    >
      <Pressable onPress={() => setOpen(!open)} layout={{ gap: 8 }}>
        <View layout={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text fontWeight="bold" color={theme.foreground} layout={{ flex: 1 }}>
            {row.label}
          </Text>
          <Text
            fontSize={13}
            color={view.stale ? theme.secondary : view.warning ? theme.warning : theme.online}
          >
            {view.status} {open ? "⌃" : "⌄"}
          </Text>
        </View>
        {view.via ? (
          <Text color={theme.secondary} fontSize={12}>
            {m(copy.via)} {view.via}
          </Text>
        ) : null}
        {view.metrics.map((metric) => (
          <View
            key={metric.label}
            layout={{ flexDirection: "row", justifyContent: "space-between" }}
          >
            <Text color={theme.secondary} fontSize={13}>
              {metric.label}
            </Text>
            <Text color={view.stale ? theme.secondary : theme.foreground} fontSize={14}>
              {metric.value}
            </Text>
          </View>
        ))}
        {view.timestamp ? (
          <Text color={theme.secondary} fontSize={12}>
            {m(copy.sample)} {view.timestamp}
          </Text>
        ) : null}
      </Pressable>
      {open ? (
        <View layout={{ gap: 8 }}>
          {view.platform ? (
            <Text fontSize={13} color={theme.secondary}>
              {view.platform}
            </Text>
          ) : null}
          {points?.length ? (
            <>
              <View layout={{ flexDirection: "row", gap: 12 }}>
                {([30, 1440] as const).map((n) => (
                  <Action
                    key={n}
                    title={(window === n ? "✓ " : "") + m(n === 30 ? copy.recent : copy.day)}
                    onPress={() => setWindow(n)}
                  />
                ))}
              </View>
              {trendFields(points).map((field) => (
                <View key={field} layout={{ flexDirection: "row", alignItems: "center" }}>
                  <Text layout={{ width: 96 }} fontSize={12} color={theme.secondary}>
                    {m(copy[field === "busyTurns" ? "turns" : field])}
                  </Text>
                  <View
                    layout={{
                      flex: 1,
                      flexDirection: "row",
                      alignItems: "flex-end",
                      height: 22,
                      gap: 1,
                    }}
                  >
                    {trend(points, window, field, 36).map(({ slot, ratio: n }) => (
                      <View
                        key={slot}
                        layout={{ flex: 1, height: n == null ? 0 : Math.max(1, n * 22) }}
                        style={{ background: theme.primary }}
                      />
                    ))}
                  </View>
                </View>
              ))}
            </>
          ) : null}
          {view.details.map(([label, value]) => (
            <View
              key={label}
              layout={{
                flexDirection: "row",
                justifyContent: "space-between",
                gap: 6,
                flexWrap: "wrap",
              }}
            >
              <Text fontSize={13} color={theme.secondary}>
                {label}
              </Text>
              <Text fontSize={13} color={theme.foreground}>
                {value}
              </Text>
            </View>
          ))}
          <View layout={{ flexDirection: "row", flexWrap: "wrap" }}>
            {direct ? <Action title={m(copy.open)} onPress={onOpen} /> : null}
            {direct || row.status === "online" ? (
              <Action title={m(copy.board)} onPress={() => setBoard(!showBoard)} />
            ) : null}
            {direct && onCreate ? <Action title={m(copy.create)} onPress={onCreate} /> : null}
          </View>
          {showBoard && (direct || row.status === "online") ? <MachineBoard row={row} /> : null}
        </View>
      ) : null}
    </View>
  );
}

function MachineBoard({ row }: { row: MachineRow }) {
  const m = useMessages();
  const theme = useTheme();
  const query = useAtomValue(
    row.direct?.connected
      ? board.snapshot(row.id)
      : board.list({
          environmentId: row.source?.id ?? row.id,
          input: { targetEnvironmentId: row.id },
        }),
  );
  if (!AsyncResult.isSuccess(query))
    return (
      <Text color={theme.secondary}>
        {query._tag === "Failure" ? m(msg("Taskboard unavailable")) : m(msg("Loading"))}
      </Text>
    );
  const tasks = query.value.tasks.filter((task) => task.status !== "done");
  return (
    <View layout={{ gap: 6 }}>
      <Text fontWeight="bold" color={theme.foreground}>
        {m(copy.board)} ({String(tasks.length)})
      </Text>
      {tasks.map((task) => (
        <Text key={task.id} fontSize={14} color={theme.foreground}>
          {task.status === "doing"
            ? m(msg("In progress"))
            : task.status === "parked"
              ? m(msg("Parked"))
              : m(msg("To do"))}{" "}
          #{String(task.id)} {task.title}
        </Text>
      ))}
    </View>
  );
}
