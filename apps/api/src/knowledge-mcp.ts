const page = {
  limit: { type: "integer", minimum: 1, maximum: 100 },
  offset: { type: "integer", minimum: 0, maximum: 1000000 },
};
const memoId = { type: "string", minLength: 1 };
export const knowledgeMcpTools = [
  {
    name: "search_knowledge_objects",
    description: "Find object pages by name or alias, optionally filtering by object type.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: { q: { type: "string" }, typeKey: { type: "string" }, ...page },
    },
  },
  {
    name: "get_knowledge_object",
    description:
      "Read an object profile and visible confirmed relations with their evidence memo IDs and revisions.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["memoId"],
      properties: { memoId, ...page },
    },
  },
  {
    name: "query_knowledge_paths",
    description:
      "Find evidenced two-hop person → project (specified role, default 负责人) → product paths. Count only visible paths. Validity is evaluated on the supplied ISO date.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["memoId"],
      properties: { memoId, role: { type: "string" }, on: { type: "string", format: "date" }, ...page },
    },
  },
  {
    name: "get_knowledge_rules",
    description:
      "Locate the designated visible knowledge conventions memo. Read that memo using get_memo before interpreting object roles and tags. Null means no visible conventions are configured.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
  },
];
