// oxlint-disable effecttsgo/node-builtin-import -- Git worktree identity needs lstat, realpath and bigint inode metadata.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

// Git may reuse both names after a checkout is removed and recreated.
export const worktreeIdentity = (cwd: string, gitAdminDir?: string) =>
  Effect.tryPromise({
    try: async () => {
      let admin = gitAdminDir;
      if (admin === undefined) {
        const marker = NodePath.join(cwd, ".git");
        const info = await NodeFSP.lstat(marker);
        if (!info.isFile() || info.size > 16384) return undefined;
        const match = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(await NodeFSP.readFile(marker, "utf8"));
        if (!match?.[1]) return undefined;
        admin = NodePath.resolve(cwd, match[1]);
      }
      const adminDir = await NodeFSP.realpath(admin);
      const stat = await NodeFSP.stat(adminDir, { bigint: true });
      if (!stat.isDirectory() || !stat.ino) return undefined;
      return {
        path: cwd,
        adminId: `${stat.dev}:${stat.ino}:${stat.birthtimeNs}:${adminDir}`,
      };
    },
    catch: () => "unproven-ownership" as const,
  }).pipe(Effect.orElseSucceed(() => undefined));
