import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { globSync, readFileSync } from "node:fs";
import { AppError } from "./app-error.ts";
import { createMemoRecord, getMemoDetail } from "./memo-service.ts";
import { createNoteLinkTarget } from "./note-link-target.ts";
import { createSelfHostedStorageAdapter } from "./self-hosted-storage-adapter.ts";

const opened = [];
afterEach(() => opened.splice(0).forEach((db) => db.close()));

const setup = () => {
  const sqlite = new Database(":memory:");
  opened.push(sqlite);
  for (const file of globSync("migrations/*.sql").sort()) sqlite.exec(readFileSync(file, "utf8"));
  sqlite.exec(`INSERT INTO workspaces(id, name) VALUES ('paw', 'Paw');
    INSERT INTO notebooks(id, workspace_id, name) VALUES ('inbox', 'paw', 'Inbox');`);
  return { sqlite, db: createSelfHostedStorageAdapter(sqlite, "/tmp/memo-notebook-unused").db };
};

const actor = { actorType: "user", actorId: "user" };

test("a missing notebook is a 404 and leaves no memo rows", async () => {
  const { sqlite, db } = setup();
  const memosBefore = sqlite.query("SELECT COUNT(*) AS count FROM memos").get().count;
  const contentsBefore = sqlite.query("SELECT COUNT(*) AS count FROM memo_contents").get().count;
  const error = await createMemoRecord(
    db,
    "paw",
    { notebookId: "\u0001\u0005token1", title: "Video", contentMarkdown: "hello" },
    actor,
    "user",
  ).then(() => null, (caught) => caught);
  expect(error).toBeInstanceOf(AppError);
  expect(error.status).toBe(404);
  expect(error.message).toBe("Notebook not found");
  expect(sqlite.query("SELECT COUNT(*) AS count FROM memos").get().count).toBe(memosBefore);
  expect(sqlite.query("SELECT COUNT(*) AS count FROM memo_contents").get().count).toBe(contentsBefore);
});

test("a live notebook still creates the memo", async () => {
  const { db } = setup();
  const memo = await createMemoRecord(
    db,
    "paw",
    { notebookId: "inbox", title: "Video", contentMarkdown: "hello" },
    actor,
    "user",
  );
  expect(memo.notebookId).toBe("inbox");
  expect(memo.title).toBe("Video");
});

test("two overlapping link confirmations and a retry resolve to one cloud memo", async () => {
  const { db, sqlite } = setup();
  const payload = { notebookId: "inbox", title: "Project A", requestId: crypto.randomUUID() };
  const create = () => createNoteLinkTarget(db, "paw", payload, actor, "user");
  const [first, second] = await Promise.all([create(), create()]);
  expect(first.id).toBe(second.id);
  expect((await create()).id).toBe(first.id);
  expect((await getMemoDetail(db, "paw", first.id)).title).toBe(payload.title);
  expect(sqlite.query("SELECT COUNT(*) AS n FROM memos WHERE workspace_id='paw'").get().n).toBe(1);
  await expect(createNoteLinkTarget(db, "paw", { ...payload, title: "Other" }, actor, "user")).rejects.toThrow("request has changed");
  sqlite.exec("UPDATE memos SET is_deleted=1 WHERE workspace_id='paw'");
  await expect(create()).rejects.toThrow("unavailable");
  expect(sqlite.query("SELECT COUNT(*) AS n FROM memos WHERE workspace_id='paw'").get().n).toBe(1);
});
