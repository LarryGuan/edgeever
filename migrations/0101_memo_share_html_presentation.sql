-- HTML file shares remain in the existing document shell unless the owner
-- explicitly opts into a fullscreen, script-enabled but network-isolated view.
ALTER TABLE memo_shares ADD COLUMN html_presentation TEXT NOT NULL DEFAULT 'document'
  CHECK (html_presentation IN ('document', 'interactive'));
