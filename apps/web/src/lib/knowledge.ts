import { api } from "./api";
import type { MemoSummary } from "@edgeever/shared";

export type ObjectType = { key: string; name: string; description: string };
export type NoteObject = {
  memoId: string;
  notebookId: string;
  title: string;
  typeKey: string;
  aliases: string[];
  description: string;
};
export type RelationType = { key: string; name: string; description: string; fromType: string; toTypes: string[];
  roles: string[]; roleMode: "required" | "optional" | "none"; builtin: boolean };
export type Relation = {
  id: string;
  kind: string;
  kindName: string;
  kindDescription: string;
  fromId: string;
  fromTitle: string;
  toId: string;
  toTitle: string;
  role: string | null;
  sourceId: string;
  sourceTitle: string;
  sourceRevision: number;
  validFrom: string | null;
  validTo: string | null;
};
export type TagInfo = {
  name: string;
  documentCount: number;
  paragraphCount: number;
  occurrenceCount: number;
  memoCount: number;
  description: string | null;
  sourceMemoId: string | null;
  sourceTitle: string | null;
};
export type ParagraphHit = { memoId: string; title: string; paragraph: number; text: string; revision: number };
export type Page<T, K extends string> = Record<K, T[]> & { hasMore: boolean; indexPending?: boolean };
export type KnowledgeLocation = { tab: "profile" | "directory" | "tags" | "rules"; memoId?: string; tag?: string };
export const KNOWLEDGE_OPEN = "edgeever:knowledge-open";
export const showKnowledge = (location: KnowledgeLocation) =>
  window.dispatchEvent(new CustomEvent(KNOWLEDGE_OPEN, { detail: location }));

export const knowledgeGet = api.knowledgeRequest;
export const knowledgeWrite = (path: string, method: "PUT" | "POST" | "PATCH" | "DELETE", data?: unknown) =>
  api.knowledgeRequest<unknown>(path, { method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });

export type NoteCandidate = Pick<MemoSummary, "id" | "title" | "excerpt" | "isDeleted">;
export const findKnowledgeNoteSuggestions = async (
  query: string,
  items: NoteCandidate[],
): Promise<NoteCandidate[]> => {
  if (!query.trim()) return items;
  try {
    const { objects } = await knowledgeGet<Page<NoteObject, "objects">>(
      `objects?q=${encodeURIComponent(query)}&limit=20`,
      { signal: AbortSignal.timeout(1200) },
    );
    const annotated = objects.map((item) => ({
      id: item.memoId,
      title: item.title,
      isDeleted: false,
      excerpt: [item.typeKey, ...item.aliases, item.description].filter(Boolean).join(" · "),
    }));
    const known = new Set(annotated.map((item) => item.id));
    return [...annotated, ...items.filter((item) => !known.has(item.id))];
  } catch {
    return items;
  }
};

let pendingHit: (ParagraphHit & { expires: number }) | null = null;
export const rememberKnowledgeHit = (hit: ParagraphHit) => {
  pendingHit = { ...hit, expires: Date.now() + 15000 };
  window.dispatchEvent(new Event("edgeever:knowledge-jump"));
};
export const takeKnowledgeHit = (memoId: string) => {
  if (!pendingHit || pendingHit.memoId !== memoId || pendingHit.expires < Date.now()) return null;
  const hit = pendingHit;
  pendingHit = null;
  return hit;
};
