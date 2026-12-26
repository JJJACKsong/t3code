export function makeRoomOwnerReceipts() {
  // Before a peer replies, its pairing scopes deduplication. Confirmation replaces the pairing with a receipt.
  const pendingReceipts = new Map<
    string,
    { runId: string | null; digest: string; pairingId?: string | undefined }
  >();
  function rememberReceipt(key: string, digest: string, runId: string | null, pairingId?: string) {
    if (pendingReceipts.size >= 512 && !pendingReceipts.has(key)) {
      const oldest = pendingReceipts.keys().next().value;
      if (oldest !== undefined) pendingReceipts.delete(oldest);
    }
    pendingReceipts.set(key, { runId, digest, pairingId });
  }

  function beginSubmission(key: string | undefined, digest: string, pairingId: string) {
    // An unsuccessful retry cannot settle an earlier lost reply.
    if (!key || pendingReceipts.has(key)) return;
    rememberReceipt(key, digest, null, pairingId);
    return () => pendingReceipts.delete(key);
  }
  return { pendingReceipts, rememberReceipt, beginSubmission };
}
