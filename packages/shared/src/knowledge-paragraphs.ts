import type { TiptapDoc, TiptapNode, TiptapTextNode } from "./content";
import { parseMemoLinkHref } from "./note-links";

/** Positions refer to UTF-16 offsets in the supplied text, including the #. */
export const findInlineTags = (text: string) => {
  const matches = [];
  const syntax =
    /(?:^|[\s，。；：！？、（）【】《》“”‘’(),;!?])#([\p{L}\p{N}\p{M}_-]+(?:\/[\p{L}\p{N}\p{M}_-]+)*)(?![\/\p{L}\p{N}\p{M}_-])/gu;
  for (const match of text.matchAll(syntax)) {
    const name = match[1]!;
    const to = match.index + match[0].length;
    matches.push({ name, from: to - name.length - 1, to });
  }
  return matches;
};

export type KnowledgeParagraph = { paragraph: number; text: string; tags: string[]; mentions: string[] };

export const extractKnowledgeParagraphs = (doc: TiptapDoc): KnowledgeParagraph[] => {
  const result: KnowledgeParagraph[] = [];
  const visit = (node: TiptapNode | TiptapTextNode) => {
    if ("text" in node || node.type === "codeBlock") return;
    if (node.type !== "paragraph" && node.type !== "heading") {
      node.content?.forEach(visit);
      return;
    }
    let rendered = "";
    let searchable = "";
    const mentions = new Set<string>();
    for (const child of node.content ?? []) {
      if ("text" in child) {
        let protectedText = false;
        for (const mark of child.marks ?? []) {
          if (mark.type === "code" || mark.type === "link") protectedText = true;
          if (mark.type === "link") {
            const target = parseMemoLinkHref(mark.attrs?.href);
            if (target) mentions.add(target);
          }
        }
        rendered += child.text;
        searchable += protectedText ? "\uFFFC".repeat(child.text.length) : child.text;
      } else {
        const target = parseMemoLinkHref(child.attrs?.href);
        if (target) mentions.add(target);
        const placeholder = child.type === "hardBreak" ? "\n" : "\uFFFC";
        rendered += placeholder;
        searchable += placeholder;
      }
    }
    result.push({
      paragraph: result.length,
      text: rendered,
      tags: findInlineTags(searchable).map((t) => t.name),
      mentions: [...mentions],
    });
  };
  doc.content.forEach(visit);
  return result;
};
