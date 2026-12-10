import { createCanvasEnvironmentAtoms } from "@t3tools/client-runtime/canvas";
import { connectionAtomRuntime } from "../connection/runtime";

export const canvasEnvironment = createCanvasEnvironmentAtoms(connectionAtomRuntime);
