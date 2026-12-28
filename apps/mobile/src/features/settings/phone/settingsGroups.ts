import type { SettingsSearchRow } from "../settings-search";

export type SettingsGroup = "machines" | "phone" | "agents" | "code" | "other";

const GROUPS = {
  machines: ["machine:", "SettingsEnvironments", "account", "SettingsAccess"],
  phone: [
    "SettingsAppearance",
    "notifications:",
    "SettingsNotifications",
    "SettingsThreadRows",
    "SettingsFollowUp",
    "SettingsVoice",
    "SettingsKeyboard",
    "SettingsNavigation",
    "SettingsLanguage",
    "SettingsOrganization",
  ],
  agents: [
    "SettingsProviderAccounts",
    "SettingsThreads",
    "SettingsScheduledTasks",
    "SettingsTools",
  ],
  code: ["SettingsProjectOverview", "SettingsEnvironmentSourceControl", "SettingsWorktrees"],
} satisfies Partial<Record<SettingsGroup, readonly string[]>>;

/** Every row in its group, in the group's order. One that no group names ends up in the last. */
export function groupSettings<Row extends SettingsSearchRow>(
  rows: readonly Row[],
): Record<SettingsGroup, readonly Row[]> {
  const placed = new Set<Row>();
  const pick = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const found = rows.filter(
        (row) => !placed.has(row) && (id.endsWith(":") ? row.id.startsWith(id) : row.id === id),
      );
      for (const row of found) placed.add(row);
      return found;
    });
  const groups = {
    machines: pick(GROUPS.machines),
    phone: pick(GROUPS.phone),
    agents: pick(GROUPS.agents),
    code: pick(GROUPS.code),
  };
  return { ...groups, other: rows.filter((row) => !placed.has(row)) };
}
