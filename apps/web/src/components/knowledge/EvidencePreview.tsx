import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiRequestError } from "@/lib/api";
import { Problem, useKnowledge, useWords } from "./controls";

export function EvidencePreview({ memoId, revision }: { memoId: string; revision: number }) {
  const tr = useWords();
  const [show, setShow] = useState(false);
  return (
    <div className="space-y-1">
      <button type="button" aria-expanded={show} className="text-xs underline" onClick={() => setShow(!show)}>
        {tr("readRecordedVersion")} · v{revision}
      </button>
      {show && <EvidenceText memoId={memoId} revision={revision} />}
    </div>
  );
}
function EvidenceText({ memoId, revision }: { memoId: string; revision: number }) {
  const tr = useWords();
  const { scope } = useKnowledge();
  const q = useQuery({
    queryKey: ["knowledge", scope, "evidence", memoId, revision],
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const { memo } = await api.getMemo(memoId);
      if (memo.revision === revision) return { markdown: memo.contentMarkdown };
      const { revisions } = await api.listMemoRevisions(memoId, revision);
      const recorded = revisions.find((r) => r.revision === revision);
      return recorded ? { markdown: recorded.contentMarkdown } : null;
    },
  });
  if (q.isPending) return <small>{tr("loadingRecordedVersion")}</small>;
  if (q.error instanceof ApiRequestError && (q.error.status === 404 || q.error.status === 403)) {
    return <small>{tr("theEvidenceNoteIsUnavailable")}</small>;
  }
  if (q.error) return <Problem error={q.error} />;
  if (!q.data) return <small>{tr("theRecordedVersionIsUnavailableInHistory")}</small>;
  return (
    <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">
      {q.data.markdown || tr("thisVersionHasAnEmptyBody")}
    </pre>
  );
}
