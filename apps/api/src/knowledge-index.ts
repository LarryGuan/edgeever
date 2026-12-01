import { extractKnowledgeParagraphs, resolveMemoContentDoc, type TiptapDoc } from "@edgeever/shared";
import { z } from "zod";
import { AppError } from "./app-error";
import type { DatabaseAdapter } from "./storage-contract";

/** null means whole workspace; [] means no visible notebooks. */
export type IndexAccess = { workspaceId: string; allowedIds: readonly string[] | null };
const scopeClause = (alias: string, access: IndexAccess) =>
  access.allowedIds === null
    ? { sql: "1", values: [] as string[] }
    : {
        sql: `${alias}.notebook_id IN (SELECT value FROM json_each(?))`,
        values: [JSON.stringify(access.allowedIds)],
      };

const pageFields = {
  limit: z.coerce.number().int().min(1).max(100).default(40),
  offset: z.coerce.number().int().nonnegative().default(0),
};
const nameSchema = z.string().trim().min(1).max(512);
const listSchema = z.object({
  ...pageFields,
  query: z.string().max(512).default(""),
  exact: nameSchema.optional(),
});
const searchSchema = z.object({
  ...pageFields,
  tags: z.array(nameSchema).min(1).max(12),
  descendants: z.boolean().default(false),
});
const backlinkSchema = z.object({ ...pageFields, memoId: z.string().min(1).max(180) });
export const definitionSchema = z.object({
  name: nameSchema,
  description: z.string().trim().max(4000),
  sourceMemoId: z.string().min(1).max(180).nullable().optional(),
});

const validate = <S extends z.ZodType>(schema: S, input: unknown): z.output<S> => {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new AppError("invalid_request", result.error.issues[0]?.message ?? "Invalid knowledge query");
  return result.data;
};

