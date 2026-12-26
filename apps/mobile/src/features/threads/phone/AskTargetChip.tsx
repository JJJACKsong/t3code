import { useAtomValue } from "@effect/atom-react";
import { homeApprovalChoices } from "@t3tools/client-runtime/home-overview";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { part, plural, useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { PhoneSmallButton } from "../../../components/phone/PhoneSmallButton";
import { PhoneIconButton } from "../../../components/phone/PhoneIconButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import {
  markReplyReturned,
  placeWaitingFiles,
  returnedRepliesAtom,
  waitingFileCountAtom,
} from "../../../state/returned-files";
import { useComposerDraft } from "../../../state/use-composer-drafts";
import { homeSendStatesAtom } from "../../home/phone/homeRequests";
import { aimAtConversation, type AskTarget } from "./messageTarget";

/** Says over the message box whom its words go to, for as long as that is not the conversation. */
export function AskTargetChip(props: {
  readonly thread: ScopedThreadRef;
  readonly ask: AskTarget | null;
}) {
  const gt = useGT();
  const { ask, thread } = props;
  const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);
  const returned = useAtomValue(returnedRepliesAtom).has(threadKey);
  const draft = useComposerDraft(threadKey);
  const written = draft.text !== "" || draft.attachments.length > 0;
  const left = useAtomValue(waitingFileCountAtom(threadKey));
  const sending = useAtomValue(homeSendStatesAtom).get(ask?.request.key ?? "") === "sending";
  if (ask === null) {
    return (
      <>
        {returned && written ? (
          <Chip
            text={gt`That was already dealt with, so it did not get what you wrote. This is an ordinary message now.`}
            closeLabel={gt({ context: "closes a notice, button" })`Got it`}
            onClose={() => markReplyReturned(threadKey, false)}
          />
        ) : null}
        {left > 0 ? (
          <Chip
            text={gt`${plural(
              { count: left },
              {
                one: part`${{ count: left }} file was not put back`,
                other: part`${{ count: left }} files were not put back`,
              },
            )}`}
            closeLabel=""
            onClose={null}
            action={
              <PhoneSmallButton
                label={gt({
                  context: "button, puts files that were left aside into the message being written",
                })`Put into the message`}
                onPress={() => {
                  if (placeWaitingFiles(threadKey)) return;
                  Dialog.alert(
                    gt`Too many attachments`,
                    gt`They do not all fit in this message. Take some files out or send it first.`,
                  );
                }}
              />
            }
          />
        ) : null}
      </>
    );
  }
  const { request, question } = ask;
  const approval = request.kind === "approval" ? request.approval : null;
  return (
    <Chip
      text={
        question
          ? gt`Answer to: ${{ question: question.question }}`
          : approval && homeApprovalChoices(approval).takesFeedback
            ? gt`Not this one, and tell it what to do instead:`
            : gt`Not this one, and tell it. What you write goes out right after as an ordinary message:`
      }
      detail={sending ? gt`Sending…` : (approval?.detail ?? approval?.reason ?? null)}
      closeLabel={gt`Write an ordinary message instead`}
      onClose={sending ? null : () => aimAtConversation(thread)}
    />
  );
}

function Chip(props: {
  readonly text: string;
  readonly detail?: string | null;
  readonly closeLabel: string;
  readonly onClose: (() => void) | null;
  readonly action?: ReactNode;
}) {
  const colors = usePhoneColors();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 20,
        paddingLeft: 14,
        paddingRight: 3,
        marginBottom: 6,
        minHeight: 48,
        backgroundColor: colors.accent,
      }}
    >
      <View accessible accessibilityLiveRegion="polite" style={{ flex: 1, paddingVertical: 7 }}>
        <PhoneText size={13} weight="semibold" numberOfLines={3} color={colors.onAccent}>
          {props.text}
        </PhoneText>
        {props.detail ? (
          <PhoneText
            size={13}
            numberOfLines={1}
            color={colors.onAccent}
            style={{ marginTop: 1, opacity: 0.85 }}
          >
            {props.detail}
          </PhoneText>
        ) : null}
      </View>
      {props.action}
      {props.onClose ? (
        <PhoneIconButton accessibilityLabel={props.closeLabel} onPress={props.onClose}>
          <SymbolView name="xmark" size={16} tintColor={colors.onAccent} />
        </PhoneIconButton>
      ) : null}
    </View>
  );
}
