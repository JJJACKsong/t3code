import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

function stepMobileEnvironmentScope(
  selectedEnvironmentId: EnvironmentId | null,
  environmentIds: ReadonlyArray<EnvironmentId>,
  delta: 1 | -1,
  withAll: boolean,
): EnvironmentId | null | undefined {
  if (environmentIds.length < 2) return undefined;
  const scopes: ReadonlyArray<EnvironmentId | null> = withAll
    ? [null, ...environmentIds]
    : environmentIds;
  const currentIndex = selectedEnvironmentId === null ? 0 : scopes.indexOf(selectedEnvironmentId);
  const baseIndex = currentIndex === -1 ? 0 : currentIndex;
  const nextIndex = (baseIndex + delta + scopes.length) % scopes.length;
  return scopes[nextIndex];
}

export const ENVIRONMENT_SWIPE_DISTANCE_THRESHOLD = 48;
export const ENVIRONMENT_SWIPE_VELOCITY_THRESHOLD = 450;

export function shouldCommitEnvironmentSwipe(
  event: { readonly translationX: number; readonly velocityX: number },
  success: boolean,
): boolean {
  "worklet";
  if (!success) return false;
  return (
    Math.abs(event.translationX) > ENVIRONMENT_SWIPE_DISTANCE_THRESHOLD ||
    Math.abs(event.velocityX) > ENVIRONMENT_SWIPE_VELOCITY_THRESHOLD
  );
}

export function resolveEnvironmentSwipeDirection(
  event: { readonly translationX: number; readonly velocityX: number },
  success: boolean,
): 1 | -1 | null {
  "worklet";
  if (!shouldCommitEnvironmentSwipe(event, success)) return null;
  return (event.translationX !== 0 ? event.translationX : event.velocityX) < 0 ? 1 : -1;
}

/**
 * Computes and synchronously records the next environment scope on `latestEnvironmentIdRef`
 * so consecutive swipes before a React commit advance `[envA, envB]` instead of `[envA, envA]`.
 */
export function stepEnvironmentScopeFromRef(
  latestEnvironmentIdRef: { current: EnvironmentId | null },
  environmentIds: ReadonlyArray<EnvironmentId>,
  direction: 1 | -1,
  withAll = true,
): EnvironmentId | null | undefined {
  const nextEnvironmentId = stepMobileEnvironmentScope(
    latestEnvironmentIdRef.current,
    environmentIds,
    direction,
    withAll,
  );
  if (nextEnvironmentId === undefined) return undefined;
  latestEnvironmentIdRef.current = nextEnvironmentId;
  return nextEnvironmentId;
}
