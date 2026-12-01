import { useEffect, useState } from "react";
import type { Notebook } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { EdgeEverRepository } from "@/lib/repository";
import {
  KNOWLEDGE_OPEN,
  rememberKnowledgeHit,
  type KnowledgeLocation,
  type NoteObject,
  type ObjectType,
  type Page,
} from "@/lib/knowledge";
import { KnowledgeTags } from "./KnowledgeTags";
import { ObjectProfile } from "./ObjectProfile";
import { RelationTypes } from "./RelationTypes";
import {
  controlStyle,
  KnowledgeContext,
  NoteChoice,
  Pager,
  Problem,
  useKnowledge,
  useKnowledgeMutation,
  useResource,
  useWords,
  type Choice,
} from "./controls";

function Directory({ showProfile }: { showProfile: (id: string) => void }) {
  const tr = useWords();
  const [q, setQ] = useState(""),
    [type, setType] = useState(""),
    [offset, setOffset] = useState(0);
  const [newName, setNewName] = useState(""),
    [description, setDescription] = useState("");
  const [note, setNote] = useState<Choice | null>(null);
  const types = useResource<{ types: ObjectType[] }>("types");
  const params = new URLSearchParams({ q, limit: "30", offset: String(offset) });
  if (type) params.set("typeKey", type);
  const objects = useResource<Page<NoteObject, "objects">>("objects?" + params);
  const create = useKnowledgeMutation(() => {
    setNewName("");
    setDescription("");
  });
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input
          aria-label={tr("findObjects")}
          placeholder={tr("searchNamesOrAliases")}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOffset(0);
          }}
        />
        <select
          className={controlStyle}
          aria-label={tr("objectType")}
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setOffset(0);
          }}
        >
          <option value="">{tr("allTypes")}</option>
          {types.data?.types.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <ul className="divide-y">
        {objects.data?.objects.map((o) => (
          <li key={o.memoId}>
            <button
              type="button"
              className="block w-full rounded p-2 text-left hover:bg-muted"
              onClick={() => showProfile(o.memoId)}
            >
              <span className="text-sm font-medium">{o.title}</span>{" "}
              <span className="text-xs text-muted-foreground">
                {types.data?.types.find((t) => t.key === o.typeKey)?.name ?? o.typeKey} · {o.aliases.join(" / ")}
              </span>
              {o.description && <span className="block text-xs text-muted-foreground">{o.description}</span>}
            </button>
          </li>
        ))}
      </ul>
      {objects.isSuccess && !objects.data.objects.length && (
        <p className="text-sm text-muted-foreground">{tr("noMatchingObjects")}</p>
      )}
      <Pager offset={offset} more={objects.data?.hasMore} onChange={setOffset} />
      <Problem error={objects.error ?? types.error} />
      <details className="border-t py-2">
        <summary className="cursor-pointer text-sm">{tr("useAnExistingNoteAsAnObjectPage")}</summary>
        <NoteChoice label={tr("chooseNote")} value={note} onChange={setNote} />
        {note && (
          <Button className="mt-2" size="sm" onClick={() => showProfile(note.id)}>
            {tr("setObjectDetails")}
          </Button>
        )}
      </details>
      <details className="border-t py-2">
        <summary className="cursor-pointer text-sm">{tr("addAnObjectType")}</summary>
        <form
          className="mt-2 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate({ path: "types", method: "POST", data: { name: newName.trim(), description } });
          }}
        >
          <Input
            aria-label={tr("typeName")}
            placeholder={tr("typeName")}
            value={newName}
            maxLength={120}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Input
            aria-label={tr("typeUsage")}
            placeholder={tr("typeUsage")}
            value={description}
            maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Button size="sm" disabled={!newName.trim() || create.isPending}>
            {tr("saveType")}
          </Button>
          <Problem error={create.error} />
        </form>
      </details>
      <RelationTypes />
    </div>
  );
}

