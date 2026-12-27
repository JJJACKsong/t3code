import { useAtomValue } from "@effect/atom-react";
import {
  homeRequestContent,
  type HomeActiveRequest,
  type HomeWaitingEntry,
} from "@t3tools/client-runtime/home-overview";
import { proposedPlanTitle, stripDisplayedPlanMarkdown } from "@t3tools/shared/proposedPlanText";
import type { PlanId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { createContext, use, useState, useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";

import {
  CardButton,
  CardButtons,
  CardQuestion,
  useAnswerLabels,
} from "../../../components/phone/CardParts";
import { FoldBox } from "../../../components/FoldBox";
import { PhoneButton } from "../../../components/phone/PhoneButton";
import { PhoneText } from "../../../components/phone/PhoneText";
import { usePhoneColors } from "../../../components/phone/phoneTheme";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { AnsweringNote, ASK_CARD, useAnswering } from "../../home/phone/AskCard";
import {
  homeAnswers,
  homeRequestsOf,
  homeSendingAtom,
  homeSends,
} from "../../home/phone/homeRequests";
import { CopyTextButton } from "../CopyTextButton";
import { useMachine } from "./useMachine";

/** How a row in the conversation answers what the conversation waits for. */
export const ThreadAskContext = createContext<{
  readonly entry: HomeWaitingEntry;
  readonly onSay: () => void;
} | null>(null);

type PlanRequest = Extract<HomeActiveRequest, { kind: "plan" }>;

const FOLDED_HEIGHT = 220;
/** A plan this short is shown whole. */
const FITS_FOLDED = 420;

export function PhonePlanCard(props: {
  readonly planId: PlanId;
  readonly markdown: string;
  /** The text as it is copied and saved. */
  readonly contents: string;
  readonly renderMarkdown: (text: string) => ReactNode;
  readonly saving: boolean;
  readonly onSave: (() => void) | null;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const [whole, setWhole] = useState(false);
  const context = use(ThreadAskContext);
  const text = stripDisplayedPlanMarkdown(props.markdown);
  const folds = text.length > FITS_FOLDED;
  return (
    <View style={{ ...ASK_CARD, backgroundColor: colors.card, marginBottom: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <PhoneText
          size={18}
          weight="bold"
          accessibilityRole="header"
          color={colors.text}
          style={{ flex: 1 }}
        >
          {proposedPlanTitle(props.markdown) ?? gt`Proposed plan`}
        </PhoneText>
        <CopyTextButton accessibilityLabel={gt`Copy plan`} text={props.contents} buttonSize={48} />
      </View>
      <FoldBox foldedTo={folds && !whole ? FOLDED_HEIGHT : null}>
        {props.renderMarkdown(text)}
      </FoldBox>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
        {folds ? (
          <PhoneButton
            label={
              whole
                ? gt({ context: "button, shows only how the plan begins" })`Show less`
                : gt({ context: "button, shows all of the plan" })`Show all of it`
            }
            size="compact"
            onPress={() => setWhole(!whole)}
          />
        ) : null}
        <PhoneButton
          label={props.saving ? gt`Saving...` : gt`Save to workspace`}
          size="compact"
          disabled={props.onSave === null || props.saving}
          onPress={() => props.onSave?.()}
        />
      </View>
      {context ? <PlanAsk {...context} planId={props.planId} /> : null}
    </View>
  );
}

/** Asks for the go-ahead while this plan is what the conversation waits for. */
function PlanAsk(props: {
  readonly entry: HomeWaitingEntry;
  readonly planId: PlanId;
  readonly onSay: () => void;
}) {
  const { entry, planId } = props;
  const open = useAtomValue(homeRequestsOf(entry.request === "plan" ? [entry] : []))
    .get(entry.key)
    ?.requests.find((request) => request.kind === "plan");
  const sending = useAtomValue(homeSendingAtom).get(entry.key);
  const request = [sending, open].find(
    (item): item is PlanRequest => item?.kind === "plan" && item.plan.planId === planId,
  );
  return request ? (
    <PlanAnswer
      key={homeRequestContent(request)}
      entry={entry}
      request={request}
      onSay={props.onSay}
    />
  ) : null;
}

function PlanAnswer(props: {
  readonly entry: HomeWaitingEntry;
  readonly request: PlanRequest;
  readonly onSay: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const labels = useAnswerLabels();
  const { entry, request } = props;
  const { environmentId } = request.thread;
  const states = useSyncExternalStore(homeSends.subscribe, homeSends.snapshot);
  const answering = useAnswering(request, useMachine(environmentId), states);
  const startsPlans =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.planImplement === true;
  return (
    <View style={{ ...ASK_CARD, backgroundColor: colors.accent, marginTop: 14 }}>
      <CardQuestion>{gt`The plan is ready. Start on it?`}</CardQuestion>
      <CardButtons>
        {startsPlans ? (
          <CardButton
            primary
            label={labels.startPlan}
            disabled={answering.disabled}
            onPress={() => void homeAnswers.confirmPlan(entry, request)}
          />
        ) : null}
        <CardButton primary={!startsPlans} label={labels.reply} onPress={props.onSay} />
      </CardButtons>
      <AnsweringNote {...answering} />
    </View>
  );
}
