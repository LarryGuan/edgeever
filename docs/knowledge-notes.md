# Object notes and inline tags

Write a daily note such as “Reviewed delivery with @Sam for @Project A. #feedback #product/SCRM”. Type `@` to select a note, or choose the create-and-link action and confirm a notebook. Links identify notes by their cloud memo IDs, including notes with the same title.

## Objects and relationships

Open a note and choose **Object → Mark as object**. Select a type and add aliases and a description. Under **Tags → Object directory**, search by name or alias, filter by type, and add types with usage guidance alongside the five presets.

Open **Object → Record relation** in a note that documents a fact. For example, select Sam, Project A, and the role “lead”. Confirm the evidence note and optional validity dates. The relationship appears on both object profiles. Mentioning both objects in prose records references. Once a project also has a product relationship, the person’s profile can show two-hop paths for a role and date with evidence for each step.

## Tags and usage guidance

Click a tag in prose or open **Tags → Inline tags**. Combine tags to find paragraphs containing all of them, then select a result to locate the paragraph. Select the parent `product` and enable **Include descendants** to match `product/SCRM`. Tags in the note header classify the whole note.

Select a single tag and expand **Tag usage** to document criteria and examples. To share guidance with a scoped agent, select an access scope note the agent can read. When reviewing historical notes for the first time, wait for indexing to complete before using aggregate counts.

## Agents and backups

Under **Object directory → Agent guidance**, assign a conventions note to the workspace or notebook scope. MCP clients can call `get_knowledge_rules`, read the returned note using `get_memo`, then query objects, relations, paragraphs and evidence. Two-hop queries cover a person's role in a project and the project's linked product.

On self-hosted instances, a full SQLite backup preserves object profiles, confirmed relationships, guidance assignments and tag definitions. The application's JSON, ZIP and Markdown exports cover their existing datasets. Keep a database backup when moving this metadata between instances.
