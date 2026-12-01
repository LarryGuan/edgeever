import { z } from "zod";
import { AppError } from "./app-error";
import type { AuthContext } from "./api-context";
import { createId, parseJsonArray } from "./entity-utils";
import { getMcpNotebookScope } from "./mcp-notebook-scope";
import type { DatabaseAdapter } from "./storage-contract";

const presets = [
  { key: "person", name: "人物", description: "可唯一识别的人物" },
  { key: "organization", name: "组织", description: "公司、团队或其他组织" },
  { key: "project", name: "项目", description: "有目标与参与者的项目" },
  { key: "product", name: "产品", description: "产品或服务" },
  { key: "topic", name: "专题", description: "持续整理的研究主题" },
];

const id = z.string().trim().min(1).max(180);
const name = z.string().trim().min(1).max(120);
const description = z.string().trim().max(2000);
const date = z.string().date();
const optionalDate = date.nullish().transform((value) => value ?? "");
export const knowledgeInputs = {
  type: z.object({ name, description: description.default("") }).strict(),
  relationType: z
    .object({
      name,
      description: description.default(""),
      fromType: id,
      toType: id,
      roles: z.array(name).max(32).default([]),
    })
    .strict(),
  object: z
    .object({ typeKey: id, aliases: z.array(name).max(32).default([]), description: description.default("") })
    .strict(),
  relation: z
    .object({
      kind: id,
      fromId: id,
      toId: id,
      sourceId: id,
      role: name.optional(),
      validFrom: optionalDate,
      validTo: optionalDate,
    })
    .strict(),
  end: z.object({ validTo: date.nullable() }).strict(),
  rule: z.object({ memoId: id.nullable(), notebookId: id.optional() }).strict(),
  search: z.object({ q: z.string().trim().max(200).default(""), typeKey: id.optional() }),
  paths: z.object({ memoId: id, role: name.default("负责人"), on: date.optional() }),
  page: z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
  }),
};

export function validated<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError("invalid_input", result.error.issues[0]?.message ?? "Invalid input", 400);
  }
  return result.data;
}

const missing = () => new AppError("not_found", "Record not found", 404);
const conflict = (message: string) => new AppError("conflict", message, 409);

// Every endpoint, relation, and evidence memo is joined to this request's current visibility.
const visibleMemos = `visible AS NOT MATERIALIZED (
  SELECT m.id,m.title,m.notebook_id,m.workspace_id FROM memos m
  WHERE m.workspace_id=? AND m.is_deleted=0
    AND (? IS NULL OR m.notebook_id IN (SELECT value FROM json_each(?)))
)`;
const visibleRelations = `edges AS NOT MATERIALIZED (
  SELECT r.id,r.kind,t.name kindName,t.description kindDescription,r.from_id fromId,a.title fromTitle,r.to_id toId,b.title toTitle,r.role,
    r.source_id sourceId,s.title sourceTitle,r.source_revision sourceRevision,
    ms.revision currentSourceRevision,r.valid_from validFrom,r.valid_to validTo
  FROM knowledge_relations r
  JOIN knowledge_relation_types t ON t.key=r.kind AND t.workspace_id IN ('',r.workspace_id)
  JOIN visible a ON a.id=r.from_id AND a.workspace_id=r.workspace_id
  JOIN visible b ON b.id=r.to_id
  JOIN visible s ON s.id=r.source_id
  JOIN memo_contents ms ON ms.memo_id=s.id
  WHERE r.revoked=0 AND r.workspace_id=?
)`;
type Edge = {
  id: string;
  kind: string;
  kindName: string;
  kindDescription: string;
  fromId: string;
  fromTitle: string | null;
  toId: string;
  toTitle: string | null;
  role: string;
  sourceId: string;
  sourceTitle: string | null;
  sourceRevision: number;
  currentSourceRevision: number;
  validFrom: string;
  validTo: string;
};
const edgeFields: (keyof Edge)[] = [
  "id",
  "kind",
  "kindName",
  "kindDescription",
  "fromId",
  "fromTitle",
  "toId",
  "toTitle",
  "role",
  "sourceId",
  "sourceTitle",
  "sourceRevision",
  "currentSourceRevision",
  "validFrom",
  "validTo",
];
const edgeJson = (alias: "a" | "b") => "json_object(" + edgeFields.map((f) => `'${f}',${alias}.${f}`).join(",") + ")";
type ObjectRow = {
  memoId: string;
  title: string | null;
  notebookId: string;
  typeKey: string;
  typeName: string | null;
  typeDescription: string | null;
  aliasesJson: string;
  description: string;
};
const objectFields =
  "v.id memoId,v.title,v.notebook_id notebookId,o.type_key typeKey,t.name typeName,t.description typeDescription,o.aliases_json aliasesJson,o.description";
