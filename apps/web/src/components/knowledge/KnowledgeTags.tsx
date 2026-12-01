import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Page, ParagraphHit, TagInfo } from "@/lib/knowledge";
import {
  HitList,
  NoteChoice,
  Pager,
  Problem,
  useKnowledgeMutation,
  useResource,
  useWords,
  type Choice,
} from "./controls";

function EditDefinition({ name, definition }: { name: string; definition?: TagInfo }) {
  const tr = useWords();
  const [text, setText] = useState(definition?.description ?? "");
  const [source, setSource] = useState<Choice | null>(
    definition?.sourceMemoId ? { id: definition.sourceMemoId, title: definition.sourceTitle || definition.sourceMemoId } : null,
  );
  const save = useKnowledgeMutation();
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {tr("tagUsage")} · #{name}
      </summary>
      <div className="mt-2 space-y-2">
        <Textarea
          aria-label={tr("usageNotes")}
          placeholder={tr("whenShouldThisTagBeUsed")}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <NoteChoice label={tr("accessScopeNoteOptional")} value={source} onChange={setSource} />
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate({
              method: "PUT",
              path: "tag-definition",
              data: { name, description: text, sourceMemoId: source?.id ?? null },
            })
          }
        >
          {tr("saveUsageNotes")}
        </Button>
        {save.isSuccess && (
          <span role="status" className="ml-2 text-xs">
            {tr("saved")}
          </span>
        )}
        <Problem error={save.error} />
      </div>
    </details>
  );
}
export function KnowledgeTags({ initialTag }: { initialTag?: string }) {
  const tr = useWords();
  const [selected, setSelected] = useState<string[]>(initialTag ? [initialTag] : []);
  const [query, setQuery] = useState("");
  const [desc, setDesc] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hitOffset, setHitOffset] = useState(0);
  const dictionary = useResource<Page<TagInfo, "tags">>(
    `tags?query=${encodeURIComponent(query)}&limit=30&offset=${offset}`,
  );
  const params = new URLSearchParams({ descendants: desc ? "1" : "0", limit: "30", offset: String(hitOffset) });
  selected.forEach((t) => params.append("tag", t));
  const hits = useResource<Page<ParagraphHit, "hits">>("paragraphs?" + params, !!selected.length);
  const current = selected[0] ?? "";
  const selectedInfo = useResource<Page<TagInfo, "tags">>(
    "tags?limit=1&exact=" + encodeURIComponent(current),
    selected.length === 1,
  );
  const info = selectedInfo.data?.tags.find((t) => t.name === current);
  const select = (name: string) => {
    if (!name.trim()) return;
    setSelected([...new Set([...selected, name])]);
    setHitOffset(0);
    setQuery("");
    setOffset(0);
  };
  return (
    <div className="space-y-4">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          select(query.trim().replace(/^#/, ""));
        }}
      >
        <Input
          aria-label={tr("tagOrParentPath")}
          placeholder={tr("searchForATagOrParentPath")}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOffset(0);
          }}
        />
        <Button variant="outline" disabled={!query.trim()}>
          {tr("addFilter")}
        </Button>
      </form>
      <div className="flex max-h-40 flex-wrap gap-1 overflow-y-auto">
        {dictionary.data?.tags.map((t) => (
          <Button size="sm" variant="ghost" key={t.name} onClick={() => select(t.name)}>
            #{t.name} <small>{t.memoCount}</small>
          </Button>
        ))}
      </div>
      <Pager offset={offset} more={dictionary.data?.hasMore} onChange={setOffset} />
      <Problem error={dictionary.error} />
      {selected.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            {selected.map((t) => (
              <Button
                key={t}
                size="sm"
                variant="soft"
                onClick={() => {
                  setSelected(selected.filter((v) => v !== t));
                  setHitOffset(0);
                }}
              >
                #{t} ×
              </Button>
            ))}
            <label className="text-sm">
              <input
                type="checkbox"
                checked={desc}
                onChange={(e) => {
                  setDesc(e.target.checked);
                  setHitOffset(0);
                }}
              />{" "}
              {tr("includeDescendants")}
            </label>
          </div>
          {selected.length === 1 && current.includes("/") && (
            <nav aria-label={tr("parentTags")} className="flex flex-wrap gap-2 text-xs">
              {current
                .split("/")
                .slice(0, -1)
                .map((_, i) => {
                  const parent = current
                    .split("/")
                    .slice(0, i + 1)
                    .join("/");
                  return (
                    <button
                      type="button"
                      key={parent}
                      className="underline"
                      onClick={() => {
                        setSelected([parent]);
                        setDesc(true);
                        setHitOffset(0);
                      }}
                    >
                      #{parent}
                    </button>
                  );
                })}
            </nav>
          )}
          {info && (
            <p className="text-xs text-muted-foreground">
              {tr("documentTags")} {info.documentCount} · {tr("paragraphs")} {info.paragraphCount} ·{" "}
              {tr("occurrences")} {info.occurrenceCount} · {info.description}
            </p>
          )}
          {selected.length === 1 && info && (
            <EditDefinition
              key={current + ":" + String(info?.sourceMemoId) + ":" + String(info?.description)}
              name={current}
              definition={info}
            />
          )}
          <h3 className="text-sm font-semibold">{tr("paragraphsMatchingAllSelectedTags")}</h3>
          <HitList hits={hits.data?.hits ?? []} />
          {hits.isSuccess && !hits.data.hits.length && <p className="text-sm">{tr("noMatchingParagraphs")}</p>}
          <Pager offset={hitOffset} more={hits.data?.hasMore} onChange={setHitOffset} />
          <Problem error={hits.error} />
        </>
      )}
      {(dictionary.data?.indexPending || hits.data?.indexPending) && (
        <p role="status" className="text-xs">
          {tr("indexingExistingNotes")}
        </p>
      )}
    </div>
  );
}
