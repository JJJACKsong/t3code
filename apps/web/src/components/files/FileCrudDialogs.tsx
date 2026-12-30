import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";

import { dropFileDraft } from "./fileSaveSessions";

export type FileCrudDialogState =
  | { readonly kind: "create"; readonly initialPath: string }
  | { readonly kind: "rename"; readonly relativePath: string }
  | { readonly kind: "delete"; readonly relativePath: string }
  | null;

export interface FileCrudCommandRunner {
  readonly createFile: (input: {
    readonly environmentId: EnvironmentId;
    readonly cwd: string;
    readonly relativePath: string;
    readonly contents: string;
  }) => ReturnType<typeof runAtomCommand>;
  readonly renameFile: (input: {
    readonly environmentId: EnvironmentId;
    readonly cwd: string;
    readonly relativePath: string;
    readonly newRelativePath: string;
  }) => ReturnType<typeof runAtomCommand>;
  readonly deleteFile: (input: {
    readonly environmentId: EnvironmentId;
    readonly cwd: string;
    readonly relativePath: string;
    readonly permanent: true;
  }) => ReturnType<typeof runAtomCommand>;
}

const defaultFileCrudRunner: FileCrudCommandRunner = {
  createFile: ({ environmentId, cwd, relativePath, contents }) =>
    runAtomCommand(appAtomRegistry, projectEnvironment.createFile, {
      environmentId,
      input: { cwd, relativePath, contents },
    }),
  renameFile: ({ environmentId, cwd, relativePath, newRelativePath }) =>
    runAtomCommand(appAtomRegistry, projectEnvironment.renameFile, {
      environmentId,
      input: { cwd, relativePath, newRelativePath },
    }),
  deleteFile: ({ environmentId, cwd, relativePath, permanent }) =>
    runAtomCommand(appAtomRegistry, projectEnvironment.deleteFile, {
      environmentId,
      input: { cwd, relativePath, permanent },
    }),
};

export function normalizeRelativeFilePath(raw: string): string | null {
  const trimmed = raw.trim().replaceAll("\\", "/");
  if (!trimmed) return null;
  if (trimmed.startsWith("/") || trimmed.endsWith("/")) return null;
  const parts = trimmed.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return parts.join("/");
}

export function FileCrudDialogs(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly dialog: FileCrudDialogState;
  readonly runner?: FileCrudCommandRunner | undefined;
  readonly onClose: () => void;
  readonly onCreated: (relativePath: string) => void;
  readonly onRenamed: (oldPath: string, newPath: string) => void;
  readonly onDeleted: (relativePath: string) => void;
}) {
  if (!props.dialog) return null;
  const runner = props.runner ?? defaultFileCrudRunner;
  if (props.dialog.kind === "create") {
    return (
      <CreateFileDialog
        key={`create:${props.dialog.initialPath}`}
        environmentId={props.environmentId}
        cwd={props.cwd}
        initialPath={props.dialog.initialPath}
        runner={runner}
        onClose={props.onClose}
        onCreated={props.onCreated}
      />
    );
  }
  if (props.dialog.kind === "rename") {
    return (
      <RenameFileDialog
        key={`rename:${props.dialog.relativePath}`}
        environmentId={props.environmentId}
        cwd={props.cwd}
        relativePath={props.dialog.relativePath}
        runner={runner}
        onClose={props.onClose}
        onRenamed={props.onRenamed}
      />
    );
  }
  return (
    <DeleteFileDialog
      key={`delete:${props.dialog.relativePath}`}
      environmentId={props.environmentId}
      cwd={props.cwd}
      relativePath={props.dialog.relativePath}
      runner={runner}
      onClose={props.onClose}
      onDeleted={props.onDeleted}
    />
  );
}

function CreateFileDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly initialPath: string;
  readonly runner: FileCrudCommandRunner;
  readonly onClose: () => void;
  readonly onCreated: (relativePath: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [value, setValue] = useState(props.initialPath);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const normalized = normalizeRelativeFilePath(value);
    if (!normalized) {
      setError(gt`Enter a valid workspace-relative file path.`);
      return;
    }
    setBusy(true);
    setError(null);
    const result = await props.runner.createFile({
      environmentId: props.environmentId,
      cwd: props.cwd,
      relativePath: normalized,
      contents: "",
    });
    setBusy(false);
    if (result._tag === "Success") {
      props.onCreated(normalized);
      props.onClose();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`Could not create file.`,
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>New file</T>
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 px-6 pb-4">
            <Input
              autoFocus
              dir="ltr"
              value={value}
              aria-label={gt`File path`}
              placeholder={gt`docs/draft.md`}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError(null);
              }}
            />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={busy}>
              <T>Create file</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function RenameFileDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly runner: FileCrudCommandRunner;
  readonly onClose: () => void;
  readonly onRenamed: (oldPath: string, newPath: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [value, setValue] = useState(props.relativePath);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const normalized = normalizeRelativeFilePath(value);
    if (!normalized) {
      setError(gt`Enter a valid workspace-relative file path.`);
      return;
    }
    if (normalized === props.relativePath) {
      props.onClose();
      return;
    }
    setBusy(true);
    setError(null);
    const result = await props.runner.renameFile({
      environmentId: props.environmentId,
      cwd: props.cwd,
      relativePath: props.relativePath,
      newRelativePath: normalized,
    });
    setBusy(false);
    if (result._tag === "Success") {
      props.onRenamed(props.relativePath, normalized);
      props.onClose();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`Could not rename file.`,
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <DialogPopup className="max-w-md">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Rename file</T>
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2 px-6 pb-4">
            <Input
              autoFocus
              dir="ltr"
              value={value}
              aria-label={gt`New file path`}
              onChange={(event) => {
                setValue(event.target.value);
                if (error) setError(null);
              }}
            />
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" disabled={busy} />}>
              <T>Cancel</T>
            </DialogClose>
            <Button type="submit" disabled={busy}>
              <T>Rename</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function DeleteFileDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly relativePath: string;
  readonly runner: FileCrudCommandRunner;
  readonly onClose: () => void;
  readonly onDeleted: (relativePath: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmDelete = async () => {
    setBusy(true);
    setError(null);
    const result = await props.runner.deleteFile({
      environmentId: props.environmentId,
      cwd: props.cwd,
      relativePath: props.relativePath,
      permanent: true,
    });
    setBusy(false);
    if (result._tag === "Success") {
      dropFileDraft({
        environmentId: props.environmentId,
        cwd: props.cwd,
        relativePath: props.relativePath,
      });
      toastManager.add({
        type: "success",
        title: gt`File deleted`,
        description: props.relativePath,
      });
      props.onDeleted(props.relativePath);
      props.onClose();
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? gt`Could not delete file.`,
    );
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && props.onClose()}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Delete file permanently?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              <Var>{props.relativePath}</Var> will be permanently deleted from disk. This action
              cannot be undone.
            </T>
          </AlertDialogDescription>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button type="button" variant="outline" disabled={busy} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={busy}
            onClick={() => void confirmDelete()}
          >
            <T>Delete permanently</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
