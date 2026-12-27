import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  displayLimitWindows,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  paceRemainingPercent,
  remainingPercent,
  resetCountdown,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { msg, part, plural, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { ProviderIcon } from "../../../components/ProviderIcon";
import { WaveProgress } from "../../../components/phone/WaveProgress";
import { SymbolView } from "../../../components/ui/AppSymbol";
import type { MessageResolver } from "../../../i18n/messages";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { usageLimitsShowUsedAtom } from "../../../state/preferences";
import { accountName } from "../limitAccountName";
import { runsLow } from "./runsLow";

const PACE = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

/** Names the stretch of time a limit covers; an agent's own name for a limit stays as it is. */
function stretchOf(who: string, pool: LimitPoolWindow, name: string, resolve: MessageResolver) {
  const minutes = pool.members[0]?.window.windowDurationMins;
  if (pool.kind === "session" && name === "Session" && minutes && minutes % 60 === 0) {
    const hours = minutes / 60;
    return resolve(
      msg`${plural({ hours }, { one: part`${{ who }}, this hour`, other: part`${{ who }}, these ${{ hours }} hours` })}`,
    );
  }
  if (pool.kind === "weekly" && name === "Weekly") return resolve(msg`${{ who }}, this week`);
  return resolve(msg({ context: "agent, then its limit" })`${{ who }}, ${{ name }}`);
}

function comesBack(
  window: ServerProviderUsageWindow,
  now: number,
  low: boolean,
  resolve: MessageResolver,
): string | null {
  const countdown = resetCountdown(window, now);
  if (countdown === null) return null;
  if (countdown.kind !== "in") return resolve(msg("Starts over any moment"));
  const duration = formatDuration(countdown.ms, resolve);
  return low
    ? resolve(msg`Starts over in ${{ duration }}, go easy until then`)
    : resolve(msg`Starts over in ${{ duration }}`);
}

/** What each subscription has left, a card for every limit. */
export function PhoneLimitPools(props: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  return (
    <View style={{ gap: 10 }}>
      {props.pools.flatMap((pool) => {
        const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
        const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
        const account = single && accountName(single, m);
        const who = account && account !== provider ? `${provider} · ${account}` : provider;
        return displayLimitWindows(pool).map((window) => {
          const details =
            pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
          return (
            <LimitCard
              key={`${pool.driver}:${window.kind}:${window.id}`}
              pool={window}
              driver={pool.driver}
              label={
                details?.label === null
                  ? who
                  : stretchOf(who, window, details?.label ?? window.label, m)
              }
              description={details?.description}
              now={props.now}
              onOpen={(opened) =>
                navigation.navigate("SettingsUsageAccount", {
                  accountKey: opened.key,
                  windowId: window.id,
                  windowKind: window.kind,
                  environmentIds: props.environmentIds,
                })
              }
            />
          );
        });
      })}
    </View>
  );
}

function LimitCard(props: {
  readonly pool: LimitPoolWindow;
  readonly driver: LimitPool["driver"];
  readonly label: string;
  readonly description: string | undefined;
  readonly now: number;
  readonly onOpen: (account: LimitAccount) => void;
}) {
  const { now, pool } = props;
  const gt = useGT();
  const m = useMessages();
  const colors = usePhoneColors();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom) === true;
  const low = runsLow(pool.remainingPercent);
  const color = low ? colors.onTertiary : colors.text;
  const muted = low ? colors.onTertiary : colors.textMuted;
  const single = pool.columns.length === 1 ? pool.members[0] : undefined;
  const shown = usageLimitDisplayPercent(pool.remainingPercent, showUsed);
  const amount = showUsed
    ? gt`${{ used: shown }}% used`
    : gt`${{ remaining: pool.remainingPercent }}% left`;
  const refill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const sentence = single
    ? comesBack(single.window, now, low, m)
    : refill
      ? gt`${{ percent: refill.restoresPercent }}% comes back in ${{ duration: formatDuration(refill.at - now, m) }}`
      : null;
  const pace = pool.pace && m(PACE[pool.pace]);
  const timeLeft = single ? paceRemainingPercent(single.window, now) : null;
  const credits = single?.account.limits.resetCredits?.availableCount ?? 0;
  const body = (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ProviderIcon
          provider={props.driver}
          iconUrl={pool.columns.find(({ account }) => account.iconUrl)?.account.iconUrl}
          size={24}
          color={color}
        />
        <PhoneText size={14} color={muted} style={{ flex: 1 }}>
          {props.label}
        </PhoneText>
        <Credits count={credits} color={color} />
      </View>
      <PhoneText size={34} lineHeight={1.1} weight="extrabold" color={color}>
        {amount}
      </PhoneText>
      <View style={{ marginTop: 14 }}>
        <WaveProgress
          height={20}
          fraction={shown / 100}
          color={low ? colors.onTertiary : colors.primary}
          restColor={low ? themeColorWithAlpha(colors.onTertiary, 0.25) : colors.raised}
        />
      </View>
      {[props.description, [sentence, pace].filter(Boolean).join(" · ")]
        .filter(Boolean)
        .map((line) => (
          <PhoneText key={line} size={14} color={muted} style={{ marginTop: 10 }}>
            {line}
          </PhoneText>
        ))}
    </>
  );
  const backgroundColor = low ? colors.tertiary : colors.card;
  if (single) {
    return (
      <PressMorph
        backgroundColor={backgroundColor}
        radius={28}
        pressedRadius={18}
        onPress={() => props.onOpen(single.account)}
        accessibilityLabel={[
          props.label,
          amount,
          props.description,
          timeLeft === null ? null : gt`${{ timeLeft }}% of the window left`,
          sentence,
          pace,
          credits > 0 ? creditsLabel(credits, m) : null,
        ]
          .filter(Boolean)
          .join(", ")}
        accessibilityHint={gt`Show account details`}
        contentStyle={{ paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20 }}
      >
        <View style={{ alignSelf: "stretch" }}>{body}</View>
      </PressMorph>
    );
  }
  return (
    <View
      style={{
        backgroundColor,
        borderRadius: 28,
        paddingHorizontal: 20,
        paddingTop: 18,
        paddingBottom: 14,
      }}
    >
      <View accessible>{body}</View>
      <View style={{ marginTop: 14, marginHorizontal: -8, gap: 3 }}>
        {pool.members.map(({ account, window }) => (
          <AccountLine
            key={account.key}
            account={account}
            amount={
              showUsed
                ? gt`${{ used: usageLimitDisplayPercent(remainingPercent(window), true) }}% used`
                : gt`${{ remaining: remainingPercent(window) }}% left`
            }
            sentence={comesBack(window, now, false, m)}
            credits={account.limits.resetCredits?.availableCount ?? 0}
            color={color}
            mutedColor={muted}
            onPress={() => props.onOpen(account)}
          />
        ))}
      </View>
    </View>
  );
}

