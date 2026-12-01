import { test, expect, describe } from "bun:test";
import { Database } from "bun:sqlite";
import { Hono } from "hono";
import { registerTagRoutes } from "./tag-routes";
import { callMcpTool } from "./index";
import { globSync, readFileSync } from "node:fs";
import { markdownToDoc, findInlineTags, extractKnowledgeParagraphs } from "@edgeever/shared";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter";
import { findTaggedParagraphs, listKnowledgeTags, getNoteBacklinks, refreshKnowledgeIndex, setTagDefinition } from "./knowledge-index";

const full = { workspaceId: "w", allowedIds: null };
const scoped = { workspaceId: "w", allowedIds: ["a"] };
const migration = "migrations/0100_knowledge_index.sql";
const fixture = (seed = () => {}) => {
  const s = new Database(":memory:");
  const migrations = globSync("migrations/*.sql").sort();
  for (const f of migrations.filter(f => f < "migrations/0099")) s.exec(readFileSync(f,"utf8"));
  s.exec("INSERT INTO workspaces(id,name) VALUES('w','w'),('z','z'); INSERT INTO notebooks(id,workspace_id,name) VALUES('a','w','a'),('b','w','b'),('other','z','z')");
  const body = (id, md) => s.query("UPDATE memo_contents SET content_json=?,content_markdown=?,revision=revision+1 WHERE memo_id=?")
    .run(JSON.stringify(markdownToDoc(md)),md,id);
  const note = (id, nb, md, tags = []) => {
    s.query("INSERT INTO memos(id,workspace_id,notebook_id,title,tags_json) VALUES(?,?,?,?,?)")
      .run(id,nb === "other" ? "z":"w",nb,id,JSON.stringify(tags));
    s.query("INSERT INTO memo_contents(memo_id,content_json,content_hash) VALUES(?,'{}','hash')").run(id);
    body(id,md);
  };
  seed(note);
  for (const f of migrations.filter(f => f >= "migrations/0099" && f <= migration)) s.exec(readFileSync(f,"utf8"));
  return { s, note, body, db: createSelfHostedStorageAdapter(s,"/tmp/edgeever-knowledge-index-test").db };
};

