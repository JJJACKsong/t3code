import {
  detectPastedSecret,
  pastedSecretReference,
  pastedSecretReferenceFiles,
  pastedSecretsInEdit,
  uniquePastedSecretName,
} from "@t3tools/client-runtime/secret-request";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { startComposerDraftOperation } from "../../state/composerDraftOperations";
import {
  getComposerDraftSnapshot,
  insertComposerDraftText,
  setComposerContextImporting,
  type ComposerDraftInsertion,
} from "../../state/use-composer-drafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { fillPendingSecretRequest } from "./SecretRequestCard";

type Paste = NonNullable<ReturnType<typeof pastedSecretsInEdit>>;

/**
 * Web's pasted-key chips for a native editor that reports short pastes only as text changes:
 * an edit that inserts a recognized key offers to save it out of chat in place of the text.
 */
export function useSecurePastedKeys(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  /** The environment can keep a key out of chat. */
  readonly canStore: boolean;
  /** The user can answer this thread's secret requests. */
  readonly canFill: boolean;
  /** Asks before the edit is in the draft, for an editor that can take an edit back. */
  readonly asksFirst?: boolean;
}) {
  const gt = useGT();
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const asking = useRef(false);
  /**
   * What a paste that is not in the draft put into the native editor, which can report it again
   * with anything typed since until it shows what the draft holds.
   */
  const withheld = useRef<ReadonlyArray<string>>([]);

  const secure = async (paste: Paste, target: ComposerDraftInsertion) => {
    const { draftKey } = input;
    // The dialog is modal, so a changed draft means the paste is no longer where it landed.
    if (!input.asksFirst && getComposerDraftSnapshot(draftKey).text !== target.text) return;
    insertComposerDraftText(draftKey, paste.text, target);
    const caret = paste.start + paste.text.length;
    const removed = getComposerDraftSnapshot(draftKey).text;
    const taken = new Set(pastedSecretReferenceFiles(removed).map((ref) => ref.name));
    const references: string[] = [];
    let failed = false;
    // Holds sends and edits until the references are in, as a context import does; leaving or
    // discarding the draft aborts the operation so a late result stays out of it.
    const operation = startComposerDraftOperation(draftKey, { follows: true });
    setComposerContextImporting(draftKey, true);
    const storeAll = async () => {
      for (const secret of paste.secrets) {
        const result = await storeKey({
          environmentId: input.environmentId,
          input: { threadId: input.threadId, value: secret.value },
        });
        if (result._tag !== "Success") {
          failed = true;
          continue;
        }
        const name = uniquePastedSecretName(secret.name, taken);
        taken.add(name);
        references.push(pastedSecretReference(name, result.value.file));
      }
    };
    await storeAll().finally(() => {
      setComposerContextImporting(draftKey, false);
      operation.finish();
    });
    if (operation.signal.aborted) return;
    if (references.length > 0) {
      const before = removed[caret - 1];
      const prefix = before !== undefined && !/\s/u.test(before) ? " " : "";
      insertComposerDraftText(operation.draftKey(), `${prefix}${references.join(" ")} `, {
        text: removed,
        start: caret,
        end: caret,
      });
    }
    if (failed) {
      Dialog.alert(
        gt`Could not save the secret. Try again.`,
        gt`The key was taken out of your draft. Paste it again to retry.`,
      );
    }
  };

  /** What was typed stays; a key that came along with it does not reach the draft. */
  const withoutNewKeys = (previous: string, text: string) =>
    text.replace(/\S+/gu, (word) => {
      const key = previous.includes(word) ? undefined : detectPastedSecret(word)?.value;
      if (key === undefined) return word;
      withheld.current = [...withheld.current, key];
      return word.replace(key, "");
    });

  /**
   * Call after each editor change with the draft text before and after it, or before writing it
   * when this asks first. Answers what the draft may hold of the new text: all of it, unless this
   * asks first and a key is in it.
   */
  return (previous: string, next: string): string => {
    if (!input.canStore && !input.canFill) return next;
    const rest = withheld.current.reduce((text, pasted) => text.replaceAll(pasted, ""), next);
    if (asking.current) return input.asksFirst ? withoutNewKeys(previous, rest) : next;
    let text = next;
    let paste = pastedSecretsInEdit(previous, text);
    if (paste === null && rest === next) {
      withheld.current = [];
      return next;
    }
    if (paste === null) {
      text = rest;
      paste = pastedSecretsInEdit(previous, text);
    }
    if (paste === null) return input.canStore ? withoutNewKeys(previous, text) : text;
    const { start, end, secrets } = paste;
    const pasted = text.slice(start, end);
    const withhold = () => {
      let from = start;
      while (previous[from] === text[from]) from += 1;
      withheld.current = [
        ...withheld.current,
        text.slice(from, end),
        ...secrets.map(({ value }) => value),
      ];
    };
    const kept = input.asksFirst ? previous : next;
    const [only] = secrets;
    // A lone key answers the agent's pending request, as on web, and leaves the draft as it was.
    if (
      input.canFill &&
      only !== undefined &&
      secrets.length === 1 &&
      paste.text === "" &&
      fillPendingSecretRequest(input.environmentId, input.threadId, only.value)
    ) {
      if (input.asksFirst) {
        withhold();
        return kept;
      }
      const { draftKey } = input;
      // The native editor drops an edit made inside its own change event, so remove it a frame
      // later, finding it again if another edit moved it first.
      requestAnimationFrame(() => {
        const { text: now } = getComposerDraftSnapshot(draftKey);
        const at = now === next ? start : now.indexOf(pasted);
        if (at < 0) return;
        insertComposerDraftText(draftKey, "", { text: now, start: at, end: at + pasted.length });
      });
      return kept;
    }
    if (!input.canStore) {
      if (text === next) withheld.current = [];
      return text;
    }
    if (input.asksFirst) withhold();
    asking.current = true;
    const done = () => {
      asking.current = false;
    };
    const target = input.asksFirst
      ? { text: previous, start, end: end - text.length + previous.length }
      : { text: next, start, end };
    const names = secrets.map((secret) => secret.name).join(", ");
    const single = secrets.length === 1;
    void Dialog.confirm({
      title: single ? gt`Save this key privately?` : gt`Save these keys privately?`,
      message: single
        ? gt`${{ names }} looks like an API key. Save it to a private file and the chat shows only its name. The agent's commands can read it for 24 hours.`
        : gt`${{ names }} look like API keys. Save them to private files and the chat shows only their names. The agent's commands can read them for 24 hours.`,
      cancelText: gt`Paste as text`,
      confirmText: gt`Save privately`,
      onCancel: () => {
        done();
        withheld.current = [];
        if (input.asksFirst) insertComposerDraftText(input.draftKey, pasted, target);
      },
      // A dialog closed without a choice leaves the draft as if nothing was pasted.
      ...(input.asksFirst ? { onDismiss: done } : {}),
      onConfirm: () => void secure(paste, target).finally(done),
    });
    return kept;
  };
}