function AccountLine(props: {
  readonly account: LimitAccount;
  readonly amount: string;
  readonly sentence: string | null;
  readonly credits: number;
  readonly color: string;
  readonly mutedColor: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { account } = props;
  const name = accountName(account, m);
  return (
    <PressMorph
      backgroundColor={themeColorWithAlpha(props.color, 0.07)}
      radius={16}
      pressedRadius={10}
      onPress={props.onPress}
      accessibilityLabel={[
        name,
        props.amount,
        props.sentence,
        props.credits > 0 ? creditsLabel(props.credits, m) : null,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityHint={gt`Show account details`}
      contentStyle={{ minHeight: 48, paddingHorizontal: 14, paddingVertical: 7 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, alignSelf: "stretch" }}>
        <ProviderIcon
          provider={account.driver}
          iconUrl={account.iconUrl}
          size={20}
          color={props.color}
        />
        <View style={{ flex: 1 }}>
          <PhoneText size={15} weight="semibold" numberOfLines={2} color={props.color}>
            {name}
          </PhoneText>
          {props.sentence ? (
            <PhoneText size={13} color={props.mutedColor}>
              {props.sentence}
            </PhoneText>
          ) : null}
        </View>
        <Credits count={props.credits} color={props.color} />
        <PhoneText size={15} weight="bold" color={props.color}>
          {props.amount}
        </PhoneText>
      </View>
    </PressMorph>
  );
}

const creditsLabel = (count: number, resolve: MessageResolver) =>
  resolve(
    msg`${plural({ count }, { one: part`${{ count }} reset credit banked`, other: part`${{ count }} reset credits banked` })}`,
  );

function Credits(props: { readonly count: number; readonly color: string }): ReactNode {
  if (props.count === 0) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <SymbolView name="ticket" size={14} tintColor={props.color} />
      <PhoneText size={14} weight="bold" color={props.color}>
        {props.count}
      </PhoneText>
    </View>
  );
}
