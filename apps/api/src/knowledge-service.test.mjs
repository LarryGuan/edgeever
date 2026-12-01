import { afterEach, beforeEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { globSync, readFileSync } from "node:fs";
import { Hono } from "hono";
import { registerKnowledgeRoutes } from "./knowledge-routes.ts";
import { registerMcpRoutes } from "./mcp-routes.ts";
import { callMcpTool } from "./mcp-tool-service.ts";
import { listMemoRevisions, shouldSnapshotMemoRevision } from "./memo-revision-service.ts";
import { knowledgeService } from "./knowledge-service.ts";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";

let sql, db, full, limited;
const user = { workspaceId: "ws_knowledge", kind: "user", actorId: "tester", username: "alice" };
beforeEach(async () => {
  sql = new Database(":memory:");
  // Exercise the same forward migration chain used for populated self-hosted workspaces.
  for (const path of globSync("migrations/*.sql").sort()) sql.exec(readFileSync(path, "utf8"));
  db = createSelfHostedStorageAdapter(sql, "/tmp/edgeever-knowledge-unused").db;
  full = knowledgeService(db, user);
  limited = knowledgeService(db, {
    ...user,
    kind: "agent",
    mcpNotebookScopeMode: "notebooks",
    mcpNotebookRootIds: ["vis"],
    mcpAllowedNotebookIds: ["vis"],
  });
  for (const [id, ws] of [["vis", user.workspaceId], ["hid", user.workspaceId], ["other", "elsewhere"]]) {
    sql.query("INSERT INTO notebooks(id,workspace_id,name) VALUES(?,?,?)").run(id, ws, id);
  }
  for (
    const [id, nb, ws] of [
      ["p", "vis", user.workspaceId],
      ["j", "vis", user.workspaceId],
      ["x", "vis", user.workspaceId],
      ["e1", "vis", user.workspaceId],
      ["e2", "vis", user.workspaceId],
      ["private", "hid", user.workspaceId],
      ["foreign", "other", "elsewhere"],
    ]
  ) {
    sql.query("INSERT INTO memos(id,notebook_id,workspace_id,title) VALUES(?,?,?,?)").run(id, nb, ws, id);
    sql.query("INSERT INTO memo_contents(memo_id,content_json,content_hash,revision) VALUES(?,'{}','hash',1)").run(id);
  }
  await full.saveObject("p", { typeKey: "person", aliases: ["孙总"], description: "人物" });
  await full.saveObject("j", { typeKey: "project" });
  await full.saveObject("x", { typeKey: "product" });
});
afterEach(() => sql.close());
const first = { kind: "role", fromId: "p", toId: "j", role: "负责人", sourceId: "e1", validFrom: "2026-01-01" };
const second = { kind: "product", fromId: "j", toId: "x", sourceId: "e2" };

test("profiles survive title changes and support custom types and aliases", async () => {
  sql.query("UPDATE memos SET title='new title' WHERE id='p'").run();
  expect((await limited.search({ q: "孙总" })).objects[0]).toMatchObject({
    memoId: "p",
    title: "new title",
    aliases: ["孙总"],
  });
  expect((await full.types()).types).toHaveLength(5);
  const { type } = await full.addType({ name: "地图", description: "地图集" });
  await full.saveObject("e1", { typeKey: type.key });
  expect((await limited.detail("e1")).object).toMatchObject({
    typeKey: type.key,
    typeName: "地图",
    typeDescription: "地图集",
  });
  await expect(full.saveObject("foreign", { typeKey: "topic" })).rejects.toThrow("Record not found");
});
test("custom predicates validate object types and roles, keep stable keys, and hide private evidence", async () => {
  const { type } = await full.addType({ name: "法规" });
  await full.saveObject("e1", { typeKey: type.key });
  const input = {
    name: "起草",
    description: "提交法规草案",
    fromType: "person",
    toType: type.key,
    roles: ["起草人", "审校"],
  };
  const { key } = await full.addRelationType(input);
  await expect(full.addRelationType(input)).rejects.toThrow("already exists");
  const fact = { kind: key, fromId: "p", toId: "e1", sourceId: "e2", role: "起草人" };
  await expect(full.addRelation({ ...fact, role: "负责人" })).rejects.toThrow("compatible");
  await expect(full.addRelation({ ...fact, toId: "j" })).rejects.toThrow("compatible");
  await full.addRelation(fact);
  await expect(full.updateRelationType(key, { ...input, toType: "project" })).rejects.toThrow("conflicts");
  await expect(full.updateRelationType(key, { ...input, roles: [] })).rejects.toThrow("conflicts");
  await full.updateRelationType(key, { ...input, name: "参与起草", roles: [...input.roles, "审议"] });
  expect((await limited.detail("p")).relations[0]).toMatchObject({
    kind: key,
    kindName: "参与起草",
    kindDescription: "提交法规草案",
  });
  await expect(full.updateRelationType("role", input)).rejects.toThrow("Record not found");
  sql.query("UPDATE memos SET notebook_id='hid' WHERE id='e2'").run();
  expect((await limited.detail("e1")).relations).toEqual([]);
});
test("typed paths require confirmed facts; expose time, endpoints and evidence revisions", async () => {
  expect((await limited.paths({ memoId: "p" })).paths).toEqual([]);
  const { relation } = await full.addRelation(first);
  expect((await full.addRelation(first)).relation.id).toBe(relation.id);
  await full.addRelation(second);
  expect((await limited.detail("e1")).relations[0].id).toBe(relation.id);
  sql.query("UPDATE memo_contents SET revision=2 WHERE memo_id='e1'").run();
  expect((await limited.detail("p")).relations[0]).toMatchObject({ sourceRevision: 1, currentSourceRevision: 2 });
  await expect(full.addRelation({ ...first, toId: "x" })).rejects.toThrow("compatible");
  await expect(full.saveObject("p", { typeKey: "topic" })).rejects.toThrow("invalidate");
  expect((await limited.paths({ memoId: "p", on: "2026-06-01" })).paths[0]).toMatchObject({
    first: { role: "负责人", sourceRevision: 1, sourceId: "e1" },
    second: { toId: "x", sourceId: "e2" },
  });
  await full.endRelation(relation.id, { validTo: "2026-06-30" });
  expect((await limited.paths({ memoId: "p", on: "2026-07-01" })).paths).toEqual([]);
  expect((await limited.paths({ memoId: "p", on: "2026-06-30" })).paths).toHaveLength(1);
  await full.revokeRelation(relation.id);
  expect((await limited.detail("p")).relations).toEqual([]);
  expect((await limited.paths({ memoId: "p", on: "2026-06-01" })).paths).toEqual([]);
});
test("scope filters every relation endpoint and evidence on both hops, including previous pages and counts", async () => {
  await full.addRelation(first);
  await full.addRelation(second);
  for (const id of ["j", "e1", "e2", "x"]) {
    sql.query("UPDATE memos SET notebook_id='hid' WHERE id=?").run(id);
    expect(await limited.paths({ memoId: "p", on: "2026-06-01" })).toEqual({ paths: [], hasMore: false });
    expect((await full.paths({ memoId: "p", on: "2026-06-01" })).paths).toHaveLength(1);
    if (id === "j" || id === "e1") expect((await limited.detail("p")).relations).toEqual([]);
    sql.query("UPDATE memos SET is_deleted=1,notebook_id='vis' WHERE id=?").run(id);
    expect((await full.paths({ memoId: "p", on: "2026-06-01" })).paths).toEqual([]);
    sql.query("UPDATE memos SET is_deleted=0 WHERE id=?").run(id);
  }
  await expect(limited.detail("private")).rejects.toThrow("Record not found");
});
test("multiple visible sources for the same two hops produce a single paged path", async () => {
  await full.addRelation(first);
  await full.addRelation({...first,sourceId:"p"});
  await full.addRelation(second);
  await full.addRelation({...second,sourceId:"x"});
  const result=await limited.paths({memoId:"p",on:"2026-06-01",limit:1});
  expect(result.paths).toHaveLength(1);
  expect(result.hasMore).toBe(false);
  expect((await limited.detail("p")).relations).toHaveLength(2);
});
test("rules are explicitly designated, revocable and cannot reveal an invisible memo", async () => {
  await full.saveRule({ memoId: "private" });
  expect((await full.rules()).rule.memoId).toBe("private");
  expect(await limited.rules()).toEqual({ rule: null });
  await full.saveRule({ memoId: "e1", notebookId: "vis" });
  expect((await limited.rules()).rule).toMatchObject({ memoId: "e1", revision: 1, scopeKey: "vis" });
  await full.saveRule({ memoId: null, notebookId: "vis" });
  expect(await limited.rules()).toEqual({ rule: null });
});

test("REST and MCP reads agree on visible evidence and reject unauthorized operations", async () => {
  const app = new Hono();
  let actor = {
    ...user,
    kind: "agent",
    scopes: ["read:memos"],
    mcpNotebookScopeMode: "notebooks",
    mcpNotebookRootIds: ["vis"],
    mcpAllowedNotebookIds: ["vis"],
  };
  app.use("*", async (c, next) => {
    c.set("auth", actor);
    await next();
  });
  app.onError((error, c) => c.json({ message: error.message }, error.status ?? 500));
  registerKnowledgeRoutes(app);
  registerMcpRoutes(app, {
    authenticateRequest: async () => actor,
    callTool: (c, auth, name, args) => callMcpTool(c, auth, name, args, {}),
  });
  const bindings = { storage: { db } };
  const rest = (path, init = {}) => app.request("/api/v1/knowledge/" + path, init, bindings);
  const mcp = async (method, params) =>
    (await (await app.request("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }, bindings)).json()).result;
  await full.addRelation(first);
  await full.addRelation({ ...second, sourceId: "private" });
  const result = await mcp("tools/call", { name: "query_knowledge_paths", arguments: { memoId: "p" } });
  expect(result.structuredContent).toEqual(await (await rest("paths?memoId=p")).json());
  expect(result.structuredContent.paths).toEqual([]);
  expect((await rest("objects/private")).status).toBe(404);
  expect((await rest("objects/p", { method: "PUT", body: "{}" })).status).toBe(403);
  expect((await rest("types")).status).toBe(403);
  expect((await rest("relation-types")).status).toBe(403);
  const tools = (await mcp("tools/list", {})).tools.map((t) => t.name);
  expect(tools).toContain("get_knowledge_rules");
  expect(tools).not.toContain("list_knowledge_tags");
  expect((await mcp("tools/call", { name: "list_knowledge_tags", arguments: {} })).isError).toBe(true);
  actor = { ...actor, scopes: [] };
  expect((await rest("paths?memoId=p")).status).toBe(403);
  expect((await mcp("tools/list", {})).tools.map((t) => t.name)).not.toContain("get_knowledge_object");
  actor = user;
  expect((await rest("types", { method: "POST", body: "{" })).status).toBe(400);
});

test("historical evidence selects the exact revision beyond the recent page and reports absent snapshots", async () => {
  sql.query("UPDATE memo_contents SET revision=0,content_markdown='v0' WHERE memo_id='e1'").run();
  expect((await full.addRelation(first)).relation.sourceRevision).toBe(0);
  for (let version = 1; version <= 60; version++) {
    sql.query(
      "INSERT INTO memo_revisions(id,memo_id,revision,title,tags_json,content_json,content_hash,created_by,content_markdown,content_text) VALUES(?,?,?,'Evidence','[]','{}','hash','tester',?,?)",
    )
      .run("ev" + version, "e1", version, "v" + version, "v" + version);
  }
  const visible = async () => ({ id: "e1" });
  sql.query("UPDATE memo_contents SET revision=61 WHERE memo_id='e1'").run();
  expect((await full.detail("p")).relations[0]).toMatchObject({ sourceRevision: 0, currentSourceRevision: 61 });
  const snapshots = await listMemoRevisions(db, user.workspaceId, "e1", 1, visible, false, 0);
  expect(snapshots[0]).toMatchObject({ memoId: "e1", revision: 0, contentMarkdown: "v0" });
  expect(await listMemoRevisions(db, user.workspaceId, "e1", 1, visible, false, 61)).toEqual([]);
  await expect(listMemoRevisions(db, user.workspaceId, "e1", 1, async () => null, false, 2)).rejects.toThrow(
    "not found",
  );
});

test("confirming evidence preserves v1 during rapid edits and creates exactly one snapshot", async () => {
  sql.exec(`INSERT INTO memo_revisions(id,memo_id,revision,title,content_json,content_hash,content_markdown)
    VALUES('previous','e1',0,'e1','{}','hash-v0','v0');
    UPDATE memo_contents SET revision=1,content_hash='hash-v1',content_markdown='v1',content_text='v1'
      WHERE memo_id='e1';`);
  const v1 = sql.query(`SELECT m.id,m.title,m.tags_json,c.revision,c.content_hash,c.content_markdown,c.content_text,c.content_json
    FROM memos m JOIN memo_contents c ON c.memo_id=m.id WHERE m.id='e1'`).get();
  expect(await shouldSnapshotMemoRevision(db,v1,"e1","[]","hash-v2",new Date().toISOString())).toBe(false);
  const [{relation:a},{relation:b}] = await Promise.all([full.addRelation(first),full.addRelation(first)]);
  expect(a.id).toBe(b.id);
  await full.addRelation({...first,role:"顾问"});
  sql.exec("UPDATE memo_contents SET revision=2,content_hash='hash-v2',content_markdown='v2' WHERE memo_id='e1'");
  expect((await full.addRelation(first)).relation.sourceRevision).toBe(1);
  const history=await listMemoRevisions(db,user.workspaceId,"e1",5,async()=>({id:"e1"}),false,1);
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({revision:1,contentMarkdown:"v1",contentText:"v1",contentHash:"hash-v1"});
  expect(sql.query("SELECT COUNT(*) n FROM memo_revisions WHERE memo_id='e1' AND revision=2").get().n).toBe(0);
});

test("an invalid relation has no evidence snapshot and a failed snapshot rolls back the new relation", async () => {
  await expect(full.addRelation({...first,toId:"x"})).rejects.toThrow("compatible");
  expect(sql.query("SELECT COUNT(*) n FROM memo_revisions WHERE memo_id='e1'").get().n).toBe(0);
  sql.exec("CREATE TEMP TRIGGER reject_capture BEFORE INSERT ON memo_revisions BEGIN SELECT RAISE(ABORT,'test snapshot failure'); END");
  await expect(full.addRelation(first)).rejects.toThrow("test snapshot failure");
  expect((await full.detail("p")).relations).toEqual([]);
  expect(sql.query("SELECT COUNT(*) n FROM memo_revisions WHERE memo_id='e1'").get().n).toBe(0);
});
