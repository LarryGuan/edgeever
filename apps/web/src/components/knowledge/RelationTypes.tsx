import { useState } from "react";
import type { ObjectType, RelationType } from "@/lib/knowledge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { controlStyle, Problem, useKnowledgeMutation, useResource, useWords } from "./controls";

export function RelationTypes() {
  const tr = useWords();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<RelationType | "new" | null>(null);
  const q = useResource<{ types: RelationType[] }>("relation-types", open);
  const types = useResource<{ types: ObjectType[] }>("types", open);
  const typeName = (key: string) => types.data?.types.find((t) => t.key === key)?.name ?? key;
  return (
    <details className="border-t py-2" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm">{tr("relationTypes")}</summary>
      {open && (
        <div className="space-y-3 pt-2">
          <Problem error={q.error ?? types.error} />
          <ul className="divide-y">
            {q.data?.types.map((t) => (
              <li key={t.key} className="py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{t.name}</span>
                  {!t.builtin && (
                    <Button size="sm" variant="ghost" onClick={() => setEdit(t)}>
                      {tr("edit")}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {typeName(t.fromType)} → {t.toTypes.map(typeName).join(" / ")}
                </p>
                {t.roles.length > 0 && (
                  <p className="text-xs">
                    {tr("roles")} · {t.roles.join("、")}
                  </p>
                )}
                {t.description && <p className="break-words text-sm">{t.description}</p>}
              </li>
            ))}
          </ul>
          {edit && types.data ? (
            <RelationTypeEditor
              key={edit === "new" ? "new" : edit.key}
              definition={edit === "new" ? null : edit}
              types={types.data.types}
              close={() => setEdit(null)}
            />
          ) : (
            <Button size="sm" variant="outline" onClick={() => setEdit("new")}>
              {tr("addRelationType")}
            </Button>
          )}
        </div>
      )}
    </details>
  );
}

function RelationTypeEditor({
  definition,
  types,
  close,
}: {
  definition: RelationType | null;
  types: ObjectType[];
  close: () => void;
}) {
  const tr = useWords();
  const [name, setName] = useState(definition?.name ?? "");
  const [description, setDescription] = useState(definition?.description ?? "");
  const [fromType, setFromType] = useState(definition?.fromType ?? "person");
  const [toType, setToType] = useState(definition?.toTypes[0] ?? "project");
  const [roles, setRoles] = useState(definition?.roles.join("、") ?? "");
  const mutation = useKnowledgeMutation(close);
  const options = types.map((t) => (
    <option key={t.key} value={t.key}>
      {t.name}
    </option>
  ));
  const field = "grid gap-1 text-sm";
  return (
    <form
      className="space-y-2 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        mutation.mutate({
          path: definition ? "relation-types/" + encodeURIComponent(definition.key) : "relation-types",
          method: definition ? "PATCH" : "POST",
          data: {
            name: name.trim(),
            description,
            fromType,
            toType,
            roles: roles
              .split(/[、，,\n]/u)
              .map((s) => s.trim())
              .filter(Boolean),
          },
        });
      }}
    >
      <label className={field}>
        {tr("relationName")}
        <Input maxLength={120} required value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className={field}>
        {tr("usageNotes")}
        <Input maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className={field}>
          {tr("fromType")}
          <select className={controlStyle} value={fromType} onChange={(e) => setFromType(e.target.value)}>
            {options}
          </select>
        </label>
        <label className={field}>
          {tr("toType")}
          <select className={controlStyle} value={toType} onChange={(e) => setToType(e.target.value)}>
            {options}
          </select>
        </label>
      </div>
      <label className={field}>
        {tr("allowedRolesCommaSeparatedOptional")}
        <Input value={roles} onChange={(e) => setRoles(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button size="sm" disabled={!name.trim() || mutation.isPending}>
          {tr("save")}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={close}>
          {tr("cancel")}
        </Button>
      </div>
      <Problem error={mutation.error} />
    </form>
  );
}
