/** The files on either side of the one on screen, which is the first one until something scrolls. */
export function neighboringFiles(
  files: ReadonlyArray<{ readonly id: string }>,
  shownFileId: string | null,
  startFileId?: string,
): { readonly previous: string | null; readonly next: string | null } {
  const at = (fileId: string | null | undefined) => files.findIndex((file) => file.id === fileId);
  const shown = at(shownFileId);
  const index = Math.max(0, shown === -1 ? at(startFileId) : shown);
  return { previous: files[index - 1]?.id ?? null, next: files[index + 1]?.id ?? null };
}
