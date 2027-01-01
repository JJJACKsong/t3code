import type { TaskboardEnvironmentOption } from "@t3tools/client-runtime/taskboard";
import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { PhoneChip } from "../../../components/phone/PhoneChip";
import { PhoneSheetWindow } from "../../../components/phone/PhoneSheetWindow";
import { PhoneText } from "../../../components/phone/PhoneText";
import { PhoneTextArea } from "../../../components/phone/PhoneTextArea";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { SheetAction, SheetError, SheetTitle } from "../../../components/phone/SheetAction";
import { SheetScroll } from "../../../components/phone/SheetList";
import type { NewTaskDraft } from "../boardVisit";
import type { newTaskTarget } from "../taskboard-mobile";

/** Writes a task down for later. The page keeps the draft, so closing the sheet loses nothing. */
export function NewTaskSheet(props: {
  readonly open: boolean;
  readonly draft: NewTaskDraft;
  /** The boards that take new tasks. */
  readonly boards: ReadonlyArray<TaskboardEnvironmentOption>;
  /** The one of them it goes to, and what keeps it from there now. */
  readonly target: ReturnType<typeof newTaskTarget>;
  readonly repos: ReadonlyArray<string>;
  readonly submitting: boolean;
  /** Locks draft editing during an in-flight submit in the same sheet session. */
  readonly locked?: boolean;
  readonly error: string | null;
  readonly onChange: (draft: NewTaskDraft) => void;
  readonly onSubmit: (board: TaskboardEnvironmentOption) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { boards, draft, target } = props;
  const locked = props.locked ?? props.submitting;
  const board = target?.board;
  const machine = board?.label ?? "";
  const title = gt`Write down a task`;
  return (
    <PhoneSheetWindow
      open={props.open}
      label={title}
      closesKeyboard
      onClose={props.onClose}
      header={<SheetTitle>{title}</SheetTitle>}
    >
      <PhoneTextArea
        autoFocus
        editable={!locked}
        value={draft.line}
        placeholder={gt`What is there to do?`}
        accessibilityLabel={gt`Task title`}
        onChangeText={(line) => {
          if (locked || line === draft.line) return;
          props.onChange({ ...draft, line });
        }}
      />
      <SheetScroll>
        <Choices label={gt`On which machine`}>
          {boards.map((item) => (
            <PhoneChip
              key={item.environmentId}
              label={item.label}
              selected={item.environmentId === board?.environmentId}
              disabled={locked}
              onPress={() => {
                if (locked || (item.environmentId === board?.environmentId && draft.repo === ""))
                  return;
                props.onChange({ ...draft, board: item, repo: "" });
              }}
            />
          ))}
        </Choices>
        {props.repos.length > 0 ? (
          <Choices label={gt`Repository`}>
            {props.repos.map((repo) => (
              <PhoneChip
                key={repo}
                label={repo}
                selected={repo === draft.repo}
                disabled={locked}
                onPress={() => {
                  if (locked) return;
                  props.onChange({ ...draft, repo: repo === draft.repo ? "" : repo });
                }}
              />
            ))}
          </Choices>
        ) : null}
      </SheetScroll>
      {target?.obstacle ? (
        <SheetError>
          {target.obstacle === "offline"
            ? gt`${{ machine }} can't be reached. What you wrote stays here until it is.`
            : gt`${{ machine }} takes no new tasks from this phone. What you wrote stays here.`}
        </SheetError>
      ) : props.error ? (
        <SheetError>{props.error}</SheetError>
      ) : null}
      <SheetAction
        label={
          props.submitting
            ? gt({ context: "button while a task is being written down" })`Writing it down…`
            : gt({ context: "button, puts a task on the board" })`Write it down`
        }
        disabled={
          props.submitting || draft.line.trim() === "" || !target || target.obstacle !== null
        }
        onPress={() => {
          if (target && target.obstacle === null) props.onSubmit(target.board);
        }}
      />
    </PhoneSheetWindow>
  );
}

function Choices(props: { readonly label: string; readonly children: ReactNode }) {
  const colors = usePhoneColors();
  return (
    <View style={{ marginBottom: 14 }}>
      <PhoneText
        size={13}
        weight="semibold"
        color={colors.textMuted}
        style={{ marginHorizontal: 6, marginBottom: 8 }}
      >
        {props.label}
      </PhoneText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>{props.children}</View>
    </View>
  );
}