describe("knowledge paragraph index", () => {
  test("recognizes Markdown text and exact offsets; code, URLs and metadata do not create tags", () => {
    expect(findInlineTags("提问：#客户反馈 #B端产品/SCRM。")).toEqual([
      {name:"客户反馈",from:3,to:8},{name:"B端产品/SCRM",from:9,to:19},
    ]);
    const doc = markdownToDoc("---\nproperty: '#秘密'\n---\n\n# 标题\n\n**#客户反馈** #产品/SCRM。 \u0060#代码\u0060 [#外链](https://example.org/#秘密) [项目](#memo=project)\n\n\u0060\u0060\u0060js\n#代码段\n\u0060\u0060\u0060");
    const paras = extractKnowledgeParagraphs(doc);
    expect(paras.flatMap(p=>p.tags)).toEqual(["客户反馈","产品/SCRM"]);
    expect(paras.flatMap(p=>p.mentions)).toEqual(["project"]);
    expect(findInlineTags("www.test/#frag x#frag #a//b")).toEqual([]);
  });
  test("existing notes are backfilled in bounded batches with exact path and same-paragraph semantics", async () => {
    const f = fixture(note=>{
      for(let i=0;i<9;i++) note("memo"+i,"a",i===0 ? "#客户反馈 #产品/SCRM/线索 #客户反馈\n\n#产品线/测试" : "#客户反馈\n\n#产品/SCRM",i===0 ? ["客户反馈"] : []);
    });
    try {
      expect(await refreshKnowledgeIndex(f.db,full)).toBe(true);
      expect(f.s.query("select count(*) n from knowledge_index_queue WHERE workspace_id='w'").get().n).toBe(1);
      const hits = await findTaggedParagraphs(f.db,full,{tags:["产品","客户反馈"],descendants:true});
      expect(hits.indexPending).toBe(false); expect(hits.hits.map(p=>p.memoId)).toEqual(["memo0"]);
      expect((await findTaggedParagraphs(f.db,full,{tags:["产品","客户反馈"]})).hits).toHaveLength(0);
      const {tags} = await listKnowledgeTags(f.db,full,{});
      expect((await listKnowledgeTags(f.db,full,{exact:"客户反馈",limit:1})).tags.map(t=>t.name)).toEqual(["客户反馈"]);
      expect(tags.find(t=>t.name==="客户反馈")).toMatchObject({memoCount:9,documentCount:1,paragraphCount:9,occurrenceCount:10});
      const page = await listKnowledgeTags(f.db,full,{limit:1});
      expect(page.tags).toHaveLength(1); expect(page.hasMore).toBe(true);
      const next = await listKnowledgeTags(f.db,full,{limit:1,offset:1});
      expect(next.tags[0].name).not.toBe(page.tags[0].name);
    } finally { f.s.close(); }
  });
  test("filters both ends of mentions, counts, definitions and queue state by scope across move/trash/restore/edit", async () => {
    const f=fixture();
    try {
      f.note("p","a","孙延"); f.note("hidden","b","secret"); f.note("out","other","#秘密");
      f.note("day1","a","[孙延](#memo=p) #复盘\n\n[隐](#memo=hidden)"); f.note("day2","b","[sun](#memo=p) #复盘 #秘密");
      await setTagDefinition(f.db,"w",{name:"复盘",description:"internal",sourceMemoId:"hidden"});
      await expect(setTagDefinition(f.db,"w",{name:"复盘",description:"invalid",sourceMemoId:"out"})).rejects.toMatchObject({status:404});
      expect((await getNoteBacklinks(f.db,scoped,{memoId:"p"})).hits.map(h=>h.memoId)).toEqual(["day1"]);
      await expect(getNoteBacklinks(f.db,scoped,{memoId:"hidden"})).rejects.toMatchObject({status:404});
      expect((await listKnowledgeTags(f.db,scoped,{})).tags).toMatchObject([{name:"复盘",memoCount:1,description:null,sourceMemoId:null}]);
      expect((await listKnowledgeTags(f.db,full,{})).tags.find(t=>t.name==="复盘")).toMatchObject({memoCount:2,description:"internal"});
      f.s.exec("UPDATE memos SET notebook_id='b' WHERE id='day1'");
      expect((await listKnowledgeTags(f.db,scoped,{})).tags).toHaveLength(0);
      f.s.exec("UPDATE memos SET notebook_id='a', is_deleted=1 WHERE id='day1'");
      expect((await getNoteBacklinks(f.db,scoped,{memoId:"p"})).hits).toHaveLength(0);
      f.s.exec("UPDATE memos SET is_deleted=0 WHERE id='day1'");
      expect((await getNoteBacklinks(f.db,scoped,{memoId:"p"})).hits).toHaveLength(1);
      f.body("day1","#更新"); expect((await getNoteBacklinks(f.db,scoped,{memoId:"p"})).hits).toHaveLength(0);
      expect((await listKnowledgeTags(f.db,scoped,{})).tags.map(t=>t.name)).toEqual(["更新"]);
    } finally { f.s.close(); }
  });
  test("an old worker cannot resurrect an earlier paragraph after an overlapping save", async () => {
    const f=fixture(); try {
      f.note("x","a","#旧");
      let update=true;
      const db={prepare:f.db.prepare.bind(f.db),batch:async statements=>{
        if(update){update=false;f.body("x","#新");} return f.db.batch(statements);
      }};
      expect(await refreshKnowledgeIndex(db,full)).toBe(true);
      expect((await listKnowledgeTags(f.db,full,{})).tags.map(t=>t.name)).toEqual(["新"]);
    } finally {f.s.close();}
  });
  test("dictionary authoring requires an interactive session and MCP readers need both scopes", async () => {
    const f=fixture();
    try {
      f.note("day","a","#客户反馈");
      const auth = {kind:"agent",actorId:"scoped",actorType:"agent",workspaceId:"w",role:"member",
        mcpNotebookRootIds:["a"],mcpAllowedNotebookIds:["a"],mcpNotebookScopeMode:"notebooks",scopes:["write:tags","read:memos","read:tags"]};
      const app=new Hono(); app.use("*",async(c,next)=>{c.set("auth",auth); await next();});
      registerTagRoutes(app);
      const env={storage:{db:f.db}};
      const denied=await app.request("/api/v1/knowledge/tag-definition",{method:"PUT",headers:{"content-type":"application/json"},
        body:JSON.stringify({name:"客户反馈",description:"hidden", sourceMemoId:"day"})},env);
      expect(denied.status).toBe(403);
      expect(f.s.query("select count(*) n from knowledge_tag_definitions").get().n).toBe(0);
      const c={env,get:key=>key==="auth" ? auth : undefined};
      expect(await callMcpTool(c,auth,"list_knowledge_tags",{exact:"客户反馈"})).toMatchObject({tags:[{name:"客户反馈",description:null}]});
      auth.scopes=["read:memos"];
      await expect(callMcpTool(c,auth,"list_knowledge_tags",{})).rejects.toMatchObject({status:403});
    } finally { f.s.close(); }
  });
});
