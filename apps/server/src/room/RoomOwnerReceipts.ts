import type * as NodeSqlite from "node:sqlite";

// A pairing marks a send whose outcome is unknown. Never evict one on size or age.
export function makeRoomOwnerReceipts(db: NodeSqlite.DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS room_owner_receipts(
    request_key TEXT PRIMARY KEY, digest TEXT NOT NULL, run_id TEXT, pairing_id TEXT, target TEXT)`);
  const get = (key: string) => {
    const row = db.prepare("SELECT * FROM room_owner_receipts WHERE request_key=?").get(key);
    if (!row) return undefined;
    return {
      digest: String(row.digest),
      runId: row.run_id === null ? null : String(row.run_id),
      pairingId: row.pairing_id === null ? undefined : String(row.pairing_id),
      target: row.target,
    };
  };
  const remove = (key: string) =>
    db.prepare("DELETE FROM room_owner_receipts WHERE request_key=?").run(key);
  function rememberReceipt(key: string, digest: string, runId: string | null) {
    db.prepare("INSERT OR REPLACE INTO room_owner_receipts VALUES(?,?,?,NULL,NULL)").run(
      key,
      digest,
      runId,
    );
  }
  function beginSubmission(key: string, digest: string, pairingId: string, target: string) {
    return (
      db
        .prepare("INSERT OR IGNORE INTO room_owner_receipts VALUES(?,?,NULL,?,?)")
        .run(key, digest, pairingId, target).changes === 1
    );
  }
  return {
    pendingReceipts: { get, has: (key: string) => !!get(key), delete: remove },
    rememberReceipt,
    beginSubmission,
  };
}
