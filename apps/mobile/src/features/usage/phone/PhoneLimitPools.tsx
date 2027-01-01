import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { nameProviderAccount } from "@t3tools/client-runtime/state/provider-instance-display";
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
import { StyleSheet, View } from "react-native";

import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { ProviderIcon } from "../../../components/ProviderIcon";
import { SymbolView } from "../../../components/ui/AppSymbol";
import type { MessageResolver } from "../../../i18n/messages";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { usageLimitsShowUsedAtom } from "../../../state/preferences";
import { providerAccountName } from "../limitAccountName";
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

function shortWindowLabel(pool: LimitPoolWindow, name: string, resolve: MessageResolver) {
  const minutes = pool.members[0]?.window.windowDurationMins;
  if (pool.kind === "session" && name === "Session" && minutes && minutes % 60 === 0) {
    const hours = minutes / 60;
    return resolve(
      msg`${plural({ hours }, { one: part`This hour`, other: part`These ${{ hours }} hours` })}`,
    );
  }
  if (pool.kind === "weekly" && name === "Weekly") return resolve(msg("This week"));
  return name;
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

export interface PhoneLimitGroupWindow {
  readonly key: string;
  readonly window: LimitPoolWindow;
  readonly title: string;
  readonly accessibilityTitle: string;
  readonly description: string | undefined;
}

export interface PhoneLimitGroup {
  readonly key: string;
  readonly driver: LimitPool["driver"];
  readonly title: string;
  readonly subtitle: string | null;
  readonly iconUrl: string | undefined;
  readonly credits: number;
  readonly windows: readonly PhoneLimitGroupWindow[];
}

export function buildPhoneLimitGroups(
  pools: readonly LimitPool[],
  resolve: MessageResolver,
): readonly PhoneLimitGroup[] {
  return pools.map((pool) => {
    const single = pool.accounts.length === 1 ? pool.accounts[0] : undefined;
    const providerLabel = providerClients.get(pool.driver)?.label ?? pool.driver;
    const named = single ? providerAccountName(single, resolve) : null;
    const who = named ? named.name : nameProviderAccount(pool.driver, undefined).name;
    const accountLabel = named?.account ?? null;
    const plan = single?.plan?.trim() || null;
    const subtitleParts = [
      accountLabel && accountLabel !== providerLabel ? accountLabel : null,
      plan && plan !== providerLabel && plan !== accountLabel ? plan : null,
    ].filter((part): part is string => Boolean(part));
    const iconUrl = pool.accounts.find((account) => account.iconUrl)?.iconUrl;
    const credits = single?.limits.resetCredits?.availableCount ?? 0;
    const windows = displayLimitWindows(pool).map((window) => {
      const details =
        pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, resolve) : undefined;
      const rawName = details?.label ?? window.label;
      return {
        key: `${pool.driver}:${window.kind}:${window.id}`,
        window,
        title: details?.label === null ? providerLabel : shortWindowLabel(window, rawName, resolve),
        accessibilityTitle:
          details?.label === null ? who : stretchOf(who, window, rawName, resolve),
        description: details?.description,
      };
    });
    return {
      key: pool.driver,
      driver: pool.driver,
      title: providerLabel,
      subtitle: subtitleParts.length > 0 ? subtitleParts.join(" · ") : null,
      iconUrl,
      credits,
      windows,
    };
  });
}

/** What each subscription has left, grouped into one compact card per provider. */
export function PhoneLimitPools(props: {
  readonly pools: readonly LimitPool[];
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const m = useMessages();
  const navigation = useNavigation();
  const groups = buildPhoneLimitGroups(props.pools, m);
  return (
    <View style={{ gap: 8 }}>
      {groups.map((group) => (
        <ProviderLimitCard
          key={group.key}
          group={group}
          now={props.now}
          onOpen={(opened, window) =>
            navigation.navigate("SettingsUsageAccount", {
              accountKey: opened.key,
              windowId: window.id,
              windowKind: window.kind,
              environmentIds: props.environmentIds,
            })
          }
        />
      ))}
    </View>
  );
}

function ProviderLimitCard(props: {
  readonly group: PhoneLimitGroup;
  readonly now: number;
  readonly onOpen: (account: LimitAccount, window: LimitPoolWindow) => void;
}) {
  const colors = usePhoneColors();
  const { group, now, onOpen } = props;
  const dividerColor = themeColorWithAlpha(colors.text, 0.08);
  return (
    <View
      testID={`phone-limit-card-${group.driver}`}
      style={{
        backgroundColor: colors.card,
        borderRadius: 20,
        paddingHorizontal: 14,
        paddingTop: 10,
        paddingBottom: 6,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 7,
          minHeight: 24,
          marginBottom: 4,
        }}
      >
        <ProviderIcon
          provider={group.driver}
          iconUrl={group.iconUrl}
          size={18}
          color={colors.text}
        />
        <View
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: 6 }}
        >
          <PhoneText size={13.5} weight="bold" color={colors.text} numberOfLines={1}>
            {group.title}
          </PhoneText>
          {group.subtitle ? (
            <PhoneText
              size={11.5}
              color={colors.textMuted}
              numberOfLines={1}
              style={{ flexShrink: 1 }}
            >
              {group.subtitle}
            </PhoneText>
          ) : null}
        </View>
        <Credits count={group.credits} color={colors.text} />
      </View>
      <View>
        {group.windows.map((entry, index) => {
          const previous = index > 0 ? group.windows[index - 1] : undefined;
          const isLow = runsLow(entry.window.remainingPercent);
          const prevLow = previous ? runsLow(previous.window.remainingPercent) : false;
          const showDivider = index > 0 && !isLow && !prevLow;
          return (
            <View
              key={entry.key}
              style={
                showDivider
                  ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: dividerColor }
                  : undefined
              }
            >
              <LimitWindowRow
                pool={entry.window}
                title={entry.title}
                accessibilityTitle={entry.accessibilityTitle}
                description={entry.description}
                now={now}
                onOpen={(account) => onOpen(account, entry.window)}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
}

function CompactProgressBar(props: {
  readonly fraction: number;
  readonly paceFraction: number | null;
  readonly color: string;
  readonly restColor: string;
  readonly tickColor: string;
}) {
  const clamped = Math.max(0, Math.min(1, props.fraction));
  const paceClamped =
    props.paceFraction === null ? null : Math.max(0.01, Math.min(0.99, props.paceFraction));
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      style={{
        height: 5,
        borderRadius: 999,
        overflow: "hidden",
        backgroundColor: props.restColor,
        justifyContent: "center",
      }}
    >
      <View
        style={{
          height: "100%",
          width: `${clamped * 100}%`,
          borderRadius: 999,
          backgroundColor: props.color,
        }}
      />
      {paceClamped !== null ? (
        <View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: `${paceClamped * 100}%`,
            width: 2,
            marginLeft: -1,
            backgroundColor: props.tickColor,
          }}
        />
      ) : null}
    </View>
  );
}

