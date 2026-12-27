import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { providerCompacts } from "@t3tools/client-runtime/state/context-window";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isProviderNativeSubagentThread } from "@t3tools/contracts/orchestrationV2";
import { useGT, useMessages } from "gt-react-native";

import { PhoneButton } from "../../../components/phone/PhoneButton";
import * as Dialog from "../../../components/ui/Dialog";
import { useThreadShell } from "../../../state/entities";
import { environmentPresentations } from "../../../state/presentation";
import { queueThreadCommand } from "../../../state/queue-thread-command";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentScope } from "../../../state/session";

/** Compacts the thread's context once the user confirms, where its provider can do that at all. */
export function CompactContext(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const resolve = useMessages();
  const navigation = useNavigation();
  const { environmentId } = props.threadRef;
  const thread = useThreadShell(props.threadRef);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const connected =
    useAtomValue(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected";
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  if (
    thread === null ||
    thread.archivedAt !== null ||
    isProviderNativeSubagentThread(thread.source) ||
    !canOperate ||
    !providerCompacts(serverConfig?.providers, thread.modelSelection.instanceId)
  ) {
    return null;
  }
  const compact = async () => {
    const sent = await queueThreadCommand({
      thread,
      serverConfig,
      connected,
      text: "/compact",
      afterRun: true,
      resolve,
    }).catch(() => {
      Dialog.alert(gt`Could not compact the context`, gt`Try again.`);
      return null;
    });
    if (sent !== null && navigation.canGoBack()) navigation.goBack();
  };
  return (
    <PhoneButton
      size="compact"
      label={gt({
        context: "button, has the agent sum up its context to free room",
      })`Compact context`}
      onPress={() =>
        void Dialog.confirm({
          title: gt`Compact the context?`,
          message: gt`The agent sums up the conversation so far and works on from that summary. Details can get lost, and summing up uses tokens too.`,
          confirmText: gt({ context: "button, confirms compacting the context" })`Compact`,
          onConfirm: () => void compact(),
        })
      }
    />
  );
}
