import { expect, it } from "vite-plus/test";

import { groupSettings } from "./settingsGroups";

it("keeps every row, also one no group knows", () => {
  const rows = [
    "Workflows",
    "SettingsArchive",
    "SettingsTools",
    "SettingsAccess",
    "SettingsKeyboard",
    "SettingsAppearance",
    "SettingsWorktrees",
    "notifications:device",
    "machine:b",
    "machine:a",
  ].map((id) => ({ id, label: id }));
  const ids = Object.fromEntries(
    Object.entries(groupSettings(rows)).map(([group, members]) => [
      group,
      members.map((row) => row.id),
    ]),
  );
  expect(ids).toEqual({
    machines: ["machine:b", "machine:a", "SettingsAccess"],
    phone: ["SettingsAppearance", "notifications:device", "SettingsKeyboard"],
    agents: ["SettingsTools"],
    code: ["SettingsWorktrees"],
    other: ["Workflows", "SettingsArchive"],
  });
});
