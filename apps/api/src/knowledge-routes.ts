import type { Hono } from "hono";
import type { AppContext, AppEnv } from "./api-context";
import { AppError } from "./app-error";
import { knowledgeService } from "./knowledge-service";
import { requireScopes, requireUser } from "./request-auth";

const root = "/api/v1/knowledge";
const service = (c: AppContext) => knowledgeService(c.env.storage.db, c.get("auth"));
const readBody = async (c: AppContext) => {
  try {
    return await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw new AppError("invalid_input", "Expected a valid JSON body");
    throw error;
  }
};

export function registerKnowledgeRoutes(app: Hono<AppEnv>) {
  app.use(root + "/*", async (c, next) => {
    const denied = requireScopes(c, "read:memos");
    if (denied) return denied;
    // The v1 graph author and administrator is the interactive user. Scoped
    // agents use the read-only MCP tools, which share the same queries.
    if (c.req.method !== "GET" || [root + "/types", root + "/relation-types"].includes(c.req.path)) {
      const deniedUser = requireUser(c);
      if (deniedUser) return deniedUser;
    }
    await next();
  });
  app.get(root + "/types", async (c) => c.json(await service(c).types()));
  app.post(root + "/types", async (c) => c.json(await service(c).addType(await readBody(c)), 201));
  app.get(root + "/relation-types", async (c) => c.json(await service(c).relationTypes()));
  app.post(root + "/relation-types", async (c) => c.json(await service(c).addRelationType(await readBody(c)), 201));
  app.patch(
    `${root}/relation-types/:key` as const,
    async (c) => c.json(await service(c).updateRelationType(c.req.param("key"), await readBody(c))),
  );
  app.get(root + "/objects", async (c) => c.json(await service(c).search(c.req.query())));
  app.get(
    `${root}/objects/:memoId` as const,
    async (c) => c.json(await service(c).detail(c.req.param("memoId"), c.req.query())),
  );
  app.put(
    `${root}/objects/:memoId` as const,
    async (c) => c.json(await service(c).saveObject(c.req.param("memoId"), await readBody(c))),
  );
  app.post(root + "/relations", async (c) => c.json(await service(c).addRelation(await readBody(c)), 201));
  app.patch(
    `${root}/relations/:id` as const,
    async (c) => c.json(await service(c).endRelation(c.req.param("id"), await readBody(c))),
  );
  app.delete(`${root}/relations/:id` as const, async (c) => c.json(await service(c).revokeRelation(c.req.param("id"))));
  app.get(root + "/paths", async (c) => c.json(await service(c).paths(c.req.query())));
  app.get(root + "/rules", async (c) => c.json(await service(c).rules(c.req.query("notebookId"))));
  app.put(root + "/rules", async (c) => c.json(await service(c).saveRule(await readBody(c))));
}
