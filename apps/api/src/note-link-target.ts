import type { AuditActor } from "./api-context";
import { AppError } from "./app-error";
import { sha256 } from "./hash-utils";
import { createMemoRecord, getMemoDetail } from "./memo-service";
import type { DatabaseAdapter } from "./storage-contract";

/** Commit the receipt with the memo, including on D1. Retrying an uncertain
 * response then returns the same cloud ID, even if the note has been renamed. */
export async function createNoteLinkTarget(
  db: DatabaseAdapter,
  workspaceId: string,
  input: { requestId: string; notebookId: string; title: string },
  actor: AuditActor,
  actorLabel: string,
) {
  const source = "internal:note-link";
  const key = JSON.stringify([actor.actorType, actor.actorId, input.requestId]);
  const fingerprint = await sha256(JSON.stringify([input.notebookId, input.title]));
  const findExisting = async () => {
    const receipt = await db
      .prepare(
        "SELECT memo_id, content_hash FROM memo_import_sources WHERE workspace_id = ? AND source = ? AND external_id = ?",
      )
      .bind(workspaceId, source, key)
      .first<{ memo_id: string; content_hash: string }>();
    if (!receipt) return null;
    if (receipt.content_hash !== fingerprint)
      throw new AppError("note_link_request_changed", "The creation request has changed.", 409);
    const memo = await getMemoDetail(db, workspaceId, receipt.memo_id);
    if (!memo) throw new AppError("note_link_unavailable", "The previously created note is unavailable.", 409);
    return memo;
  };
  const previous = await findExisting();
  if (previous) return previous;
  try {
    return await createMemoRecord(
      db,
      workspaceId,
      { notebookId: input.notebookId, title: input.title },
      actor,
      actorLabel,
      (id) => [
        db
          .prepare(
            "INSERT INTO memo_import_sources(workspace_id, source, external_id, memo_id, content_hash) VALUES (?, ?, ?, ?, ?)",
          )
          .bind(workspaceId, source, key, id, fingerprint),
      ],
    );
  } catch (error) {
    const winner = await findExisting();
    if (winner) return winner;
    throw error;
  }
}
