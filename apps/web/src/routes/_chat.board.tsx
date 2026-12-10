import { createFileRoute } from "@tanstack/react-router";

import { boardSearchFromUrl } from "../taskboard/boardSearch";
import { TaskboardPage } from "../taskboard/TaskboardPage";

export const Route = createFileRoute("/_chat/board")({
  validateSearch: boardSearchFromUrl,
  component: TaskboardPage,
});
