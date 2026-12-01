import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Transaction } from "@tiptap/pm/state";
import type { MemoDetail } from "@edgeever/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createClientUuid } from "@/lib/client-id";
import type { NotebookMoveOption } from "@/lib/app-helpers";
import { insertSuggestedNoteLink, type NoteLinkCreateRequest } from "./NoteLinkSuggestion";

export type LinkCreation = NoteLinkCreateRequest & { sourceId: string };

/** Track the author's original @ text across unrelated editor transactions. */
export const trackNoteLinkRange = ({ editor, range, query }: NoteLinkCreateRequest) => {
  let current = { ...range };
  let valid = true;
  const track = ({ transaction }: { transaction: Transaction }) => {
    if (!transaction.docChanged || !valid) return;
    const from = transaction.mapping.mapResult(current.from, 1);
    const to = transaction.mapping.mapResult(current.to, -1);
    valid =
      !from.deleted &&
      !to.deleted &&
      from.pos < to.pos &&
      transaction.doc.textBetween(from.pos, to.pos) === `@${query}`;
    current = { from: from.pos, to: to.pos };
  };
  editor.on("transaction", track);
  return {
    read: () =>
      valid &&
      current.to <= editor.state.doc.content.size &&
      editor.state.doc.textBetween(current.from, current.to) === `@${query}`
        ? current
        : null,
    dispose: () => {
      editor.off("transaction", track);
    },
  };
};

type Props = {
  request: LinkCreation;
  scope: string;
  notebooks: NotebookMoveOption[];
  defaultNotebookId: string;
  sourceIsCurrent: () => boolean;
  create: (input: { requestId: string; notebookId: string; title: string }) => Promise<MemoDetail>;
  onClose: () => void;
};

export function NoteLinkCreateDialog({
  request,
  scope,
  notebooks,
  defaultNotebookId,
  sourceIsCurrent,
  create,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(request.query.trim());
  const [notebookId, setNotebookId] = useState(defaultNotebookId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<MemoDetail | null>(null);
  const inflight = useRef(false);
  const alive = useRef(false);
  const fallbackIds = useRef(new Map<string, string>());
  const anchor = useRef<ReturnType<typeof trackNoteLinkRange> | null>(null);
  useLayoutEffect(() => {
    alive.current = true;
    anchor.current = trackNoteLinkRange(request);
    return () => {
      alive.current = false;
      anchor.current?.dispose();
    };
  }, [request]);
  const selectTarget = async () => {
    if (inflight.current || !title.trim() || !notebookId || !sourceIsCurrent()) return;
    const editor = request.editor;
    const key = "edgeever.note-link-create." + JSON.stringify([scope, request.sourceId, notebookId, title.trim()]);
    if (!created && window.navigator.onLine === false) {
      setError(t("noteLinkPicker.createOffline"));
      return;
    }
    let requestId = fallbackIds.current.get(key) ?? createClientUuid();
    try {
      requestId = window.sessionStorage.getItem(key) ?? requestId;
      window.sessionStorage.setItem(key, requestId);
    } catch {
      /* Storage can be disabled; keep retries stable within the dialog. */
    }
    fallbackIds.current.set(key, requestId);
    inflight.current = true;
    setBusy(true);
    setError("");
    try {
      const target = created ?? (await create({ requestId, notebookId, title: title.trim() }));
      if (!alive.current || editor.isDestroyed || !editor.isEditable || !sourceIsCurrent()) return;
      const position = created
        ? { from: editor.state.selection.to, to: editor.state.selection.to }
        : anchor.current?.read();
      if (!position) {
        setCreated(target);
        return;
      }
      if (!insertSuggestedNoteLink({ editor, range: position, item: target, labels: { untitled: title } })) {
        setCreated(target);
        return;
      }
      try {
        window.sessionStorage.removeItem(key);
      } catch {
        /* optional browser storage */
      }
      onClose();
    } catch (cause) {
      if (alive.current) setError(cause instanceof Error ? cause.message : t("noteLinkPicker.createFailed"));
    } finally {
      inflight.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !inflight.current) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!request.editor.isDestroyed && sourceIsCurrent()) request.editor.commands.focus();
        }}
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle>{t("noteLinkPicker.create")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void selectTarget();
          }}
        >
          <label className="grid gap-1 text-sm">
            {t("noteLinkPicker.noteTitle")}
            <Input
              value={title}
              maxLength={160}
              required
              disabled={busy || Boolean(created)}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            {t("mobileNotebookPicker.notebookFallback")}
            <select
              className="h-10 rounded-md border bg-background px-3"
              required
              value={notebookId}
              onChange={(event) => setNotebookId(event.target.value)}
              disabled={busy || Boolean(created)}
            >
              {notebooks.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.selectLabel}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p role="alert" className="break-words text-sm text-red-600">
              {error}
            </p>
          )}
          {created && (
            <p role="status" className="text-sm">
              {t("noteLinkPicker.createdDetached")}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={busy || !title.trim() || !notebookId}>
              {t(created ? "noteLinkPicker.linkHere" : "noteLinkPicker.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