function Rules({ notebooks }: { notebooks: Notebook[] }) {
  const tr = useWords();
  const [scope, setScope] = useState("");
  const [note, setNote] = useState<Choice | null>(null);
  const { openNote } = useKnowledge();
  const current = useResource<{
    rule: { memoId: string; title: string; revision: number; scopeKey: string } | null;
  }>("rules" + (scope ? "?notebookId=" + encodeURIComponent(scope) : ""));
  const save = useKnowledgeMutation(() => setNote(null));
  const assign = (memoId: string | null) =>
    save.mutate({ method: "PUT", path: "rules", data: { memoId, ...(scope ? { notebookId: scope } : {}) } });
  return (
    <div className="space-y-3">
      <p className="text-sm">{tr("chooseTheGuidanceNoteAgentsShouldReadWithinTheirNotebookAccess")}</p>
      <select
        className={controlStyle}
        aria-label={tr("guidanceScope")}
        value={scope}
        onChange={(e) => {
          setScope(e.target.value);
          setNote(null);
        }}
      >
        <option value="">{tr("workspaceDefault")}</option>
        {notebooks.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name}
          </option>
        ))}
      </select>
      {current.data?.rule && (
        <div>
          <button type="button" className="text-sm underline" onClick={() => openNote(current.data!.rule!.memoId)}>
            {current.data.rule.title} · r{current.data.rule.revision}
          </button>{" "}
          {current.data.rule.scopeKey !== scope && <small>{tr("inheritedWorkspaceGuidance")}</small>}
        </div>
      )}
      {current.isSuccess && !current.data.rule && (
        <p className="text-sm text-muted-foreground">{tr("noAvailableGuidance")}</p>
      )}
      <NoteChoice label={tr("guidanceNote")} value={note} onChange={setNote} />
      <Button size="sm" disabled={!note || save.isPending} onClick={() => note && assign(note.id)}>
        {tr("setGuidance")}
      </Button>{" "}
      {current.data?.rule?.scopeKey === scope && (
        <Button size="sm" variant="ghost" disabled={save.isPending} onClick={() => assign(null)}>
          {tr("removeAssignment")}
        </Button>
      )}
      <Problem error={save.error ?? current.error} />
    </div>
  );
}

export function KnowledgeWorkspace({
  scope,
  repository,
  notebooks,
  onOpenMemo,
}: {
  scope: string;
  repository: EdgeEverRepository;
  notebooks: Notebook[];
  onOpenMemo: (id: string) => void;
}) {
  const tr = useWords();
  const [page, setPage] = useState<KnowledgeLocation | null>(null);
  useEffect(() => {
    const open = (e: Event) => setPage((e as CustomEvent<KnowledgeLocation>).detail);
    window.addEventListener(KNOWLEDGE_OPEN, open);
    return () => window.removeEventListener(KNOWLEDGE_OPEN, open);
  }, []);
  const tabs = {
    directory: tr("objectDirectory"),
    tags: tr("inlineTags"),
    rules: tr("agentGuidance"),
  };
  if (!page) return null;
  return (
    <KnowledgeContext.Provider
      value={{
        scope,
        repository,
        openNote: (id, hit) => {
          setPage(null);
          if (hit) rememberKnowledgeHit(hit);
          onOpenMemo(id);
        },
      }}
    >
      <Dialog
        open
        onOpenChange={(v) => {
          if (!v) setPage(null);
        }}
      >
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>{page.tab === "profile" ? tr("objectProfile") : tabs[page.tab]}</DialogTitle>
          </DialogHeader>
          <nav className="flex flex-wrap gap-2 border-b pb-2">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map((t) => (
              <Button
                size="sm"
                variant={page.tab === t ? "soft" : "ghost"}
                key={t}
                onClick={() => setPage({ tab: t })}
              >
                {tabs[t]}
              </Button>
            ))}
          </nav>
          {page.tab === "directory" && <Directory showProfile={(memoId) => setPage({ tab: "profile", memoId })} />}
          {page.tab === "profile" && page.memoId && <ObjectProfile key={page.memoId} memoId={page.memoId} />}
          {page.tab === "tags" && <KnowledgeTags key={page.tag ?? ""} initialTag={page.tag} />}
          {page.tab === "rules" && <Rules notebooks={notebooks} />}
        </DialogContent>
      </Dialog>
    </KnowledgeContext.Provider>
  );
}
