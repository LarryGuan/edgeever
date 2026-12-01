-- Content changes enqueue the memo in the same transaction as every write path.
-- Paragraphs and their tag/mention rows are derived. The definition table is user data.
CREATE TABLE knowledge_index_queue (
  memo_id TEXT PRIMARY KEY REFERENCES memos(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  generation TEXT NOT NULL DEFAULT (hex(randomblob(16)))
);
CREATE INDEX knowledge_queue_workspace ON knowledge_index_queue(workspace_id, memo_id);
CREATE TABLE knowledge_paragraphs (
  memo_id TEXT NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  paragraph INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (memo_id, paragraph)
);
CREATE TABLE knowledge_inline_tags (
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  memo_id TEXT NOT NULL,
  paragraph INTEGER NOT NULL,
  occurrences INTEGER NOT NULL,
  PRIMARY KEY (memo_id, paragraph, name),
  FOREIGN KEY (memo_id, paragraph) REFERENCES knowledge_paragraphs(memo_id, paragraph) ON DELETE CASCADE
);
CREATE INDEX knowledge_tag_lookup ON knowledge_inline_tags(workspace_id, name, memo_id, paragraph);
CREATE INDEX knowledge_doc_tag_lookup ON memo_tags(workspace_id, name, memo_id);
CREATE TABLE knowledge_mentions (
  workspace_id TEXT NOT NULL,
  target_id TEXT NOT NULL,
  memo_id TEXT NOT NULL,
  paragraph INTEGER NOT NULL,
  PRIMARY KEY (memo_id, paragraph, target_id),
  FOREIGN KEY (memo_id, paragraph) REFERENCES knowledge_paragraphs(memo_id, paragraph) ON DELETE CASCADE
);
CREATE INDEX knowledge_target_lookup ON knowledge_mentions(workspace_id, target_id, memo_id, paragraph);
CREATE TABLE knowledge_tag_names (workspace_id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY(workspace_id, name));
CREATE TABLE knowledge_tag_definitions (
  workspace_id TEXT NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL,
  source_memo_id TEXT REFERENCES memos(id) ON DELETE CASCADE,
  PRIMARY KEY(workspace_id, name)
);
CREATE INDEX knowledge_definition_source ON knowledge_tag_definitions(source_memo_id);
INSERT INTO knowledge_index_queue(memo_id,workspace_id) SELECT c.memo_id,m.workspace_id FROM memo_contents c JOIN memos m ON m.id=c.memo_id;
INSERT INTO knowledge_tag_names SELECT DISTINCT workspace_id,name FROM memo_tags;
CREATE TRIGGER knowledge_queue_insert AFTER INSERT ON memo_contents BEGIN DELETE FROM knowledge_paragraphs WHERE memo_id=NEW.memo_id; DELETE FROM knowledge_index_queue WHERE memo_id=NEW.memo_id; INSERT INTO knowledge_index_queue(memo_id,workspace_id) SELECT NEW.memo_id,workspace_id FROM memos WHERE id=NEW.memo_id; END;
CREATE TRIGGER knowledge_queue_update AFTER UPDATE OF content_json,content_markdown,revision ON memo_contents BEGIN DELETE FROM knowledge_paragraphs WHERE memo_id=NEW.memo_id; DELETE FROM knowledge_index_queue WHERE memo_id=NEW.memo_id; INSERT INTO knowledge_index_queue(memo_id,workspace_id) SELECT NEW.memo_id,workspace_id FROM memos WHERE id=NEW.memo_id; END;
CREATE TRIGGER knowledge_queue_delete AFTER DELETE ON memo_contents BEGIN DELETE FROM knowledge_paragraphs WHERE memo_id=OLD.memo_id; DELETE FROM knowledge_index_queue WHERE memo_id=OLD.memo_id; END;
CREATE TRIGGER knowledge_doc_tag_name AFTER INSERT ON memo_tags BEGIN INSERT OR IGNORE INTO knowledge_tag_names(workspace_id,name) SELECT NEW.workspace_id,NEW.name WHERE NOT EXISTS (SELECT 1 FROM knowledge_tag_names WHERE workspace_id=NEW.workspace_id AND name=NEW.name); END;
CREATE TRIGGER knowledge_inline_tag_name AFTER INSERT ON knowledge_inline_tags BEGIN INSERT OR IGNORE INTO knowledge_tag_names(workspace_id,name) SELECT NEW.workspace_id,NEW.name WHERE NOT EXISTS (SELECT 1 FROM knowledge_tag_names WHERE workspace_id=NEW.workspace_id AND name=NEW.name); END;
