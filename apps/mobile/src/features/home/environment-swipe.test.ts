import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveEnvironmentSwipeDirection,
  shouldCommitEnvironmentSwipe,
  stepEnvironmentScopeFromRef,
} from "./environment-swipe";

const envA = "env-a" as EnvironmentId;
const envB = "env-b" as EnvironmentId;
const envC = "env-c" as EnvironmentId;

describe("shouldCommitEnvironmentSwipe & resolveEnvironmentSwipeDirection", () => {
  it("never triggers when gesture recognition is cancelled (success = false)", () => {
    expect(shouldCommitEnvironmentSwipe({ translationX: -200, velocityX: -1200 }, false)).toBe(
      false,
    );
    expect(resolveEnvironmentSwipeDirection({ translationX: -200, velocityX: -1200 }, false)).toBe(
      null,
    );
    expect(resolveEnvironmentSwipeDirection({ translationX: 180, velocityX: 900 }, false)).toBe(
      null,
    );
  });

  it("requires distance > 48 or velocity > 450 when success = true and resolves forward/backward direction", () => {
    expect(resolveEnvironmentSwipeDirection({ translationX: -40, velocityX: -300 }, true)).toBe(
      null,
    );
    expect(resolveEnvironmentSwipeDirection({ translationX: -60, velocityX: -100 }, true)).toBe(1);
    expect(resolveEnvironmentSwipeDirection({ translationX: 60, velocityX: 100 }, true)).toBe(-1);
    expect(resolveEnvironmentSwipeDirection({ translationX: -20, velocityX: -500 }, true)).toBe(1);
    expect(resolveEnvironmentSwipeDirection({ translationX: 20, velocityX: 500 }, true)).toBe(-1);
  });
});

describe("stepEnvironmentScopeFromRef", () => {
  it("advances consecutively across [envA, envB] when invoked twice before a React commit", () => {
    const latestEnvironmentIdRef: { current: EnvironmentId | null } = { current: null };
    const emitted: Array<EnvironmentId | null> = [];
    const environmentIds = [envA, envB, envC];

    const first = stepEnvironmentScopeFromRef(latestEnvironmentIdRef, environmentIds, 1);
    if (first !== undefined) emitted.push(first);
    const second = stepEnvironmentScopeFromRef(latestEnvironmentIdRef, environmentIds, 1);
    if (second !== undefined) emitted.push(second);

    expect(emitted).toEqual([envA, envB]);
    expect(latestEnvironmentIdRef.current).toBe(envB);

    const third = stepEnvironmentScopeFromRef(latestEnvironmentIdRef, environmentIds, -1);
    if (third !== undefined) emitted.push(third);
    expect(emitted).toEqual([envA, envB, envA]);
  });

  it("wraps around from last environment to All and backward from All to last environment", () => {
    const latestEnvironmentIdRef: { current: EnvironmentId | null } = { current: envC };
    const environmentIds = [envA, envB, envC];

    expect(stepEnvironmentScopeFromRef(latestEnvironmentIdRef, environmentIds, 1)).toBeNull();
    expect(latestEnvironmentIdRef.current).toBeNull();

    expect(stepEnvironmentScopeFromRef(latestEnvironmentIdRef, environmentIds, -1)).toBe(envC);
    expect(latestEnvironmentIdRef.current).toBe(envC);
  });

  it("returns undefined without mutating ref when fewer than 2 environments exist", () => {
    const latestEnvironmentIdRef: { current: EnvironmentId | null } = { current: null };
    expect(stepEnvironmentScopeFromRef(latestEnvironmentIdRef, [envA], 1)).toBeUndefined();
    expect(latestEnvironmentIdRef.current).toBeNull();
  });

  it("goes round the machines alone where there is no page for all of them", () => {
    const latest: { current: EnvironmentId | null } = { current: envB };
    expect(stepEnvironmentScopeFromRef(latest, [envA, envB], 1, false)).toBe(envA);
    expect(stepEnvironmentScopeFromRef(latest, [envA, envB], -1, false)).toBe(envB);
  });
});