function LimitWindowRow(props: {
  readonly pool: LimitPoolWindow;
  readonly title: string;
  readonly accessibilityTitle: string;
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
  const paceShown = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed) / 100;
  const credits = single?.account.limits.resetCredits?.availableCount ?? 0;
  const metaLine = [sentence, pace].filter(Boolean).join(" · ");

  const content = (
    <View style={{ alignSelf: "stretch", gap: 4 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "baseline",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <PhoneText size={13} weight="semibold" color={color} numberOfLines={1} style={{ flex: 1 }}>
          {props.title}
        </PhoneText>
        <PhoneText
          size={13.5}
          weight="bold"
          color={color}
          style={{ fontVariant: ["tabular-nums"] }}
        >
          {amount}
        </PhoneText>
      </View>
      <CompactProgressBar
        fraction={shown / 100}
        paceFraction={paceShown}
        color={low ? colors.onTertiary : colors.primary}
        restColor={low ? themeColorWithAlpha(colors.onTertiary, 0.25) : colors.raised}
        tickColor={themeColorWithAlpha(color, 0.55)}
      />
      {metaLine ? (
        <PhoneText size={11} lineHeight={1.25} color={muted} numberOfLines={1}>
          {metaLine}
        </PhoneText>
      ) : null}
      {props.description ? (
        <PhoneText size={11} lineHeight={1.25} color={muted} numberOfLines={1}>
          {props.description}
        </PhoneText>
      ) : null}
    </View>
  );

  if (single) {
    return (
      <PressMorph
        testID={`phone-limit-window-${pool.id}`}
        backgroundColor={low ? colors.tertiary : "transparent"}
        radius={12}
        pressedRadius={8}
        onPress={() => props.onOpen(single.account)}
        accessibilityLabel={[
          props.accessibilityTitle,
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
        style={{
          marginHorizontal: -6,
          marginVertical: low ? 3 : 0,
        }}
        contentStyle={{
          minHeight: 44,
          paddingHorizontal: 10,
          paddingVertical: 6,
        }}
      >
        {content}
      </PressMorph>
    );
  }
  return (
    <View
      testID={`phone-limit-window-${pool.id}`}
      style={{
        backgroundColor: low ? colors.tertiary : "transparent",
        borderRadius: 12,
        marginHorizontal: -6,
        marginVertical: low ? 3 : 0,
        paddingHorizontal: 10,
        paddingVertical: 6,
      }}
    >
      <View accessible>{content}</View>
      <View style={{ marginTop: 6, gap: 3 }}>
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
  const title = providerAccountName(account, m);
  const name = title.account ?? title.name;
  return (
    <PressMorph
      backgroundColor={themeColorWithAlpha(props.color, 0.07)}
      radius={10}
      pressedRadius={7}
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
      contentStyle={{ minHeight: 38, paddingHorizontal: 10, paddingVertical: 4 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "stretch" }}>
        <ProviderIcon
          provider={account.driver}
          iconUrl={account.iconUrl}
          size={16}
          color={props.color}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <PhoneText size={12.5} weight="semibold" numberOfLines={1} color={props.color}>
            {name}
          </PhoneText>
          {props.sentence ? (
            <PhoneText size={11} lineHeight={1.2} color={props.mutedColor} numberOfLines={1}>
              {props.sentence}
            </PhoneText>
          ) : null}
        </View>
        <Credits count={props.credits} color={props.color} />
        <PhoneText
          size={12.5}
          weight="bold"
          color={props.color}
          style={{ fontVariant: ["tabular-nums"] }}
        >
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
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <SymbolView name="ticket" size={12} tintColor={props.color} />
      <PhoneText size={12} weight="bold" color={props.color}>
        {props.count}
      </PhoneText>
    </View>
  );
}
