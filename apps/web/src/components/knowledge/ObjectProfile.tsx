import { useState } from "react";
import { EvidencePreview } from "./EvidencePreview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { NoteObject, ObjectType, Page, ParagraphHit, Relation, RelationType } from "@/lib/knowledge";
import {
  type Choice,
  controlStyle,
  HitList,
  NoteChoice,
  Pager,
  Problem,
  useKnowledge,
  useKnowledgeMutation,
  useResource,
  useWords,
} from "./controls";

type Profile = {
  memo: { title: string | null };
  object: NoteObject | null;
  relations: Relation[];
  hasMore: boolean;
};
const section = "space-y-3 border-t pt-4";
const label = "grid gap-1 text-sm font-medium";
const link = "break-words text-left text-sm underline underline-offset-2 hover:text-primary";
const heading = "text-sm font-semibold";
const notePath = (id: string) => `objects/${encodeURIComponent(id)}`;
const localToday = () => {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
};

export function ObjectProfile({ memoId }: { memoId: string }) {
  return <ProfileView key={memoId} memoId={memoId} />;
}

function ProfileView({ memoId }: { memoId: string }) {
  const tr = useWords();
  const [offset, page] = useState(0);
  const [editing, setEditing] = useState(false);
  const [recording, setRecording] = useState(false);
  const profile = useResource<Profile>(`${notePath(memoId)}?limit=30&offset=${offset}`);
  const types = useResource<{ types: ObjectType[] }>("types");
  const object = profile.data?.object;
  if (!profile.data || !types.data) {
    return (
      <>
        <Problem error={profile.error ?? types.error} />
        {(profile.isPending || types.isPending) && <p>{tr("loadingNote")}</p>}
      </>
    );
  }
  const objectType = types.data.types.find((t) => t.key === object?.typeKey)?.name;
  return (
    <div className="space-y-5">
      {editing ? (
        <ProfileEditor
          object={object ?? null}
          types={types.data.types}
          memoId={memoId}
          close={() => setEditing(false)}
        />
      ) : (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-semibold">{profile.data.memo.title || tr("untitledNote")}</h3>
              {object && <span className="text-xs text-muted-foreground">{objectType}</span>}
            </div>
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              {object ? tr("editProfile") : tr("markAsObject")}
            </Button>
          </div>
          {!!object?.aliases.length && (
            <p className="text-sm text-muted-foreground">
              {tr("aliases")} · {object.aliases.join(" · ")}
            </p>
          )}
          {object?.description && <p className="whitespace-pre-wrap break-words text-sm">{object.description}</p>}
        </section>
      )}

      <section className={section}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={heading}>{tr("confirmedRelations")}</h3>
          {!recording && (
            <Button size="sm" variant="outline" onClick={() => setRecording(true)}>
              {tr("recordRelation")}
            </Button>
          )}
        </div>
        {recording && <RelationEditor object={object ?? null} memoId={memoId} close={() => setRecording(false)} />}
        {profile.data.relations.length ? (
          <ul className="divide-y">
            {profile.data.relations.map((r) => (
              <li key={r.id} className="py-2">
                <RelationCard relation={r} editable />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("noVisibleRelations")}</p>
        )}
        <Pager offset={offset} more={profile.data.hasMore} onChange={page} />
      </section>
      <Backlinks memoId={memoId} />
      {object?.typeKey === "person" && <PathSearch memoId={memoId} />}
    </div>
  );
}

function ProfileEditor({
  object,
  types,
  memoId,
  close,
}: {
  object: NoteObject | null;
  types: ObjectType[];
  memoId: string;
  close: () => void;
}) {
  const tr = useWords();
  const [typeKey, setType] = useState(object?.typeKey ?? "person");
  const [aliases, setAliases] = useState(object?.aliases.join(", ") ?? "");
  const [description, setDescription] = useState(object?.description ?? "");
  const mutation = useKnowledgeMutation(close);
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate({
          path: notePath(memoId),
          method: "PUT",
          data: {
            typeKey,
            description,
            aliases: aliases
              .split(/[,，\n]/u)
              .map((a) => a.trim())
              .filter(Boolean),
          },
        });
      }}
    >
      <label className={label}>
        {tr("type")}
        <select className={controlStyle} value={typeKey} onChange={(e) => setType(e.target.value)}>
          {types.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {tr("aliasesCommaSeparated")}
        <Input value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </label>
      <label className={label}>
        {tr("description")}
        <textarea
          rows={2}
          maxLength={2000}
          className="rounded border bg-background p-2 text-sm"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={mutation.isPending}>
          {tr("save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          {tr("cancel")}
        </Button>
      </div>
      <Problem error={mutation.error} />
    </form>
  );
}

function RelationEditor({
  object,
  memoId,
  close,
}: {
  object: NoteObject | null;
  memoId: string;
  close: () => void;
}) {
  const tr = useWords();
  const types = useResource<{ types: RelationType[] }>("relation-types");
  const objectTypes = useResource<{ types: ObjectType[] }>("types");
  const [kind, setKind] = useState("role");
  const definition = types.data?.types.find((t) => t.key === kind);
  if (!types.data || !definition || !objectTypes.data)
    return (
      <>
        <Problem error={types.error ?? objectTypes.error} />
        <Button variant="ghost" size="sm" onClick={close}>
          {tr("cancel")}
        </Button>
      </>
    );
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <label className={label}>
        {tr("relationType")}
        <select className={controlStyle} value={kind} onChange={(e) => setKind(e.target.value)}>
          {types.data.types.map((t) => (
            <option key={t.key} value={t.key}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {!!definition.description && <p className="text-xs text-muted-foreground">{definition.description}</p>}
      <RelationInputs
        key={kind}
        definition={definition}
        typeNames={objectTypes.data.types}
        object={object}
        memoId={memoId}
        close={close}
      />
    </div>
  );
}

function RelationInputs({
  definition,
  typeNames,
  object,
  memoId,
  close,
}: {
  definition: RelationType;
  typeNames: ObjectType[];
  object: NoteObject | null;
  memoId: string;
  close: () => void;
}) {
  const tr = useWords();
  const choice = object ? { id: object.memoId, title: object.title } : null;
  const startHere = object?.typeKey === definition.fromType;
  const endHere = !startHere && object != null && definition.toTypes.includes(object.typeKey);
  const [rangeType, setRangeType] = useState(endHere ? object.typeKey : definition.toTypes[0]);
  const [from, setFrom] = useState<Choice | null>(startHere ? choice : null);
  const [to, setTo] = useState<Choice | null>(endHere ? choice : null);
  const [source, setSource] = useState<Choice | null>({ id: memoId, title: object?.title || tr("currentNote") });
  const [role, setRole] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const mutation = useKnowledgeMutation(close);
  const available =
    from &&
    to &&
    source &&
    from.id !== to.id &&
    (definition.roleMode !== "required" || role.trim()) &&
    (!start || !end || start <= end);
  const typeName = (key: string) => typeNames.find((t) => t.key === key)?.name ?? key;
  return (
    <div className="space-y-2">
      <NoteChoice
        label={tr("from") + " · " + typeName(definition.fromType)}
        typeKey={definition.fromType}
        value={from}
        onChange={setFrom}
      />
      {definition.toTypes.length > 1 && (
        <label className={label}>
          {tr("targetType")}
          <select
            className={controlStyle}
            value={rangeType}
            onChange={(e) => {
              setRangeType(e.target.value);
              setTo(null);
            }}
          >
            {definition.toTypes.map((key) => (
              <option key={key} value={key}>
                {typeName(key)}
              </option>
            ))}
          </select>
        </label>
      )}
      <NoteChoice label={tr("to") + " · " + typeName(rangeType)} typeKey={rangeType} value={to} onChange={setTo} />
      {definition.roleMode !== "none" && (
        <label className={label}>
          {tr("role")}
          {definition.roles.length ? (
            <select className={controlStyle} value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">{tr("none")}</option>
              {definition.roles.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </select>
          ) : (
            <Input
              maxLength={120}
              value={role}
              placeholder={tr("eGProjectLead")}
              onChange={(e) => setRole(e.target.value)}
            />
          )}
        </label>
      )}
      <NoteChoice label={tr("evidenceNote")} value={source} onChange={setSource} />
      <div className="grid grid-cols-2 gap-2">
        <label className={label}>
          {tr("validFromOptional")}
          <Input type="date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className={label}>
          {tr("validThroughOptional")}
          <Input type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
        </label>
      </div>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!available || mutation.isPending}
          onClick={() => {
            if (!from || !to || !source) return;
            mutation.mutate({
              path: "relations",
              method: "POST",
              data: {
                kind: definition.key,
                fromId: from.id,
                toId: to.id,
                sourceId: source.id,
                ...(role.trim() ? { role: role.trim() } : {}),
                validFrom: start || null,
                validTo: end || null,
              },
            });
          }}
        >
          {tr("confirmRecord")}
        </Button>
        <Button size="sm" variant="ghost" onClick={close}>
          {tr("cancel")}
        </Button>
      </div>
      <Problem error={mutation.error} />
    </div>
  );
}

function RelationCard({
  relation: r,
  editable = false,
}: {
  relation: Relation & { currentSourceRevision?: number };
  editable?: boolean;
}) {
  const tr = useWords();
  const { openNote } = useKnowledge();
  const [action, setAction] = useState<"end" | "remove" | null>(null);
  const [end, setEnd] = useState(() => r.validTo || localToday());
  const mutation = useKnowledgeMutation(() => setAction(null));
  const route = `relations/${encodeURIComponent(r.id)}`;
  return (
    <div className="space-y-1 break-words">
      <div className="flex flex-wrap items-baseline gap-1 text-sm">
        <button type="button" className={link} onClick={() => openNote(r.fromId)}>
          {r.fromTitle || r.fromId}
        </button>
        <span>
          {r.kindName}
          {r.role ? " · " + r.role : ""}
        </span>
        <button type="button" className={link} onClick={() => openNote(r.toId)}>
          {r.toTitle || r.toId}
        </button>
      </div>
      <div className="flex flex-wrap items-baseline gap-1 text-xs text-muted-foreground">
        <span>{tr("evidence")}</span>
        <button type="button" className="underline underline-offset-2" onClick={() => openNote(r.sourceId)}>
          {r.sourceTitle || r.sourceId} · v{r.sourceRevision}
        </button>
        {r.currentSourceRevision !== undefined && r.currentSourceRevision !== r.sourceRevision && (
          <span>{tr("sourceChangedReviewEvidence")}</span>
        )}
      </div>
      <EvidencePreview memoId={r.sourceId} revision={r.sourceRevision} />
      {(r.validFrom || r.validTo) && (
        <p className="text-xs text-muted-foreground">
          {r.validFrom || "…"} – {r.validTo || "…"}
        </p>
      )}
      {editable && !action && (
        <div className="flex gap-3 text-xs">
          <button type="button" onClick={() => setAction("end")}>
            {tr("setEndDate")}
          </button>
          <button type="button" onClick={() => setAction("remove")}>
            {tr("revoke")}
          </button>
        </div>
      )}
      {action && (
        <div className="flex flex-wrap items-center gap-2">
          {action === "end" ? (
            <Input
              aria-label={tr("endDate")}
              type="date"
              className="w-40"
              value={end}
              min={r.validFrom || undefined}
              onChange={(e) => setEnd(e.target.value)}
            />
          ) : (
            <small>{tr("revokingHidesThisRecordFromBothCurrentAndPastQueries")}</small>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={mutation.isPending || (action === "end" && !!r.validFrom && !!end && end < r.validFrom)}
            onClick={() =>
              mutation.mutate(
                action === "end"
                  ? { path: route, method: "PATCH", data: { validTo: end || null } }
                  : { path: route, method: "DELETE" },
              )
            }
          >
            {tr("confirm")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setAction(null)}>
            {tr("cancel")}
          </Button>
        </div>
      )}
      <Problem error={mutation.error} />
    </div>
  );
}

function Backlinks({ memoId }: { memoId: string }) {
  const tr = useWords();
  const [offset, page] = useState(0);
  const q = useResource<Page<ParagraphHit, "hits">>(
    `backlinks/${encodeURIComponent(memoId)}?limit=30&offset=${offset}`,
  );
  return (
    <section className={section}>
      <h3 className={heading}>{tr("paragraphsMentioningThisNote")}</h3>
      {q.data?.indexPending && <small>{tr("indexingEarlierNotes")}</small>}
      {q.data?.hits.length ? <HitList hits={q.data.hits} /> : q.isSuccess && <small>{tr("noMentions")}</small>}
      <Problem error={q.error} />
      <Pager offset={offset} more={q.data?.hasMore} onChange={page} />
    </section>
  );
}

function PathSearch({ memoId }: { memoId: string }) {
  const tr = useWords();
  const [draftRole, setDraftRole] = useState("负责人");
  const [on, setOn] = useState(localToday);
  const [criteria, setCriteria] = useState<{ role: string; on: string } | null>(null);
  const [offset, page] = useState(0);
  const args = new URLSearchParams({ memoId, role: criteria?.role ?? "", limit: "30", offset: String(offset) });
  if (criteria?.on) args.set("on", criteria.on);
  const q = useResource<Page<{ first: Relation; second: Relation }, "paths">>(
    "paths?" + args.toString(),
    !!criteria,
  );
  return (
    <section className={section}>
      <h3 className={heading}>{tr("productsLinkedThroughProjects")}</h3>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          page(0);
          setCriteria({ role: draftRole.trim(), on });
        }}
      >
        <label className={label}>
          {tr("projectRole")}
          <Input
            className="w-32"
            maxLength={120}
            value={draftRole}
            onChange={(e) => setDraftRole(e.target.value)}
          />
        </label>
        <label className={label}>
          {tr("asOf")}
          <Input type="date" className="w-40" value={on} onChange={(e) => setOn(e.target.value)} />
        </label>
        <Button size="sm" variant="outline" disabled={!draftRole.trim()}>
          {tr("findPaths")}
        </Button>
      </form>
      {q.data?.paths.length ? (
        <ul className="divide-y">
          {q.data.paths.map(({ first, second }) => (
            <li key={first.id + second.id} className="space-y-2 py-2">
              <RelationCard relation={first} />
              <RelationCard relation={second} />
            </li>
          ))}
        </ul>
      ) : (
        q.isSuccess && <p className="text-sm text-muted-foreground">{tr("noConfirmedPathInVisibleRecords")}</p>
      )}
      <Problem error={q.error} />
      <Pager offset={offset} more={q.data?.hasMore} onChange={page} />
    </section>
  );
}
