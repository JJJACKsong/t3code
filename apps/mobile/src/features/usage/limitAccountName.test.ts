import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import type { MessageResolver } from "../../i18n/messages";
import { providerAccountName } from "./limitAccountName";

const account = (
  driver: string,
  instanceId: string,
  displayName: string | null,
  email?: string,
): LimitAccount => ({
  key: instanceId,
  driver: ProviderDriverKind.make(driver),
  displayName,
  namedBy: {
    environmentId: EnvironmentId.make("env"),
    instanceId: ProviderInstanceId.make(instanceId),
  },
  email,
  plan: undefined,
  accentColor: undefined,
  environments: [],
  sourceLabel: null,
  redeem: null,
  limits: { checkedAt: "2026-01-01T00:00:00.000Z", windows: [] },
});

describe("providerAccountName", () => {
  it("puts the provider first and the account's own name after it", () => {
    const name = (...args: Parameters<typeof account>) =>
      providerAccountName(account(...args), ((message) => message) as MessageResolver).name;
    // The server fills in the provider's name for an instance nobody named.
    expect(name("cursor", "cursor_second", "Grok Build")).toBe("Grok Build · Cursor Second");
    expect(name("cursor", "cursor", "Grok Build")).toBe("Grok Build");
    expect(name("codex", "codex_a", "Work")).toBe("Codex · Work");
    expect(name("codex", "codex", null, "ada@example.com")).toBe("Codex · AE");
  });
});
