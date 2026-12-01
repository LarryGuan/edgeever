import { TagRenameSchema } from "@edgeever/shared";
import { getMcpNotebookScope } from "./mcp-notebook-scope";
import type { AppContext } from "./api-context";
import { findTaggedParagraphs, getNoteBacklinks, listKnowledgeTags, setTagDefinition } from "./knowledge-index";
import { AppError } from "./app-error";
import { zValidator } from "@hono/zod-validator";
import type { Hono } from "hono";
import type { AppEnv } from "./api-context";
import {
  getActorLabel,
  getAuditActor,
  getWorkspaceId,
  requireScopes,
  requireUser,
} from "./request-auth";
import {
  listTagSummaries,
  updateTagAcrossMemos,
} from "./tag-service";

const decodeTagParam = (value: string) => {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
};

export const registerTagRoutes = (app: Hono<AppEnv>) => {
  const access = (c: AppContext) => {
    const scope = getMcpNotebookScope(c.get("auth"));
    return { workspaceId: getWorkspaceId(c), allowedIds: scope.restricted ? scope.allowedIds : null };
  };
  app.get("/api/v1/knowledge/tags", async c => {
    const denied = requireScopes(c, "read:memos", "read:tags");
    if (denied) return denied;
    return c.json(await listKnowledgeTags(c.env.storage.db, access(c), c.req.query()));
  });
  app.get("/api/v1/knowledge/paragraphs", async c => {
    const denied = requireScopes(c, "read:memos");
    if (denied) return denied;
    return c.json(await findTaggedParagraphs(c.env.storage.db, access(c), {
      ...c.req.query(), tags: c.req.queries("tag"), descendants: ["true","1"].includes(c.req.query("descendants") ?? ""),
    }));
  });
  app.get("/api/v1/knowledge/backlinks/:memoId", async c => {
    const denied = requireScopes(c, "read:memos");
    if (denied) return denied;
    return c.json(await getNoteBacklinks(c.env.storage.db, access(c), { ...c.req.query(), memoId: c.req.param("memoId") }));
  });
  app.put("/api/v1/knowledge/tag-definition", async c => {
    const denied = requireScopes(c, "write:tags", "read:memos") ?? requireUser(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => { throw new AppError("invalid_request", "Expected a JSON tag definition"); });
    return c.json(await setTagDefinition(c.env.storage.db, getWorkspaceId(c), body));
  });
  app.get("/api/v1/tags", async (c) => {
    const denied = requireScopes(c, "read:tags");
    if (denied) return denied;

    return c.json({ tags: await listTagSummaries(c.env.storage.db, getWorkspaceId(c)) });
  });

  app.patch("/api/v1/tags/:tag", zValidator("json", TagRenameSchema), async (c) => {
    const denied = requireScopes(c, "write:tags");
    if (denied) return denied;

    const updated = await updateTagAcrossMemos(
      c.env.storage.db,
      getWorkspaceId(c),
      decodeTagParam(c.req.param("tag")),
      c.req.valid("json").name,
      getAuditActor(c),
      getActorLabel(c)
    );
    return c.json({ ok: true, updated });
  });

  app.delete("/api/v1/tags/:tag", async (c) => {
    const denied = requireScopes(c, "write:tags");
    if (denied) return denied;

    const updated = await updateTagAcrossMemos(
      c.env.storage.db,
      getWorkspaceId(c),
      decodeTagParam(c.req.param("tag")),
      null,
      getAuditActor(c),
      getActorLabel(c)
    );
    return c.json({ ok: true, updated });
  });
};
