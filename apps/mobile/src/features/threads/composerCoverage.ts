/**
 * How much of the feed's end the message box and what stands over it cover, from what is laid out.
 *
 * The editor row animates its height a frame ahead of the layout, so the difference goes in too.
 * `rowHeight` is null until the message box has said it; a zero in its place would leave the feed
 * a whole row short, and nothing measures again before the box next changes.
 */
export function composerCoverage(input: {
  /** Height from the layout event, for a view the UI thread cannot measure yet. */
  readonly laidOut: number | null;
  readonly overlay: number | null;
  readonly row: number | null;
  readonly rowHeight: number | null;
}): number | null {
  "worklet";
  const { laidOut, overlay, row, rowHeight } = input;
  if (overlay === null) return laidOut;
  return overlay + (row === null || rowHeight === null ? 0 : rowHeight - row);
}
