import type { knowledgeEn } from "@edgeever/shared/i18n/knowledge";
import { createContext, useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { knowledgeGet, knowledgeWrite, type NoteObject, type Page, type ParagraphHit } from "@/lib/knowledge";
import type { EdgeEverRepository } from "@/lib/repository";

export const KnowledgeContext = createContext<{
  scope: string;
  repository: EdgeEverRepository;
  openNote: (memoId: string, hit?: ParagraphHit) => void;
} | null>(null);
export const useKnowledge = () => {
  const ctx = useContext(KnowledgeContext);
  if (!ctx) throw new Error("Knowledge context is required");
  return ctx;
};
export const useWords = () => {
  const { t } = useTranslation();
  return (key: keyof typeof knowledgeEn) => t("knowledge." + key);
};
export const controlStyle = "h-9 max-w-full rounded-md border border-input bg-background px-2 text-sm";
export const useResource = <T,>(path: string, enabled = true) => {
  const { scope } = useKnowledge();
  return useQuery({
    queryKey: ["knowledge", scope, path],
    queryFn: ({ signal }) => knowledgeGet<T>(path, { signal }),
    staleTime: 0,
    refetchOnMount: "always",
    enabled,
    retry: false,
    refetchInterval: (query) =>
      (query.state.data as { indexPending?: boolean } | undefined)?.indexPending ? 1800 : false,
  });
};
export const useKnowledgeMutation = (onSuccess?: () => void) => {
  const { scope } = useKnowledge();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      method,
      data,
    }: {
      path: string;
      method: "POST" | "PUT" | "PATCH" | "DELETE";
      data?: unknown;
    }) => knowledgeWrite(path, method, data),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: ["knowledge", scope] });
      onSuccess?.();
    },
  });
};
export const Problem = ({ error }: { error: Error | null | undefined }) =>
  error ? (
    <p role="alert" className="break-words text-sm text-red-700">
      {error.message}
    </p>
  ) : null;

export function Pager({
  offset,
  more,
  onChange,
}: {
  offset: number;
  more?: boolean;
  onChange: (n: number) => void;
}) {
  const tr = useWords();
  if (!offset && !more) return null;
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="ghost" disabled={!offset} onClick={() => onChange(Math.max(0, offset - 30))}>
        {tr("previous")}
      </Button>
      <span className="text-xs">{Math.floor(offset / 30) + 1}</span>
      <Button size="sm" variant="ghost" disabled={!more} onClick={() => onChange(offset + 30)}>
        {tr("next")}
      </Button>
    </div>
  );
}
export type Choice = { id: string; title: string };
export function NoteChoice({
  label,
  value,
  onChange,
  typeKey,
}: {
  label: string;
  value: Choice | null;
  onChange: (v: Choice | null) => void;
  typeKey?: string;
}) {
  const [term, setTerm] = useState("");
  const { repository, scope } = useKnowledge();
  const tr = useWords();
  const q = useQuery({
    queryKey: ["knowledge", scope, "picker", typeKey ?? "", term],
    enabled: !value && !!term.trim(),
    queryFn: async () => {
      if (typeKey) {
        const r = await knowledgeGet<Page<NoteObject, "objects">>(
          `objects?q=${encodeURIComponent(term)}&typeKey=${encodeURIComponent(typeKey)}&limit=12`,
        );
        return r.objects.map((o) => ({
          id: o.memoId,
          title: o.title,
          context: [...o.aliases, o.description].filter(Boolean).join(" · "),
        }));
      }
      const r = await repository.listMemos({ q: term, limit: 12, includeTotal: false });
      return r.memos
        .filter((m) => !m.isDeleted && !m.id.startsWith("local_"))
        .map((m) => ({ id: m.id, title: m.title ?? m.id, context: m.excerpt }));
    },
  });
  return (
    <div className="space-y-1">
      <span className="text-xs font-medium">{label}</span>
      {value ? (
        <div className="flex items-center justify-between rounded border px-2 text-sm">
          {value.title}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              onChange(null);
              setTerm("");
            }}
          >
            {tr("change")}
          </Button>
        </div>
      ) : (
        <>
          <Input
            aria-label={label}
            placeholder={tr("searchAndSelectANote")}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          {term.trim() && (
            <div className="max-h-32 overflow-y-auto">
              {q.data?.map((o) => (
                <button
                  type="button"
                  className="block w-full truncate rounded px-2 py-1 text-left text-sm hover:bg-muted"
                  key={o.id}
                  onClick={() => {
                    onChange(o);
                    setTerm("");
                  }}
                >
                  {o.title} <span className="text-xs text-muted-foreground">{o.context}</span>
                </button>
              ))}
              {q.isSuccess && !q.data?.length && <small>{tr("noMatches")}</small>}
              <Problem error={q.error} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
export function HitList({ hits }: { hits: ParagraphHit[] }) {
  const { openNote } = useKnowledge();
  return (
    <ul className="divide-y">
      {hits.map((h) => (
        <li key={h.memoId + ":" + h.paragraph}>
          <button
            type="button"
            onClick={() => openNote(h.memoId, h)}
            className="block w-full rounded px-2 py-2 text-left hover:bg-muted"
          >
            <span className="block text-sm font-medium">{h.title}</span>
            <span className="line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">{h.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
