import { AppText } from "./AppText";

/** The words of a text, with what stands between backticks in the font of code. */
export function CodeSpans(props: { readonly text: string }) {
  return props.text.split(/`([^`]+)`/).map((part, index) =>
    index % 2 === 1 ? (
      // oxlint-disable-next-line react/no-array-index-key -- Parts of one text have no other name.
      <AppText key={index} className="font-mono">
        {part}
      </AppText>
    ) : (
      part
    ),
  );
}
