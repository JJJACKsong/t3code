import { providerClients } from "@t3tools/client-runtime/provider-clients";
import {
  nameProviderAccount,
  resolveProviderInstanceDisplayName,
} from "@t3tools/client-runtime/state/provider-instance-display";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg({ context: "fallback account name" })`Account`)
  );
}

/** The name the rest of the app gives this account: its provider, then the account's own name. */
export function providerAccountName(account: LimitAccount, resolve: MessageResolver) {
  const { displayName, driver, namedBy } = account;
  return nameProviderAccount(
    driver,
    displayName && namedBy
      ? resolveProviderInstanceDisplayName({ driver, displayName, instanceId: namedBy.instanceId })
      : accountName(account, resolve),
  );
}

export function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}
