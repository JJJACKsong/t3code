import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const roomsEnvironment = {
  history: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:history",
    tag: WS_METHODS.projectRoomGet,
  }),
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:list",
    tag: WS_METHODS.projectRoomList,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  forThread: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:for-thread",
    tag: WS_METHODS.projectRoomForThread,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  subscribe: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:subscribe",
    tag: WS_METHODS.projectRoomSubscribe,
    idleTtlMs: 30_000,
  }),
  createRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:create",
    tag: WS_METHODS.projectRoomCreate,
  }),
  addSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:add-seat",
    tag: WS_METHODS.projectRoomAddSeat,
  }),
  updateSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:update-seat",
    tag: WS_METHODS.projectRoomUpdateSeat,
  }),
  removeSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:remove-seat",
    tag: WS_METHODS.projectRoomRemoveSeat,
  }),
  updateRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:update",
    tag: WS_METHODS.projectRoomUpdate,
  }),
  markOwnerRead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:mark-owner-read",
    tag: WS_METHODS.projectRoomMarkOwnerRead,
  }),
  postMessage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:post-message",
    tag: WS_METHODS.projectRoomPostMessage,
  }),
  feedLead: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:feed-lead",
    tag: WS_METHODS.projectRoomFeedLead,
  }),
  stopRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:stop",
    tag: WS_METHODS.projectRoomStop,
  }),
  archiveRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:archive",
    tag: WS_METHODS.projectRoomArchive,
  }),
  pauseRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:pause",
    tag: WS_METHODS.projectRoomPause,
  }),
  resumeRoom: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:resume",
    tag: WS_METHODS.projectRoomResume,
  }),
  sendSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:send-seat",
    tag: WS_METHODS.projectRoomSendSeat,
  }),
  handoffSeat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:project-rooms:handoff-seat",
    tag: WS_METHODS.projectRoomHandoffSeat,
  }),
  listWorkflows: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:project-rooms:list-workflows",
    tag: WS_METHODS.projectRoomListWorkflows,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
};
