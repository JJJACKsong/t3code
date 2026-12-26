import { AppActivityIndicator } from "./AppActivityIndicator";
import { Column, Text as NativeText, RNHostView } from "@expo/ui/jetpack-compose";
import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { View } from "react-native";

import type { AppSymbolName } from "./AppSymbol";
import { NativeAppBar } from "./NativeAppBar.android";
import { IconButton } from "./IconButton";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { splitAndroidHeaderActions } from "./headerMenu.android";
import { useAndroidPhone } from "../../features/layout/useAndroidPhone";
import { PhoneBar } from "../phone/PhoneBar";
import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { useToolbarLayout } from "./useToolbarLayout";
import { useControlTheme } from "./useControlTheme";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

export interface AndroidHeaderAction {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly iconScale?: number;
  readonly overflowOnly?: boolean;
}

export function AndroidHeaderIconButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly iconScale?: number;
}) {
  const phone = useAndroidPhone();
  return (
    <IconButton
      {...props}
      {...(phone ? { variant: "tonal" } : { tintColorClassName: "accent-header-foreground" })}
    />
  );
}

interface AndroidScreenHeaderProps {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly subtitleStatus?: string | null;
  readonly subtitleAccent?: boolean;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: () => void;
  readonly embedded?: boolean;
  readonly hideBottomBorder?: boolean;
}

export function AndroidScreenHeader(props: AndroidScreenHeaderProps) {
  return useAndroidPhone() ? <PhoneScreenHeader {...props} /> : <MaterialScreenHeader {...props} />;
}

function HeaderActions(props: {
  readonly visible: ReadonlyArray<AndroidHeaderAction>;
  readonly overflow: ReadonlyArray<AndroidHeaderAction>;
}) {
  const gt = useGT();
  return (
    <>
      {props.visible.map((action) =>
        action.loading ? (
          <View
            key={action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            className="size-12 items-center justify-center"
          >
            <AppActivityIndicator colorClassName="accent-header-foreground" />
          </View>
        ) : (
          <AndroidHeaderIconButton
            key={action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            disabled={action.disabled}
            selected={action.selected}
            icon={action.icon}
            iconScale={action.iconScale}
            onPress={action.onPress}
          />
        ),
      )}
      {props.overflow.length > 0 ? (
        <AndroidAnchoredMenu
          actions={props.overflow.map((action, index) => ({
            id: String(index),
            title: action.accessibilityLabel,
            subtitle: action.subtitle,
            state: action.selected ? "on" : undefined,
            attributes: {
              disabled: Boolean(action.disabled),
              destructive: action.destructive,
            },
          }))}
          onPressAction={({ nativeEvent }) => props.overflow[Number(nativeEvent.event)]?.onPress()}
        >
          {(open) => (
            <AndroidHeaderIconButton
              accessibilityLabel={gt`More actions`}
              icon="ellipsis"
              onPress={open}
            />
          )}
        </AndroidAnchoredMenu>
      ) : null}
    </>
  );
}

function PhoneScreenHeader(props: AndroidScreenHeaderProps) {
  const gt = useGT();
  const inFormSheet = use(RoutedFormSheetContext);
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(props.actions ?? [], false);
  return (
    <PhoneBar
      inSheet={props.embedded === true || inFormSheet}
      title={props.title}
      titleContent={props.titleContent}
      subtitle={props.subtitle}
      subtitleStatus={props.subtitleStatus}
      subtitleAccent={props.subtitleAccent}
      leading={
        props.onBack || props.leading ? (
          <>
            {props.onBack ? (
              <AndroidHeaderIconButton
                accessibilityLabel={gt`Navigate up`}
                icon="chevron.left"
                onPress={props.onBack}
              />
            ) : null}
            {props.leading}
          </>
        ) : undefined
      }
      actions={
        <>
          <HeaderActions visible={visibleActions} overflow={overflowActions} />
          {props.trailing}
        </>
      }
    />
  );
}

function MaterialScreenHeader(props: AndroidScreenHeaderProps) {
  const gt = useGT();
  const { colors } = useControlTheme();
  const titleTypography = useScaledTextRole("title");
  const subtitleTypography = useScaledTextRole("label");
  const inFormSheet = use(RoutedFormSheetContext);
  const { paddingTop, paddingBottom } = useToolbarLayout(props.embedded || inFormSheet);
  const [headerWidth, setHeaderWidth] = useState(0);
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(
    props.actions ?? [],
    headerWidth >= 600,
  );

  return (
    <View
      onLayout={(event) => setHeaderWidth(event.nativeEvent.layout.width)}
      className="border-b border-header-border bg-header"
      style={{
        paddingTop,
        paddingBottom,
        borderBottomWidth: props.hideBottomBorder ? 0 : undefined,
      }}
    >
      {inFormSheet ? (
        <View
          pointerEvents="none"
          className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
        />
      ) : null}
      <NativeAppBar
        navigationIcon={
          props.onBack || props.leading ? (
            <View collapsable={false} className="flex-row items-center">
              {props.onBack ? (
                <IconButton
                  accessibilityLabel={gt`Navigate up`}
                  icon="arrow.left"
                  tintColorClassName="accent-header-foreground"
                  onPress={props.onBack}
                />
              ) : null}

              {props.leading}
            </View>
          ) : undefined
        }
        title={
          props.titleContent ? (
            <RNHostView matchContents={{ vertical: true }}>
              <View collapsable={false}>{props.titleContent}</View>
            </RNHostView>
          ) : !props.subtitle ? (
            <NativeText
              color={colors["--color-header-foreground"]}
              maxLines={1}
              overflow="ellipsis"
              style={titleTypography}
            >
              {props.title}
            </NativeText>
          ) : (
            <Column>
              <NativeText
                color={colors["--color-header-foreground"]}
                maxLines={1}
                overflow="ellipsis"
                style={titleTypography}
              >
                {props.title}
              </NativeText>
              {props.subtitle ? (
                <NativeText
                  color={
                    props.subtitleAccent
                      ? colors["--color-primary-text"]
                      : colors["--color-foreground-muted"]
                  }
                  maxLines={1}
                  overflow="ellipsis"
                  style={subtitleTypography}
                >
                  {props.subtitle}
                </NativeText>
              ) : null}
            </Column>
          )
        }
        actions={
          visibleActions.length > 0 || overflowActions.length > 0 || props.trailing ? (
            <View collapsable={false} className="flex-row items-center">
              <HeaderActions visible={visibleActions} overflow={overflowActions} />
              {props.trailing}
            </View>
          ) : undefined
        }
      />
    </View>
  );
}
