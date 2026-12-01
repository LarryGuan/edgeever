import { AppError } from "./app-error";
import { findTaggedParagraphs, getNoteBacklinks, listKnowledgeTags } from "./knowledge-index";
import type { DatabaseAdapter } from "./storage-contract";

const paging = {
  limit: { type: "integer", minimum: 1, maximum: 100 },
  offset: { type: "integer", minimum: 0 },
};
export const knowledgeIndexMcpTools = [
  {
    name: "list_knowledge_tags",
    description:
      "List document and inline tags with visible usage counts and permitted usage notes. While indexPending is true the response covers a partial backfill; request the first page again before reporting a complete inventory.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { query: { type: "string" }, exact: { type: "string" }, ...paging },
    },
  },
  {
    name: "search_tagged_paragraphs",
    description:
      "Find visible prose paragraphs carrying all the supplied inline tags in the same paragraph. Set descendants to include children such as 产品/SCRM under 产品. indexPending means more source notes are being indexed.",
    inputSchema: {
      type: "object",
      required: ["tags"],
      additionalProperties: false,
      properties: {
        tags: { type: "array", minItems: 1, maxItems: 12, items: { type: "string" } },
        descendants: { type: "boolean" },
        ...paging,
      },
    },
  },
  {
    name: "get_note_backlinks",
    description:
      "List visible paragraphs that explicitly link to the selected readable note ID. A mention alone expresses no role. indexPending indicates partial results.",
    inputSchema: {
      type: "object",
      required: ["memoId"],
      additionalProperties: false,
      properties: { memoId: { type: "string" }, ...paging },
    },
  },
] as const;

export const runKnowledgeIndexMcpTool = (
  name: string,
  args: Record<string, unknown>,
  db: DatabaseAdapter,
  workspaceId: string,
  allowedIds: readonly string[] | null,
) => {
  const access = { workspaceId, allowedIds };
  switch (name) {
    case "list_knowledge_tags":
      return listKnowledgeTags(db, access, args);
    case "search_tagged_paragraphs":
      return findTaggedParagraphs(db, access, args);
    case "get_note_backlinks":
      return getNoteBacklinks(db, access, args);
    default:
      throw new AppError("unknown_tool", "Unknown knowledge index tool");
  }
};
