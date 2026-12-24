import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { PeerLinkSummary } from "@t3tools/contracts/peerLink";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { mergeTaskboardEnvironmentOptions } from "../features/taskboard/taskboard-mobile";
import {
  activeTaskboardHosts,
  defaultTaskboardEnvironmentId,
  taskboardPeerHosts,
  type PeerLinkListAtomResult,
} from "./taskboard.logic";

const hostA = EnvironmentId.make("host-a");
const hostB = EnvironmentId.make("host-b");
const peer1 = EnvironmentId.make("peer-1");

function sampleLink(environmentId: EnvironmentId, label: string): PeerLinkSummary {
  return {
    environmentId,
    label,
    access: "auto",
    status: "reachable",
    urls: [],
    linkedAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
    expiresAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
    lastReachedAt: null,
    lastError: null,
  };
}

describe("mobile taskboard environment selection", () => {
  it("retains cached peer links on transient failure and ignores reconnecting hosts for peerListsLoading", () => {
    const environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "connected" },
      },
      {
        environmentId: hostB,
        label: "MacBook Air",
        connection: { phase: "reconnecting" },
      },
    ];

    const previousSuccess = AsyncResult.success({
      links: [sampleLink(peer1, "DESKTOP-M1U8AC")],
    });
    const results = new Map<EnvironmentId, PeerLinkListAtomResult>();
    results.set(
      hostA,
      AsyncResult.failureWithPrevious(Cause.fail(new Error("transient timeout")), {
        previous: Option.some(previousSuccess),
      }),
    );
    results.set(hostB, AsyncResult.initial());

    const result = taskboardPeerHosts(environments, environments, results);
    expect(result.directEnvironments).toEqual([{ environmentId: hostA, label: "Studio" }]);
    expect(result.reconnectingDirectEnvironments).toEqual([
      { environmentId: hostB, label: "MacBook Air" },
    ]);
    expect(result.peerListsLoading).toBe(false);
    expect(result.peerHosts.find((host) => host.hostEnvironmentId === hostA)?.links).toEqual([
      sampleLink(peer1, "DESKTOP-M1U8AC"),
    ]);
  });

  it.each(["connecting", "reconnecting"])(
    "prefers a connected host when a %s host appears first with an equally ranked cached link",
    (phase) => {
      const environments = [
        { environmentId: hostA, label: "Cached", connection: { phase } },
        { environmentId: hostB, label: "Online", connection: { phase: "connected" } },
      ];
      const snapshot = AsyncResult.success({ links: [sampleLink(peer1, "Shared peer")] });
      const results = new Map<EnvironmentId, PeerLinkListAtomResult>([
        [
          hostA,
          AsyncResult.failureWithPrevious(Cause.fail(new Error("offline")), {
            previous: Option.some(snapshot),
          }),
        ],
        [hostB, snapshot],
      ]);
      const hosts = taskboardPeerHosts(environments, activeTaskboardHosts(environments), results);
      expect(hosts.peerHosts.map((host) => host.hostEnvironmentId)).toEqual([hostB, hostA]);
      expect(hosts.peerHosts[1]?.links).toEqual(snapshot.value.links);
      const peer = mergeTaskboardEnvironmentOptions(hosts).find(
        (entry) => entry.environmentId === peer1,
      );
      expect(peer?.hostEnvironmentId).toBe(hostB);
    },
  );

  it("prefers connected environments for default id and falls back to reconnecting before null", () => {
    let environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "reconnecting" },
      },
      {
        environmentId: hostB,
        label: "MacBook Air",
        connection: { phase: "connected" },
      },
    ];

    expect(defaultTaskboardEnvironmentId(environments)).toBe(hostB);
    expect(defaultTaskboardEnvironmentId(environments, hostA)).toBe(hostA);

    environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "reconnecting" },
      },
    ];
    expect(defaultTaskboardEnvironmentId(environments)).toBe(hostA);

    environments = [
      {
        environmentId: hostA,
        label: "Studio",
        connection: { phase: "offline" },
      },
    ];
    expect(defaultTaskboardEnvironmentId(environments)).toBeNull();
  });
});
