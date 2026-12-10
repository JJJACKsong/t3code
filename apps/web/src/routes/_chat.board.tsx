import { createFileRoute } from "@tanstack/react-router";

import { TaskboardPage } from "../taskboard/TaskboardPage";

export const Route = createFileRoute("/_chat/board")({
  component: TaskboardPage,
});
