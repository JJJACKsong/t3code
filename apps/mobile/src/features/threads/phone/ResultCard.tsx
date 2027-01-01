import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { turnChanges } from "@t3tools/client-runtime/state/thread-repositories";
import { View } from "react-native";

import { ChangesPill, CHANGES_PILL_HEIGHT } from "../../../components/phone/ChangesPill";
import { pillTouchReach } from "../../../components/phone/PhonePill";
import { environmentThreadDetails } from "../../../state/threads";

/** What the finished work changed. Nothing changed, nothing drawn. */
export function ResultCard(props: { readonly thread: EnvironmentThreadShell }) {
  const { thread } = props;
  const navigation = useNavigation();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const checkpoint = useAtomValue(environmentThreadDetails.checkpointSummariesAtom(ref)).findLast(
    (summary) => summary.runId === thread.latestRun?.runId,
  );
  const changes = checkpoint ? turnChanges(checkpoint) : null;
  if (!checkpoint || changes === null || changes.totals.count <= 0) return null;
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: 6,
        rowGap: 2 * REACH,
        paddingVertical: REACH,
      }}
    >
      <ChangesPill
        changes={changes}
        raised={false}
        onPress={() =>
          navigation.navigate("ThreadReview", { ...ref, turnCount: checkpoint.checkpointTurnCount })
        }
      />
    </View>
  );
}

const REACH = pillTouchReach(CHANGES_PILL_HEIGHT);
