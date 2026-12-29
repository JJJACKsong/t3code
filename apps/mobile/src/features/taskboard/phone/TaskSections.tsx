import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import Animated from "react-native-reanimated";

import { usePhoneMotion } from "../../../components/phone/motion";
import { SectionTitle } from "../../../components/phone/PhoneRow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PressMorph } from "../../../components/phone/PressMorph";
import { ROW_GAP, usePhoneColors } from "../../../components/phone/phoneTheme";
import { ShowMore } from "../../../components/phone/ShowMore";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { EmptyState } from "../../../components/ui/EmptyState";
import type { MergedTaskboard, TaskboardRow } from "../taskboard-mobile";
import { TaskRow } from "./TaskRow";

const PAGE_ROWS = 20;

/** Whether the groups at the end of the page are unfolded. */
export interface TaskFolds {
  readonly parked: boolean;
  readonly done: boolean;
}

type RowProps = Omit<Parameters<typeof TaskRow>[0], "row" | "first" | "last">;

/** What waits, what runs and what comes next; the rest folded up below. */
export function TaskSections(props: {
  readonly rows: MergedTaskboard;
  /** A search or a filter leaves rows out. */
  readonly narrowed: boolean;
  readonly folds: TaskFolds;
  /** Search forces folded sections open, so toggling them must not write preferences. */
  readonly foldsLocked?: boolean;
  readonly rowProps: (row: TaskboardRow) => RowProps;
  readonly onFold: (folds: TaskFolds) => void;
  readonly onClear: () => void;
  readonly onWrite: (() => void) | undefined;
}) {
  const gt = useGT();
  const { folds, foldsLocked = false, rows, rowProps } = props;
  const open = [
    { key: "attention", title: gt`Needs you`, rows: rows.attention },
    { key: "doing", title: gt`In progress`, rows: rows.doing },
    { key: "todo", title: gt`Not started`, rows: rows.todo },
  ].filter((section) => section.rows.length > 0);
  const nothing = open.length + rows.parked.length + rows.done.length === 0;
  return (
    <View>
      {nothing && props.narrowed ? (
        <EmptyState
          variant="plain"
          icon="magnifyingglass"
          title={gt`No matching tasks`}
          detail={gt`Try clearing the search query or repository filter.`}
          actionLabel={gt`Show all tasks`}
          onAction={props.onClear}
        />
      ) : open.length === 0 && !props.narrowed ? (
        <EmptyState
          variant={nothing ? "plain" : "card"}
          title={gt`No open tasks`}
          detail={gt`Write down what should happen, and hand it to an agent when it is time.`}
          {...(props.onWrite
            ? { actionLabel: gt`Write down a task`, onAction: props.onWrite }
            : {})}
        />
      ) : null}
      {open.map((section) => (
        <View key={section.key}>
          <SectionTitle>{section.title}</SectionTitle>
          <TaskRows rows={section.rows} rowProps={rowProps} />
        </View>
      ))}
      {rows.parked.length > 0 ? (
        <Fold
          title={gt({ context: "tasks that were put aside" })`Set aside`}
          count={rows.parked.length}
          open={folds.parked}
          disabled={foldsLocked}
          spaced
          onPress={() => {
            if (!foldsLocked) props.onFold({ ...folds, parked: !folds.parked });
          }}
        />
      ) : null}
      {folds.parked && rows.parked.length > 0 ? (
        <TaskRows rows={rows.parked} rowProps={rowProps} />
      ) : null}
      {rows.done.length > 0 ? (
        <Fold
          title={gt({ context: "tasks that are finished" })`Done`}
          count={rows.done.length}
          open={folds.done}
          disabled={foldsLocked}
          spaced={rows.parked.length === 0 || folds.parked}
          onPress={() => {
            if (!foldsLocked) props.onFold({ ...folds, done: !folds.done });
          }}
        />
      ) : null}
      {folds.done && rows.done.length > 0 ? (
        <TaskRows rows={rows.done} rowProps={rowProps} />
      ) : null}
    </View>
  );
}

function TaskRows(props: {
  readonly rows: ReadonlyArray<TaskboardRow>;
  readonly rowProps: (row: TaskboardRow) => RowProps;
}) {
  const { reflow } = usePhoneMotion();
  const [limit, setLimit] = useState(PAGE_ROWS);
  const rows = props.rows.slice(0, limit);
  const hidden = props.rows.length - rows.length;
  return (
    <>
      <Animated.View layout={reflow} style={{ gap: ROW_GAP }}>
        {rows.map((row, index) => (
          <TaskRow
            key={row.key}
            {...props.rowProps(row)}
            row={row}
            first={index === 0}
            last={index === rows.length - 1}
          />
        ))}
      </Animated.View>
      {hidden > 0 ? <ShowMore count={hidden} onPress={() => setLimit(limit + PAGE_ROWS)} /> : null}
    </>
  );
}

function Fold(props: {
  readonly title: string;
  readonly count: number;
  readonly open: boolean;
  readonly disabled: boolean;
  readonly spaced: boolean;
  readonly onPress: () => void;
}) {
  const { reflow } = usePhoneMotion();
  const colors = usePhoneColors();
  return (
    <Animated.View
      layout={reflow}
      style={{ marginTop: props.spaced ? 18 : 6, marginBottom: props.open ? 8 : 0 }}
    >
      <PressMorph
        backgroundColor={colors.card}
        radius={25}
        pressedRadius={14}
        disabled={props.disabled}
        accessibilityLabel={`${props.title}, ${props.count}`}
        accessibilityState={{ expanded: props.open }}
        onPress={props.onPress}
        contentStyle={{
          minHeight: 50,
          flexDirection: "row",
          gap: 10,
          paddingHorizontal: 18,
        }}
      >
        <PhoneText size={14} weight="semibold" color={colors.text} style={{ flex: 1 }}>
          {props.title}
        </PhoneText>
        <PhoneText size={14} weight="semibold" inControl color={colors.textMuted}>
          {String(props.count)}
        </PhoneText>
        <SymbolView
          name={props.open ? "chevron.up" : "chevron.down"}
          size={14}
          type="monochrome"
          tintColor={colors.textMuted}
        />
      </PressMorph>
    </Animated.View>
  );
}
