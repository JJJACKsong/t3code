import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "../state/runtime.ts";

export function createCanvasEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const snapshots = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "canvas:snapshot",
    tag: WS_METHODS.canvasSubscribe,
  });
  const snapshot = Atom.family((environmentId: EnvironmentId) =>
    snapshots({ environmentId, input: {} }),
  );
  const refreshTrigger = ({ environmentId }: { environmentId: EnvironmentId }) =>
    snapshot(environmentId);
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    snapshot,
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "canvas:list",
      tag: WS_METHODS.canvasList,
      refreshTrigger,
    }),
    get: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "canvas:get",
      tag: WS_METHODS.canvasGet,
      refreshTrigger,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "canvas:create",
      tag: WS_METHODS.canvasCreate,
      scheduler,
      concurrency,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "canvas:update",
      tag: WS_METHODS.canvasUpdate,
      scheduler,
      concurrency,
    }),
    upsertNode: createEnvironmentRpcCommand(runtime, {
      label: "canvas:upsertNode",
      tag: WS_METHODS.canvasUpsertNode,
      scheduler,
      concurrency,
    }),
    moveNodes: createEnvironmentRpcCommand(runtime, {
      label: "canvas:moveNodes",
      tag: WS_METHODS.canvasMoveNodes,
      scheduler,
      concurrency,
    }),
    deleteNodes: createEnvironmentRpcCommand(runtime, {
      label: "canvas:deleteNodes",
      tag: WS_METHODS.canvasDeleteNodes,
      scheduler,
      concurrency,
    }),
    upsertEdge: createEnvironmentRpcCommand(runtime, {
      label: "canvas:upsertEdge",
      tag: WS_METHODS.canvasUpsertEdge,
      scheduler,
      concurrency,
    }),
    deleteEdges: createEnvironmentRpcCommand(runtime, {
      label: "canvas:deleteEdges",
      tag: WS_METHODS.canvasDeleteEdges,
      scheduler,
      concurrency,
    }),
    layout: createEnvironmentRpcCommand(runtime, {
      label: "canvas:layout",
      tag: WS_METHODS.canvasLayout,
      scheduler,
      concurrency,
    }),
    batchMutate: createEnvironmentRpcCommand(runtime, {
      label: "canvas:batchMutate",
      tag: WS_METHODS.canvasBatchMutate,
      scheduler,
      concurrency,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "canvas:delete",
      tag: WS_METHODS.canvasDelete,
      scheduler,
      concurrency,
    }),
  };
}