const objectTables = `knowledge_objects o JOIN visible v ON v.id=o.memo_id AND v.workspace_id=o.workspace_id
  LEFT JOIN knowledge_types t ON t.workspace_id=o.workspace_id AND t.key=o.type_key`;
function toObject({ aliasesJson, typeName, typeDescription, ...fields }: ObjectRow) {
  const preset = presets.find((type) => type.key === fields.typeKey);
  return {
    ...fields,
    typeName: typeName ?? preset?.name,
    typeDescription: typeDescription ?? preset?.description,
    aliases: parseJsonArray(aliasesJson),
  };
}

export function knowledgeService(db: DatabaseAdapter, auth: AuthContext) {
  const ws = auth.workspaceId;
  const scope = getMcpNotebookScope(auth);
  const allowed = scope.restricted ? JSON.stringify(scope.allowedIds) : null;
  const visibility = [ws, allowed, allowed];
  const withEdges = "WITH " + visibleMemos + "," + visibleRelations;

  async function visibleMemo(memoId: string) {
    const memo = await db
      .prepare(
        "WITH " +
          visibleMemos +
          " SELECT v.id,v.title,c.revision FROM visible v JOIN memo_contents c ON c.memo_id=v.id WHERE v.id=?",
      )
      .bind(...visibility, memoId)
      .first<{ id: string; title: string | null; revision: number }>();
    if (!memo) throw missing();
    return memo;
  }
  async function types() {
    // Type administration is exposed only to the interactive workspace.
    const custom = await db
      .prepare("SELECT key,name,description FROM knowledge_types WHERE workspace_id=? ORDER BY name")
      .bind(ws)
      .all<{ key: string; name: string; description: string }>();
    return { types: [...presets, ...custom.results] };
  }
  async function addType(input: unknown) {
    const item = validated(knowledgeInputs.type, input);
    if (presets.some((p) => p.name === item.name)) throw conflict("Type name already exists");
    const key = createId("kt");
    await db
      .prepare(
        "INSERT INTO knowledge_types(workspace_id,key,name,description) VALUES(?,?,?,?) ON CONFLICT(workspace_id,name) DO NOTHING",
      )
      .bind(ws, key, item.name, item.description)
      .run();
    const saved = await db
      .prepare("SELECT key,name,description FROM knowledge_types WHERE workspace_id=? AND name=?")
      .bind(ws, item.name)
      .first();
    if (saved?.key !== key) throw conflict("Type name already exists");
    return { type: saved };
  }
  async function relationTypes() {
    const rows = await db
      .prepare(
        `SELECT key,name,description,from_type fromType,
      to_types_json toJson,roles_json rolesJson,role_mode roleMode,(workspace_id='') builtin
      FROM knowledge_relation_types WHERE workspace_id IN ('',?) ORDER BY (workspace_id='') DESC,name`,
      )
      .bind(ws)
      .all<{
        key: string;
        name: string;
        description: string;
        fromType: string;
        toJson: string;
        rolesJson: string;
        roleMode: string;
        builtin: number;
      }>();
    return {
      types: rows.results.map(({ toJson, rolesJson, builtin, ...fields }) => ({
        ...fields,
        toTypes: parseJsonArray(toJson),
        roles: parseJsonArray(rolesJson),
        builtin: !!builtin,
      })),
    };
  }
  async function relationTypeInput(input: unknown) {
    const item = validated(knowledgeInputs.relationType, input);
    const known = new Set((await types()).types.map((t) => t.key));
    if (!known.has(item.fromType) || !known.has(item.toType)) {
      throw new AppError("invalid_type", "Unknown endpoint type");
    }
    const roles = [...new Set(item.roles)];
    return {
      ...item,
      rolesJson: JSON.stringify(roles),
      toJson: JSON.stringify([item.toType]),
      roleMode: roles.length ? "optional" : "none",
    };
  }
  async function addRelationType(input: unknown) {
    const item = await relationTypeInput(input);
    const key = createId("krt");
    const saved = await db
      .prepare(
        `INSERT INTO knowledge_relation_types(workspace_id,key,name,description,from_type,to_types_json,roles_json,role_mode)
      SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM knowledge_relation_types WHERE workspace_id IN ('',?) AND name=?)
      ON CONFLICT DO NOTHING RETURNING key`,
      )
      .bind(
        ws,
        key,
        item.name,
        item.description,
        item.fromType,
        item.toJson,
        item.rolesJson,
        item.roleMode,
        ws,
        item.name,
      )
      .first();
    if (!saved) throw conflict("Relation type name already exists");
    return { key };
  }
  async function updateRelationType(key: string, input: unknown) {
    const item = await relationTypeInput(input);
    if (
      !(await db
        .prepare("SELECT key FROM knowledge_relation_types WHERE workspace_id=? AND key=?")
        .bind(ws, key)
        .first())
    ) {
      throw missing();
    }
    const saved = await db
      .prepare(
        `UPDATE knowledge_relation_types SET name=?,description=?,from_type=?,to_types_json=?,roles_json=?,role_mode=?
      WHERE workspace_id=? AND key=?
      AND NOT EXISTS(SELECT 1 FROM knowledge_relation_types WHERE workspace_id IN ('',?) AND name=? AND key<>?)
      AND NOT EXISTS(SELECT 1 FROM knowledge_relations r JOIN knowledge_objects a ON a.memo_id=r.from_id
        JOIN knowledge_objects b ON b.memo_id=r.to_id WHERE r.workspace_id=? AND r.kind=? AND r.revoked=0
        AND (a.type_key<>? OR b.type_key<>? OR (r.role<>'' AND r.role NOT IN (SELECT value FROM json_each(?))))) RETURNING key`,
      )
      .bind(
        item.name,
        item.description,
        item.fromType,
        item.toJson,
        item.rolesJson,
        item.roleMode,
        ws,
        key,
        ws,
        item.name,
        key,
        ws,
        key,
        item.fromType,
        item.toType,
        item.rolesJson,
      )
      .first();
    if (!saved) throw conflict("The name already exists or the requested change conflicts with a recorded fact");
    return { key };
  }
  async function search(input: unknown) {
    const { q, typeKey } = validated(knowledgeInputs.search, input);
    const { limit, offset } = validated(knowledgeInputs.page, input);
    const found = await db
      .prepare(
        `WITH ${visibleMemos} SELECT ${objectFields}
      FROM ${objectTables}
      WHERE o.workspace_id=? AND (? IS NULL OR o.type_key=?)
      AND (?='' OR instr(lower(COALESCE(v.title,'')),lower(?))>0 OR EXISTS(
        SELECT 1 FROM json_each(o.aliases_json) alias WHERE instr(lower(alias.value),lower(?))>0))
      ORDER BY CASE WHEN lower(v.title)=lower(?) THEN 0 ELSE 1 END,v.title COLLATE NOCASE,v.id LIMIT ? OFFSET ?`,
      )
      .bind(...visibility, ws, typeKey ?? null, typeKey ?? null, q, q, q, q, limit + 1, offset)
      .all<ObjectRow>();
    return { objects: found.results.slice(0, limit).map(toObject), hasMore: found.results.length > limit };
  }
  async function detail(memoId: string, input: unknown = {}) {
    const memo = await visibleMemo(memoId);
    const { limit, offset } = validated(knowledgeInputs.page, input);
    const object = await db
      .prepare(
        `WITH ${visibleMemos} SELECT ${objectFields} FROM ${objectTables} WHERE o.workspace_id=? AND o.memo_id=?`,
      )
      .bind(...visibility, ws, memoId)
      .first<ObjectRow>();
    const rels = await db
      .prepare(
        withEdges + " SELECT * FROM edges WHERE fromId=? OR toId=? OR sourceId=? ORDER BY id LIMIT ? OFFSET ?",
      )
      .bind(...visibility, ws, memoId, memoId, memoId, limit + 1, offset)
      .all<Edge>();
    return {
      memo,
      object: object ? toObject(object) : null,
      relations: rels.results.slice(0, limit),
      hasMore: rels.results.length > limit,
    };
  }
  async function saveObject(memoId: string, input: unknown) {
    const item = validated(knowledgeInputs.object, input);
    await visibleMemo(memoId);
    if (!(await types()).types.some((t) => t.key === item.typeKey)) {
      throw new AppError("invalid_type", "Unknown object type");
    }
    const saved = await db
      .prepare(
        `INSERT INTO knowledge_objects(workspace_id,memo_id,type_key,aliases_json,description)
      VALUES(?,?,?,?,?) ON CONFLICT(memo_id) DO UPDATE SET type_key=excluded.type_key, aliases_json=excluded.aliases_json,description=excluded.description
      WHERE knowledge_objects.workspace_id=excluded.workspace_id AND (knowledge_objects.type_key=excluded.type_key
        OR NOT EXISTS(SELECT 1 FROM knowledge_relations r WHERE r.workspace_id=excluded.workspace_id AND (r.from_id=excluded.memo_id OR r.to_id=excluded.memo_id) AND r.revoked=0))
      RETURNING memo_id`,
      )
      .bind(ws, memoId, item.typeKey, JSON.stringify([...new Set(item.aliases)]), item.description)
      .first();
    if (!saved) throw conflict("Changing this type would invalidate a recorded relation");
    return detail(memoId);
  }
  async function addRelation(input: unknown) {
    const r = validated(knowledgeInputs.relation, input);
    if (r.fromId === r.toId || (r.validFrom && r.validTo && r.validFrom > r.validTo)) {
      throw new AppError("invalid_relation", "Check relation endpoints and dates");
    }
    await Promise.all([visibleMemo(r.fromId), visibleMemo(r.toId), visibleMemo(r.sourceId)]);
    const role = r.role ?? "";
    const relationId = createId("kr");
    const insertRelation = db
      .prepare(
        `INSERT INTO knowledge_relations(id,workspace_id,kind,from_id,to_id,role,source_id,source_revision,valid_from,valid_to,created_by)
      SELECT ?,?, ?,a.memo_id,b.memo_id,?,s.id,c.revision,?,?,?
      FROM knowledge_objects a JOIN knowledge_objects b ON b.workspace_id=a.workspace_id
      JOIN knowledge_relation_types t ON t.key=? AND t.workspace_id IN ('',a.workspace_id)
      JOIN memos s ON s.id=? AND s.workspace_id=a.workspace_id AND s.is_deleted=0 JOIN memo_contents c ON c.memo_id=s.id
      JOIN memos m ON m.id=a.memo_id AND m.is_deleted=0 JOIN memos n ON n.id=b.memo_id AND n.is_deleted=0
      WHERE a.workspace_id=? AND a.memo_id=? AND b.memo_id=? AND a.type_key=t.from_type
        AND b.type_key IN (SELECT value FROM json_each(t.to_types_json))
        AND (t.role_mode<>'required' OR ?<>'') AND (t.role_mode<>'none' OR ?='')
        AND (?='' OR json_array_length(t.roles_json)=0 OR ? IN (SELECT value FROM json_each(t.roles_json)))
      ON CONFLICT DO NOTHING`,
      )
      .bind(
        relationId,
        ws,
        r.kind,
        role,
        r.validFrom,
        r.validTo,
        auth.actorId ?? auth.username,
        r.kind,
        r.sourceId,
        ws,
        r.fromId,
        r.toId,
        role,
        role,
        role,
        role,
      );
    // Use the exact state that produced source_revision, including closely spaced edits
    // skipped by the regular history throttle. Invalid or repeated inserts have no new ID.
    const captureEvidence = db.prepare(`INSERT INTO memo_revisions
      (id,memo_id,revision,title,tags_json,content_json,content_markdown,content_text,content_hash,created_by)
      SELECT ?,m.id,c.revision,m.title,m.tags_json,c.content_json,c.content_markdown,c.content_text,c.content_hash,r.created_by
      FROM knowledge_relations r JOIN memos m ON m.id=r.source_id AND m.workspace_id=r.workspace_id
      JOIN memo_contents c ON c.memo_id=m.id AND c.revision=r.source_revision
      WHERE r.id=? AND r.workspace_id=? AND NOT EXISTS
        (SELECT 1 FROM memo_revisions h WHERE h.memo_id=m.id AND h.revision=c.revision)`)
      .bind(createId("rev"), relationId, ws);
    await db.batch([insertRelation, captureEvidence]);
    const existing = await db
        .prepare(
          "SELECT id FROM knowledge_relations WHERE workspace_id=? AND kind=? AND from_id=? AND to_id=? AND role=? AND source_id=? AND valid_from=? AND valid_to=? AND revoked=0",
        )
        .bind(ws, r.kind, r.fromId, r.toId, role, r.sourceId, r.validFrom, r.validTo)
        .first<{ id: string }>();
    if (!existing) {
      throw new AppError("invalid_relation", "Choose compatible object types and role for this relation");
    }
    return { relation: await edge(existing.id) };
  }
  async function edge(edgeId: string) {
    const row = await db
      .prepare(withEdges + " SELECT * FROM edges WHERE id=?")
      .bind(...visibility, ws, edgeId)
      .first<Edge>();
    if (!row) throw missing();
    return row;
  }
  async function endRelation(edgeId: string, input: unknown) {
    const r = await edge(edgeId);
    const { validTo } = validated(knowledgeInputs.end, input);
    if (validTo && r.validFrom && validTo < r.validFrom) throw new AppError("invalid_date", "End predates start");
    try {
      await db
        .prepare("UPDATE knowledge_relations SET valid_to=? WHERE workspace_id=? AND id=? AND revoked=0")
        .bind(validTo ?? "", ws, edgeId)
        .run();
    } catch (e) {
      if (String(e).includes("UNIQUE constraint")) throw conflict("This relation already exists");
      throw e;
    }
    return { relation: await edge(edgeId) };
  }
  async function revokeRelation(edgeId: string) {
    await edge(edgeId);
    await db
      .prepare("UPDATE knowledge_relations SET revoked=1 WHERE workspace_id=? AND id=?")
      .bind(ws, edgeId)
      .run();
    return { ok: true };
  }
  async function paths(input: unknown) {
    const { memoId, role, on } = validated(knowledgeInputs.paths, input);
    const { limit, offset } = validated(knowledgeInputs.page, input);
    await visibleMemo(memoId);
    const day = on ?? new Date().toISOString().slice(0, 10);
    const dates = (alias: string) =>
      `(${alias}.validFrom='' OR ${alias}.validFrom<=?) AND (${alias}.validTo='' OR ${alias}.validTo>=?)`;
    const pairs = await db
      .prepare(
        withEdges +
          `, first_hop AS (
        SELECT a.toId project, MIN(a.id) id FROM edges a
        WHERE a.fromId=? AND a.kind='role' AND a.role=? AND ${dates("a")} GROUP BY a.toId
      ), second_hop AS (
        SELECT b.fromId project,b.toId product,MIN(b.id) id FROM edges b
        WHERE b.fromId IN (SELECT project FROM first_hop) AND b.kind='product' AND ${dates("b")}
        GROUP BY b.fromId,b.toId
      ) SELECT ${edgeJson("a")} firstEdge, ${edgeJson("b")} secondEdge
      FROM first_hop f JOIN second_hop s ON s.project=f.project
      JOIN edges a ON a.id=f.id JOIN edges b ON b.id=s.id ORDER BY f.project,s.product LIMIT ? OFFSET ?`,
      )
      .bind(...visibility, ws, memoId, role, day, day, day, day, limit + 1, offset)
      .all<{ firstEdge: string; secondEdge: string }>();
    return {
      paths: pairs.results.slice(0, limit).map((p) => ({
        first: JSON.parse(p.firstEdge) as Edge,
        second: JSON.parse(p.secondEdge) as Edge,
      })),
      hasMore: pairs.results.length > limit,
    };
  }
  async function rules(notebookId?: string) {
    const roots = scope.restricted
      ? (auth.mcpNotebookRootIds ?? (auth.mcpNotebookId ? [auth.mcpNotebookId] : []))
      : notebookId
      ? [notebookId]
      : [];
    const row = await db
      .prepare(
        `WITH ${visibleMemos}
      SELECT v.id memoId,v.title,c.revision,r.scope_key scopeKey FROM knowledge_rules r JOIN visible v ON v.id=r.memo_id AND v.workspace_id=r.workspace_id
      JOIN memo_contents c ON c.memo_id=v.id WHERE r.workspace_id=? AND
      (r.scope_key='' OR r.scope_key IN (SELECT value FROM json_each(?)))
      ORDER BY (r.scope_key=''),r.scope_key LIMIT 1`,
      )
      .bind(...visibility, ws, JSON.stringify(roots))
      .first<{ memoId: string; title: string; revision: number; scopeKey: string }>();
    return { rule: row };
  }
  async function saveRule(input: unknown) {
    const { memoId, notebookId } = validated(knowledgeInputs.rule, input);
    if (
      notebookId &&
      !(await db
        .prepare("SELECT id FROM notebooks WHERE id=? AND workspace_id=? AND is_deleted=0")
        .bind(notebookId, ws)
        .first())
    ) {
      throw missing();
    }
    if (memoId) {
      await visibleMemo(memoId);
      await db
        .prepare(
          "INSERT INTO knowledge_rules(workspace_id,scope_key,memo_id) VALUES(?,?,?) ON CONFLICT(workspace_id,scope_key) DO UPDATE SET memo_id=excluded.memo_id",
        )
        .bind(ws, notebookId ?? "", memoId)
        .run();
    } else {
      await db
        .prepare("DELETE FROM knowledge_rules WHERE workspace_id=? AND scope_key=?")
        .bind(ws, notebookId ?? "")
        .run();
    }
    return rules(notebookId);
  }
  return {
    types,
    addType,
    relationTypes,
    addRelationType,
    updateRelationType,
    search,
    detail,
    saveObject,
    addRelation,
    endRelation,
    revokeRelation,
    paths,
    rules,
    saveRule,
  };
}
