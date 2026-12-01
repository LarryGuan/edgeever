import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep, ReplaceAroundStep, ReplaceStep } from "@tiptap/pm/transform";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node } from "@tiptap/pm/model";
import { findInlineTags } from "@edgeever/shared";
import { showKnowledge, type ParagraphHit } from "@/lib/knowledge";

const decorationsIn = (doc: Node, from: number, to: number) => {
  const decorations: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
    let searchable = "";
    node.forEach((child) => {
      const protectedText = child.marks.some((mark) => mark.type.name === "link" || mark.type.name === "code");
      searchable +=
        child.isText && !protectedText
          ? child.text
          : child.type.name === "hardBreak"
            ? "\n"
            : "\uFFFC".repeat(child.nodeSize);
    });
    for (const tag of findInlineTags(searchable)) {
      decorations.push(
        Decoration.inline(pos + 1 + tag.from, pos + 1 + tag.to, {
          class: "cursor-pointer text-emerald-700 hover:underline",
          "data-knowledge-tag": tag.name,
        }),
      );
    }
    return false;
  });
  return decorations;
};
const collectDecorations = (doc: Node) => DecorationSet.create(doc, decorationsIn(doc, 0, doc.content.size));

function updateDecorations(tr: Transaction, previous: DecorationSet) {
  if (!tr.docChanged) return previous;
  const ranges: { from: number; to: number }[] = [];
  for (const [index, step] of tr.steps.entries()) {
    // Mark steps change tag visibility without moving a single document position.
    if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep ||
      step instanceof AddMarkStep || step instanceof RemoveMarkStep)) return collectDecorations(tr.doc);
    const mapping = tr.mapping.slice(index);
    const start = tr.doc.resolve(mapping.map(step.from, -1));
    const end = tr.doc.resolve(mapping.map(step.to, 1));
    // A boundary edit can join or split a tag anywhere in the affected paragraph.
    ranges.push({
      from: start.parent.isTextblock ? start.start() : start.pos,
      to: end.parent.isTextblock ? end.end() : end.pos,
    });
  }
  const merged: typeof ranges = [];
  for (const range of ranges.sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else merged.push(range);
  }
  let result = previous.map(tr.mapping, tr.doc);
  for (const { from, to } of merged) {
    result = result.remove(result.find(from, to)).add(tr.doc, decorationsIn(tr.doc, from, to));
  }
  return result;
}
const tagKey = new PluginKey<DecorationSet>("edgeeverInlineTags");
export const KnowledgeTagExtension = Extension.create({
  name: "knowledgeInlineTags",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tagKey,
        state: {
          init: (_, state) => collectDecorations(state.doc),
          apply: updateDecorations,
        },
        props: {
          decorations: (state) => tagKey.getState(state),
          handleClick: (_view, _pos, event) => {
            const tag = (event.target as Element | null)
              ?.closest?.("[data-knowledge-tag]")
              ?.getAttribute("data-knowledge-tag");
            if (!tag || event.altKey || event.shiftKey) return false;
            showKnowledge({ tab: "tags", tag });
            return true;
          },
        },
      }),
    ];
  },
});

export const jumpToKnowledgeHit = (editor: Editor, hit: ParagraphHit) => {
  const matches: { pos: number; text: string }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "codeBlock") return false;
    if (node.type.name !== "paragraph" && node.type.name !== "heading") return;
    matches.push({
      pos,
      text: node.textBetween(0, node.content.size, "", (child) =>
        child.type.name === "hardBreak" ? "\n" : "\uFFFC",
      ),
    });
    return false;
  });
  const same = matches[hit.paragraph];
  const target = same?.text.startsWith(hit.text) ? same : matches.find((m) => m.text.startsWith(hit.text));
  if (target) {
    editor.commands.setTextSelection(target.pos + 1);
    const element = editor.view.nodeDOM(target.pos);
    if (element instanceof HTMLElement) element.scrollIntoView({ block: "center" });
  }
};
