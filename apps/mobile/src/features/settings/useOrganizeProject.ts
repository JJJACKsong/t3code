import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

/** Pins or archives a project on each machine that has it. */
export function useOrganizeProject() {
  const gt = useGT();
  const m = useMessages();
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "project update",
    reportFailure: true,
  });
  const [isOrganizing, setIsOrganizing] = useState(false);
  // One machine at a time, stopping at the first failure, as web does.
  const organize = async (
    members: ReadonlyArray<EnvironmentProject>,
    input: { readonly pinned?: boolean; readonly archived?: boolean },
  ) => {
    setIsOrganizing(true);
    for (const member of members) {
      if (!readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope)) {
        Dialog.alert(gt`Failed to update project`, gt`This connection can no longer change it.`);
        break;
      }
      const result = await updateProject({
        environmentId: member.environmentId,
        input: { projectId: member.id, ...input },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            gt`Failed to update "${{ project: member.title }}"`,
            error instanceof Error
              ? (errorDisplayMessage(error, m) ?? error.message)
              : gt`An error occurred.`,
          );
        }
        break;
      }
    }
    setIsOrganizing(false);
  };
  return { isOrganizing, organize };
}
