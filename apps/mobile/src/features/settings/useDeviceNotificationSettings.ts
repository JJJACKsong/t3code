import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  reportAtomCommandResult,
  settleAsyncResult,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useAuth } from "@clerk/expo";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Notifications from "expo-notifications";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import { Linking, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { runtime } from "../../lib/runtime";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { supportsAgentAwarenessPush } from "../agent-awareness/capabilities";
import { requestAgentNotificationPermission } from "../agent-awareness/notificationPermissions";
import {
  agentAwarenessNotificationsReady,
  refreshAgentAwarenessRegistration,
  subscribeAgentAwarenessRegistrationStatus,
  updateAgentAwarenessRegistrationPreferences,
} from "../agent-awareness/remoteRegistration";
import { openAccount } from "../layout/account-presentation";
import { resolveAgentAwarenessPlatformPresentation } from "./SettingsRouteScreen.logic";

type NotificationStatus = "checking" | "enabled" | "disabled" | "unsupported";

const notificationStatusAtom = makePermissionStatusAtom<NotificationStatus>({
  label: "mobile:notification-permission",
  initial: "checking",
  read: async () => {
    if (Platform.OS !== "ios" && Platform.OS !== "android") return "unsupported";
    const result = await settlePromise(() => Notifications.getPermissionsAsync());
    if (result._tag === "Failure") {
      reportAtomCommandResult(result, { label: "notification permission refresh" });
      return "disabled";
    }
    return result.value.granted ? "enabled" : "disabled";
  },
});

function useNotificationsReady(): boolean {
  return useSyncExternalStore(
    subscribeAgentAwarenessRegistrationStatus,
    agentAwarenessNotificationsReady,
    () => false,
  );
}

/** Whether this device rings, and for what. Only for builds with a cloud config. */
export function useDeviceNotificationSettings() {
  const gt = useGT();
  const m = useMessages();
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const notificationStatus = useAtomValue(notificationStatusAtom);
  const setNotificationStatus = useAtomSet(notificationStatusAtom);
  const notificationsReady = useNotificationsReady();
  const agentAwarenessPushAvailable = supportsAgentAwarenessPush();
  const agentAwarenessPlatform = resolveAgentAwarenessPlatformPresentation(Platform.OS, m);
  const agentAwarenessSubtitle =
    Platform.OS === "android" && !agentAwarenessPushAvailable
      ? gt`Install a newer app build to enable notifications`
      : agentAwarenessPlatform.subtitle;
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const [savingOnlyWhenNeeded, setSavingOnlyWhenNeeded] = useState(false);
  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const notificationsOnlyWhenNeeded =
    AsyncResult.isSuccess(preferencesResult) &&
    preferencesResult.value.notificationsOnlyWhenNeeded === true;

  const requestNotifications = async () => {
    const result = await settleAsyncResult(() =>
      runtime.runPromiseExit(
        requestAgentNotificationPermission.pipe(
          Effect.tap((permission) =>
            permission.type === "granted" ? refreshAgentAwarenessRegistration() : Effect.void,
          ),
        ),
      ),
    );
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt`Notifications unavailable`,
          error instanceof Error
            ? (errorDisplayMessage(error, m) ?? error.message)
            : gt`Could not request notification permission.`,
        );
      }
      return;
    }
    if (result.value.type === "granted") {
      setNotificationStatus("enabled");
      if (!agentAwarenessNotificationsReady()) {
        Dialog.alert(
          gt`Couldn't finish enabling notifications`,
          gt`Notification access was granted, but this device could not be registered with ${{ product: "T3 Connect" }}. Notifications will start once registration succeeds.`,
        );
      }
      return;
    }
    if (result.value.type === "unsupported") {
      setNotificationStatus("unsupported");
      Dialog.alert(
        gt`Notifications unavailable`,
        gt`Agent notifications are unavailable on this platform.`,
      );
      return;
    }
    setNotificationStatus("disabled");
    if (result.value.canAskAgain) {
      Dialog.alert(gt`Notifications disabled`, gt`Notifications were not enabled.`);
      return;
    }
    Dialog.alert(
      gt`Notifications disabled`,
      gt`Notifications were denied for this app. Open Settings to enable them.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const handleOnlyWhenNeededChange = async (value: boolean) => {
    setSavingOnlyWhenNeeded(true);
    const saved = await savePreferences({ notificationsOnlyWhenNeeded: value });
    if (saved._tag === "Success") {
      const registered = await runtime.runPromiseExit(
        updateAgentAwarenessRegistrationPreferences({ notificationsOnlyWhenNeeded: value }),
      );
      if (Exit.isFailure(registered) && !Cause.hasInterruptsOnly(registered.cause)) {
        Dialog.alert(
          gt`Couldn't update notifications`,
          gt`Your choice is saved, but this device could not reach ${{ product: "T3 Connect" }}. It will apply the next time you open the app.`,
        );
      }
    }
    setSavingOnlyWhenNeeded(false);
  };

  const promptSignIn = () => {
    Dialog.alert(
      gt`Sign in to ${{ product: "T3 Connect" }}`,
      gt`Live Activity updates require ${{ product: "T3 Connect" }} so relay can deliver updates to this device.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Continue`,
          onPress: openAccount,
        },
      ],
    );
  };

  const handleDeviceNotificationsChange = (enabled: boolean) => {
    if (enabled) {
      if (!isSignedIn) {
        promptSignIn();
        return;
      }
      void requestNotifications();
      return;
    }

    Dialog.alert(
      gt`Disable notifications`,
      gt`Open system Settings to disable notifications for ${{ product: "T3 Code" }}.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        { text: gt`Open Settings`, onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const unavailable = !agentAwarenessPlatform.supported || !agentAwarenessPushAvailable;
  return {
    agentAwarenessPlatform,
    agentAwarenessPushAvailable,
    agentAwarenessSubtitle,
    promptSignIn,
    setStatus: setNotificationStatus,
    device: {
      disabled:
        unavailable || notificationStatus === "checking" || notificationStatus === "unsupported",
      value: agentAwarenessPushAvailable && notificationStatus === "enabled" && notificationsReady,
      onChange: handleDeviceNotificationsChange,
    },
    onlyWhenNeeded: {
      disabled: unavailable || !preferencesReady || savingOnlyWhenNeeded,
      value: notificationsOnlyWhenNeeded,
      onChange: (value: boolean) => void handleOnlyWhenNeededChange(value),
    },
  };
}
