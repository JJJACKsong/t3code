/** Where a row's conversation belongs, in a list that groups by workspace. */
export interface ThreadRowPlace {
  readonly workspaceKey: string;
  readonly workspaceTitle: string;
  /** The machine, named only where one workspace is on several. */
  readonly machine: string | null;
  /** A heading above the row names the workspace, so the row does not. */
  readonly underHeading: boolean;
  /** Listed with what waits for the user. */
  readonly waits: boolean;
  /** It waits on a machine that cannot be reached, so it cannot be answered now. */
  readonly away: boolean;
}

export function threadRowPlacesAreEqual(
  a: ThreadRowPlace | undefined,
  b: ThreadRowPlace | undefined,
): boolean {
  return (
    a === b ||
    (a !== undefined &&
      b !== undefined &&
      a.workspaceKey === b.workspaceKey &&
      a.workspaceTitle === b.workspaceTitle &&
      a.machine === b.machine &&
      a.underHeading === b.underHeading &&
      a.waits === b.waits &&
      a.away === b.away)
  );
}

/** The line that names where a row belongs, or null under a heading that does. */
export const threadRowOverline = (place: ThreadRowPlace | undefined): string | null =>
  place === undefined || place.underHeading
    ? null
    : [place.machine, place.workspaceTitle].filter(Boolean).join(" · ");
