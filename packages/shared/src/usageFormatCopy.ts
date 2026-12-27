import type { UsageSource } from "@t3tools/contracts/usage";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { mSource, msg, plural, part } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  formatRelativeHourShort as formatRelativeHourShortWith,
  formatUsd,
  usageSourceMessages as usageSourceMessagesWith,
} from "./usageFormat.ts";
import type { CostQuality, UsageContractMismatch } from "./usageMerge.ts";

const CURSOR_NAME = PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")] ?? "Grok Build";

/** @public */
export function formatCacheSavings(quality: CostQuality, resolve: M, locale: string): string {
  if (quality.cacheSavingsStatus === "unavailable") return resolve(msg("Unavailable"));
  const amount = formatUsd(quality.cacheSavingsUsd, locale);
  return quality.cacheSavingsStatus === "partial" ? resolve(msg`${{ amount }} (partial)`) : amount;
}

/** Servers tell in English what kept them from reading a source. */
function sourceProblem(message: string, resolve: M): string {
  const history = /^Some (.+) history could not be read\.$/.exec(message);
  if (history) return resolve(msg`Some ${{ provider: history[1] }} history could not be read.`);
  const unread = /^(\d+) transcript path\(s\) could not be read; usage may be incomplete\.$/.exec(
    message,
  );
  if (unread) {
    return resolve(
      msg`${plural(
        { count: Number(unread[1]) },
        {
          one: part`${{ count: Number(unread[1]) }} transcript path could not be read; usage may be incomplete.`,
          other: part`${{ count: Number(unread[1]) }} transcript paths could not be read; usage may be incomplete.`,
        },
      )}`,
    );
  }
  switch (message) {
    case "Cursor account usage could not be read.":
      return resolve(msg`${{ provider: CURSOR_NAME }} account usage could not be read.`);
    case "Active transcript directory is missing; usage may be incomplete.":
      return resolve(msg("Active transcript directory is missing; usage may be incomplete."));
    default:
      return message;
  }
}

/** @public */
export function usageSourceMessages(
  sources: readonly UsageSource[],
  resolve: M = mSource,
): readonly string[] {
  const problem = (message: string) => sourceProblem(message, resolve);
  return usageSourceMessagesWith(sources, problem, (count) =>
    resolve(
      msg`${plural(
        { count },
        {
          one: part`${{ count }} malformed or inconsistent usage record was skipped; usage may be incomplete.`,
          other: part`${{ count }} malformed or inconsistent usage records were skipped; usage may be incomplete.`,
        },
      )}`,
    ),
  );
}

/** @public */
export function formatUsageContractMismatch(
  environmentLabel: string,
  mismatch: Pick<UsageContractMismatch, "direction">,
  resolve: M = mSource,
): string {
  return mismatch.direction === "serverBehind"
    ? resolve(
        msg`${{ environment: environmentLabel }} runs an older server version and is excluded from totals.`,
      )
    : resolve(
        msg`This client is older than the server on ${{ environment: environmentLabel }}; its usage is excluded from totals.`,
      );
}

/** @public */
export function formatRelativeHourShort(
  hourStart: string,
  relativeTo: string,
  timeZone?: string,
  hour12 = true,
  resolve: M = mSource,
  locale?: string,
): string {
  return formatRelativeHourShortWith(
    hourStart,
    relativeTo,
    timeZone,
    hour12,
    (hour, daysAgo) =>
      daysAgo === 0 ? resolve(msg`${{ hour }} today`) : resolve(msg`${{ hour }} yesterday`),
    locale,
  );
}
