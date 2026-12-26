import { createFileRoute } from "@tanstack/react-router";
import { MachinesPage } from "../machines/MachinesPage";

export const Route = createFileRoute("/_chat/machines")({ component: MachinesPage });
