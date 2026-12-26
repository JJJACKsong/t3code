import { buildHomeProjectScopes } from "@t3tools/client-runtime/state/home-project-scopes";
import * as Atom from "effect/reactivity/Atom";

import { projectGroupingModeAtom } from "./project-grouping";
import { environmentProjects } from "./projects";
import { buildWorkspaces } from "./workspaces.logic";

export * from "./workspaces.logic";

export const workspacesAtom = Atom.make((get) =>
  buildWorkspaces(
    buildHomeProjectScopes({
      projects: get(environmentProjects.projectsAtom),
      environmentId: null,
      projectGroupingMode: get(projectGroupingModeAtom),
    }),
  ),
).pipe(Atom.withLabel("mobile:workspaces"));
