import { useIsFocused, useNavigation } from "@react-navigation/native";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import { useEnvironments } from "../../../state/environments";
import { openSettings } from "../../settings/settings-navigation";
import type { BoardVisitProps } from "../boardVisit";
import type { TaskboardParams } from "../taskboard-mobile";
import { PhoneTaskboard } from "./PhoneTaskboard";

const NOBODY: ReadonlySet<EnvironmentId> = new Set();

/** The board as a page of its own, opened for a machine or for one task. */
export function PhoneTaskboardScreen({
  visit,
  onVisit,
  ...params
}: TaskboardParams & BoardVisitProps) {
  const visible = useIsFocused();
  const navigation = useNavigation();
  const { environments } = useEnvironments();
  const asked = params.targetEnvironmentId ?? params.environmentId;
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(
    asked === undefined ? null : EnvironmentId.make(asked),
  );
  return (
    <PhoneTaskboard
      visible={visible}
      visit={visit}
      onVisit={onVisit}
      environments={environments.map((item) => ({
        environmentId: item.environmentId,
        label: item.label,
        offline: item.connection.phase !== "connected",
      }))}
      environmentId={environmentId}
      attentionEnvironmentIds={NOBODY}
      onEnvironmentChange={setEnvironmentId}
      asked={
        params.taskId === undefined
          ? null
          : {
              environmentId: asked === undefined ? null : EnvironmentId.make(asked),
              taskId: params.taskId,
            }
      }
      {...(navigation.canGoBack() ? { onBack: () => navigation.goBack() } : {})}
      onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
    />
  );
}