type DirtyMemo = {
  id: string;
  generation: string;
  revision: number;
  content_json: string;
  content_markdown: string;
};
const batchSize = 8;
const updateMemoIndex = async (db: DatabaseAdapter, workspaceId: string, row: DirtyMemo) => {
  const doc = resolveMemoContentDoc(JSON.parse(row.content_json) as TiptapDoc, row.content_markdown);
  const paragraphs = extractKnowledgeParagraphs(doc).filter((p) => p.tags.length || p.mentions.length);
  const data = paragraphs.map((p) => {
    const counts = new Map<string, number>();
    for (const name of p.tags) counts.set(name, (counts.get(name) ?? 0) + 1);
    return { p: p.paragraph, t: p.text, tags: Object.fromEntries(counts), mentions: p.mentions };
  });
  const guard = "EXISTS (SELECT 1 FROM knowledge_index_queue WHERE memo_id=? AND generation=?)";
  // Enqueue invalidates old rows synchronously. The generation also protects against
  // an older worker finishing after a newer save/restore (even with the same revision).
  const statements = [];
  if (data.length) {
    const json = JSON.stringify(data);
    statements.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO knowledge_paragraphs(memo_id,paragraph,revision,text)
        SELECT ?,j.value->>'p',?,j.value->>'t' FROM json_each(?) j WHERE ${guard}`,
        )
        .bind(row.id, row.revision, json, row.id, row.generation),
      db
        .prepare(
          `INSERT OR IGNORE INTO knowledge_inline_tags(workspace_id,name,memo_id,paragraph,occurrences)
        SELECT ?,t.key,?,j.value->>'p',t.value FROM json_each(?) j,json_each(j.value,'$.tags') t WHERE ${guard}`,
        )
        .bind(workspaceId, row.id, json, row.id, row.generation),
      db
        .prepare(
          `INSERT OR IGNORE INTO knowledge_mentions(workspace_id,target_id,memo_id,paragraph)
        SELECT ?,t.value,?,j.value->>'p' FROM json_each(?) j,json_each(j.value,'$.mentions') t WHERE ${guard}`,
        )
        .bind(workspaceId, row.id, json, row.id, row.generation),
    );
  }
  statements.push(
    db.prepare("DELETE FROM knowledge_index_queue WHERE memo_id=? AND generation=?").bind(row.id, row.generation),
  );
  await db.batch(statements);
};

/** A page visit advances at most eight visible memos. No rescanning of already indexed bodies. */
export const refreshKnowledgeIndex = async (db: DatabaseAdapter, access: IndexAccess) => {
  const scope = scopeClause("m", access);
  const selection = `FROM knowledge_index_queue q JOIN memos m ON m.id=q.memo_id
    JOIN memo_contents c ON c.memo_id=q.memo_id WHERE q.workspace_id=? AND m.workspace_id=q.workspace_id
    AND m.is_deleted=0 AND ${scope.sql}`;
  const rows = await db
    .prepare(
      `SELECT m.id,q.generation,c.revision,c.content_json,c.content_markdown
    ${selection} ORDER BY q.memo_id LIMIT ?`,
    )
    .bind(access.workspaceId, ...scope.values, batchSize)
    .all<DirtyMemo>();
  for (const row of rows.results) await updateMemoIndex(db, access.workspaceId, row);
  return Boolean(
    await db
      .prepare(`SELECT 1 ${selection} LIMIT 1`)
      .bind(access.workspaceId, ...scope.values)
      .first(),
  );
};

const assertVisible = async (db: DatabaseAdapter, access: IndexAccess, id: string) => {
  const scope = scopeClause("m", access);
  if (
    !(await db
      .prepare(`SELECT 1 FROM memos m WHERE id=? AND workspace_id=? AND is_deleted=0 AND ${scope.sql}`)
      .bind(id, access.workspaceId, ...scope.values)
      .first())
  )
    throw new AppError("not_found", "Note not found", 404);
};

type Hit = { memoId: string; title: string; paragraph: number; text: string; revision: number };
const paged = <T>(rows: T[], limit: number) => ({ values: rows.slice(0, limit), hasMore: rows.length > limit });
export const getNoteBacklinks = async (db: DatabaseAdapter, access: IndexAccess, input: unknown) => {
  const { memoId, limit, offset } = validate(backlinkSchema, input);
  await assertVisible(db, access, memoId);
  const indexPending = await refreshKnowledgeIndex(db, access);
  const scope = scopeClause("m", access);
  const targetScope = scopeClause("target", access);
  const rows = await db
    .prepare(
      `SELECT m.id memoId,coalesce(m.title,'') title,p.paragraph,p.text,p.revision
    FROM knowledge_mentions k JOIN knowledge_paragraphs p ON p.memo_id=k.memo_id AND p.paragraph=k.paragraph
    JOIN memos m ON m.id=k.memo_id JOIN memos target ON target.id=k.target_id
    WHERE k.workspace_id=? AND k.target_id=? AND m.workspace_id=k.workspace_id AND m.is_deleted=0 AND ${scope.sql}
      AND target.workspace_id=k.workspace_id AND target.is_deleted=0 AND ${targetScope.sql}
    ORDER BY m.updated_at DESC,m.id,p.paragraph LIMIT ? OFFSET ?`,
    )
    .bind(access.workspaceId, memoId, ...scope.values, ...targetScope.values, limit + 1, offset)
    .all<Hit>();
  const page = paged(rows.results, limit);
  return { hits: page.values, hasMore: page.hasMore, indexPending };
};

// In binary collation, [name + "/", name + "0") selects exactly descendants.
const nameMatch = (field: string, tag: string, descendants: boolean) =>
  descendants
    ? { sql: `(${field}=? OR (${field}>=? AND ${field}<?))`, values: [tag, tag + "/", tag + "0"] }
    : { sql: `${field}=?`, values: [tag] };
export const findTaggedParagraphs = async (db: DatabaseAdapter, access: IndexAccess, input: unknown) => {
  const { tags, descendants, limit, offset } = validate(searchSchema, input);
  const [first, ...other] = [...new Set(tags)];
  const initial = nameMatch("k.name", first!, descendants);
  const extra = other.map((t) => nameMatch("x.name", t, descendants));
  const indexPending = await refreshKnowledgeIndex(db, access);
  const scope = scopeClause("m", access);
  const rows = await db
    .prepare(
      `SELECT DISTINCT m.id memoId,coalesce(m.title,'') title,p.paragraph,p.text,p.revision,m.updated_at
    FROM knowledge_inline_tags k JOIN knowledge_paragraphs p ON p.memo_id=k.memo_id AND p.paragraph=k.paragraph
    JOIN memos m ON m.id=k.memo_id WHERE k.workspace_id=? AND m.workspace_id=k.workspace_id AND m.is_deleted=0
      AND ${scope.sql} AND ${initial.sql}
      ${extra
        .map(
          (x) => `AND EXISTS (SELECT 1 FROM knowledge_inline_tags x WHERE x.memo_id=k.memo_id
        AND x.paragraph=k.paragraph AND ${x.sql})`,
        )
        .join(" ")}
    ORDER BY m.updated_at DESC,m.id,p.paragraph LIMIT ? OFFSET ?`,
    )
    .bind(
      access.workspaceId,
      ...scope.values,
      ...initial.values,
      ...extra.flatMap((x) => x.values),
      limit + 1,
      offset,
    )
    .all<Hit>();
  const page = paged(rows.results, limit);
  return { hits: page.values, hasMore: page.hasMore, indexPending };
};

export const listKnowledgeTags = async (db: DatabaseAdapter, access: IndexAccess, input: unknown) => {
  const { limit, offset, query, exact } = validate(listSchema, input);
  const indexPending = await refreshKnowledgeIndex(db, access);
  const scope = scopeClause("m", access);
  const usageJoin = (
    table: string,
  ) => `FROM ${table} t JOIN memos m ON m.id=t.memo_id AND m.workspace_id=t.workspace_id
    WHERE t.workspace_id=n.workspace_id AND t.name=n.name AND m.is_deleted=0 AND ${scope.sql}`;
  // Only aggregate selected names. EXISTS on the indexed catalog/uses excludes inaccessible and orphan names.
  const rows = await db
    .prepare(
      `WITH candidates AS MATERIALIZED (
    SELECT n.name,n.workspace_id FROM knowledge_tag_names n WHERE n.workspace_id=? AND ${exact ? "n.name=?" : "instr(lower(n.name),lower(?))>0"}
      AND (EXISTS(SELECT 1 ${usageJoin("knowledge_inline_tags")}) OR EXISTS(SELECT 1 ${usageJoin("memo_tags")}))
      ORDER BY n.name LIMIT ? OFFSET ?
  ), uses AS (
    SELECT n.name,t.memo_id,0 doc,1 para,t.occurrences hits FROM candidates n JOIN knowledge_inline_tags t
    ON t.workspace_id=n.workspace_id AND t.name=n.name JOIN memos m ON m.id=t.memo_id AND m.workspace_id=n.workspace_id
    WHERE m.is_deleted=0 AND ${scope.sql}
    UNION ALL SELECT n.name,t.memo_id,1,0,0 FROM candidates n JOIN memo_tags t ON t.workspace_id=n.workspace_id AND t.name=n.name
    JOIN memos m ON m.id=t.memo_id AND m.workspace_id=n.workspace_id WHERE m.is_deleted=0 AND ${scope.sql}
  ), visible_defs AS (
    SELECT d.name,d.description,d.source_memo_id,m.title source_title FROM knowledge_tag_definitions d JOIN candidates n
      ON n.name=d.name AND n.workspace_id=d.workspace_id LEFT JOIN memos m ON m.id=d.source_memo_id AND m.workspace_id=n.workspace_id
    WHERE (d.source_memo_id IS NULL AND ?=1) OR (m.id IS NOT NULL AND m.is_deleted=0 AND ${scope.sql})
  )
  SELECT u.name,SUM(u.doc) documentCount,SUM(u.para) paragraphCount,SUM(u.hits) occurrenceCount,
    COUNT(DISTINCT u.memo_id) memoCount,vd.description,vd.source_memo_id sourceMemoId,vd.source_title sourceTitle
    FROM uses u LEFT JOIN visible_defs vd ON vd.name=u.name GROUP BY u.name ORDER BY u.name`,
    )
    .bind(
      access.workspaceId,
      exact ?? query,
      ...scope.values,
      ...scope.values,
      limit + 1,
      offset,
      ...scope.values,
      ...scope.values,
      access.allowedIds === null ? 1 : 0,
      ...scope.values,
    )
    .all();
  const page = paged(rows.results, limit);
  return { tags: page.values, hasMore: page.hasMore, indexPending };
};

export const setTagDefinition = async (db: DatabaseAdapter, workspaceId: string, input: unknown) => {
  const { name, description, sourceMemoId } = validate(definitionSchema, input);
  if (sourceMemoId) await assertVisible(db, { workspaceId, allowedIds: null }, sourceMemoId);
  await db
    .prepare(
      `INSERT INTO knowledge_tag_definitions(workspace_id,name,description,source_memo_id)
    VALUES(?,?,?,?) ON CONFLICT(workspace_id,name) DO UPDATE SET description=excluded.description,source_memo_id=excluded.source_memo_id`,
    )
    .bind(workspaceId, name, description, sourceMemoId ?? null)
    .run();
  return { ok: true };
};
