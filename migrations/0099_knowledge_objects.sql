-- Knowledge pages retain the memo identity and its notebook permissions.
CREATE TABLE knowledge_types (
  workspace_id TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (workspace_id, key),
  UNIQUE (workspace_id, name)
);

CREATE TABLE knowledge_objects (
  memo_id TEXT PRIMARY KEY REFERENCES memos(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  type_key TEXT NOT NULL,
  aliases_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(aliases_json)),
  description TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_knowledge_objects_type ON knowledge_objects(workspace_id, type_key, memo_id);

-- An empty workspace key is reserved for the two built-in directed predicates.
-- Custom predicates carry their owning workspace, even when both endpoints use built-in types.
CREATE TABLE knowledge_relation_types (
  workspace_id TEXT NOT NULL,
  key TEXT NOT NULL,
  name TEXT NOT NULL COLLATE NOCASE,
  description TEXT NOT NULL DEFAULT '',
  from_type TEXT NOT NULL,
  to_types_json TEXT NOT NULL CHECK(json_valid(to_types_json)),
  roles_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(roles_json)),
  role_mode TEXT NOT NULL CHECK(role_mode IN ('required','optional','none')),
  PRIMARY KEY(workspace_id,key),
  UNIQUE(workspace_id,name)
);
INSERT INTO knowledge_relation_types VALUES
  ('','role','担任角色','人物在指定项目或组织中担任的角色。','person','["project","organization"]','[]','required'),
  ('','product','项目关联产品','项目涉及的具体产品或服务。','project','["product"]','[]','none');

CREATE TABLE knowledge_relations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  from_id TEXT NOT NULL REFERENCES knowledge_objects(memo_id) ON DELETE CASCADE,
  to_id TEXT NOT NULL REFERENCES knowledge_objects(memo_id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT '',
  source_id TEXT NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  source_revision INTEGER NOT NULL,
  valid_from TEXT NOT NULL DEFAULT '',
  valid_to TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
  CHECK(from_id <> to_id),
  CHECK(valid_to = '' OR valid_from = '' OR valid_to >= valid_from)
);
CREATE INDEX idx_knowledge_rel_from ON knowledge_relations(workspace_id,from_id,kind,revoked,id);
CREATE INDEX idx_knowledge_rel_to ON knowledge_relations(workspace_id,to_id,revoked,id);
CREATE INDEX idx_knowledge_rel_source ON knowledge_relations(workspace_id,source_id,revoked,id);
CREATE UNIQUE INDEX idx_knowledge_rel_unique ON knowledge_relations(workspace_id,kind,from_id,to_id,role,source_id,valid_from,valid_to) WHERE revoked=0;

CREATE TABLE knowledge_rules (
  workspace_id TEXT NOT NULL,
  scope_key TEXT NOT NULL DEFAULT '',
  memo_id TEXT NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  PRIMARY KEY(workspace_id, scope_key)
);
