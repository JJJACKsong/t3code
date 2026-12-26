import { approvalTextParts } from "@t3tools/client-runtime/state/thread-requests";
import { useGT } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";
import { FlatList } from "react-native-gesture-handler";

import { AppText } from "../ui/AppText";
import { PhoneSheet } from "./PhoneSheet";
import { PhoneSheetWindow } from "./PhoneSheetWindow";
import { PhoneText } from "./PhoneText";
import { PressMorph } from "./PressMorph";
import { usePhoneColors } from "./phoneTheme";

export interface FullText {
  readonly title: string;
  readonly text: string;
  readonly code: boolean;
  /** Told once the reader has put the text away. */
  readonly onRead?: () => void;
}

const CHUNK = 3_000;
const UNLIMITED = {
  length: Number.POSITIVE_INFINITY,
  namedRuns: Number.POSITIVE_INFINITY,
  tailLength: 0,
  tailNamedRuns: 0,
};

/** Pieces small enough to lay out one at a time, cut at line ends where a line is not longer. */
function chunksOf(text: string): ReadonlyArray<string> {
  const chunks: string[] = [];
  let start = 0;
  while (text.length - start > CHUNK) {
    const newline = text.lastIndexOf("\n", start + CHUNK);
    if (newline > start) {
      chunks.push(text.slice(start, newline));
      start = newline + 1;
      continue;
    }
    let end = start + CHUNK;
    const unit = text.charCodeAt(end - 1);
    if (unit >= 0xd800 && unit <= 0xdbff) end -= 1;
    chunks.push(text.slice(start, end));
    start = end;
  }
  chunks.push(text.slice(start));
  return chunks;
}

/** All of a long command or plan, however long it is. */
export function FullTextSheet(props: {
  readonly open: boolean;
  readonly content: FullText | null;
  /** Set where the sheet is opened from within a page's content. */
  readonly inWindow?: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const colors = usePhoneColors();
  const { height } = useWindowDimensions();
  const { content } = props;
  const Sheet = props.inWindow ? PhoneSheetWindow : PhoneSheet;
  return (
    <Sheet
      open={props.open}
      label={content?.title ?? ""}
      onClose={props.onClose}
      onClosed={() => content?.onRead?.()}
    >
      <PhoneText
        size={18}
        weight="bold"
        accessibilityRole="header"
        color={colors.text}
        style={{ marginHorizontal: 6, marginBottom: 12 }}
      >
        {content?.title}
      </PhoneText>
      <View
        style={{
          flexShrink: 1,
          maxHeight: height * 0.62,
          borderRadius: 24,
          overflow: "hidden",
          backgroundColor: colors.card,
        }}
      >
        <FlatList
          data={content ? chunksOf(content.text) : []}
          keyExtractor={(_chunk, index) => String(index)}
          initialNumToRender={3}
          contentContainerStyle={{ paddingHorizontal: 16, paddingVertical: 14 }}
          renderItem={({ item }) => <Chunk text={item} code={content?.code === true} />}
        />
      </View>
      <PressMorph
        backgroundColor={colors.raised}
        radius={25}
        pressedRadius={13}
        style={{ marginTop: 10 }}
        contentStyle={{ minHeight: 50, paddingHorizontal: 16 }}
        onPress={props.onClose}
      >
        <PhoneText size={15} weight="bold" color={colors.text}>
          {gt`Close`}
        </PhoneText>
      </PressMorph>
    </Sheet>
  );
}

/** Characters a screen would not draw are named, as on the approval card in the thread. */
function Chunk(props: { readonly text: string; readonly code: boolean }) {
  const colors = usePhoneColors();
  const { parts } = approvalTextParts(props.text, UNLIMITED);
  return (
    <PhoneText
      selectable
      size={14}
      lineHeight={1.5}
      className={props.code ? "font-mono" : undefined}
      color={colors.text}
    >
      {parts.length === 0
        ? " "
        : parts.map((part, index) =>
            part.named ? (
              // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
              <AppText key={index} className="text-warning-foreground">
                {part.text}
              </AppText>
            ) : (
              part.text
            ),
          )}
    </PhoneText>
  );
}
