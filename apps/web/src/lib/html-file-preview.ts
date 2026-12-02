import DOMPurify from "dompurify";

export const HTML_FILE_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;

export type HtmlFilePreviewLoadResult =
  | { ok: true; html: string }
  | { ok: false; reason: "too-large" | "encoding" };

const HTML_PREVIEW_CSP = [
  "default-src 'none'",
  "img-src data:",
  "media-src data:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const INTERACTIVE_HTML_PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "script-src-attr 'none'",
  "img-src data:",
  "media-src data:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "connect-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "navigate-to 'none'",
].join("; ");

type PreservedInlineScript = {
  content: string;
  type: "classic" | "module" | "application/json" | "application/ld+json";
};

const preserveInlineScripts = (html: string) => {
  const source = html.toLowerCase();
  let placeholderAttribute = `data-edgeever-inline-script-${Math.random().toString(36).slice(2)}`;
  while (source.includes(placeholderAttribute)) placeholderAttribute += "x";
  const scripts: PreservedInlineScript[] = [];
  const withPlaceholders = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_tag, rawAttributes: string, content: string) => {
    if (/\bsrc\s*=/i.test(rawAttributes)) return "";
    const typeMatch = rawAttributes.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? "").trim().toLowerCase();
    const type: PreservedInlineScript["type"] | null = rawType === "module"
      ? "module"
      : rawType === "application/json" || rawType === "application/ld+json"
        ? rawType
        : rawType === "" || rawType === "text/javascript" || rawType === "application/javascript"
          ? "classic"
          : null;
    if (!type) return "";
    const index = scripts.push({ content, type }) - 1;
    return `<template ${placeholderAttribute}="${index}"></template>`;
  });
  return { html: withPlaceholders, placeholderAttribute, scripts };
};

const restoreInlineScripts = (
  html: string,
  placeholderAttribute: string,
  scripts: PreservedInlineScript[],
) => html.replace(
  new RegExp(`<template\\s+${placeholderAttribute}="(\\d+)"\\s*><\\/template>`, "g"),
  (_placeholder, indexText: string) => {
    const script = scripts[Number(indexText)];
    if (!script) return "";
    const typeAttribute = script.type === "classic" ? "" : ` type="${script.type}"`;
    return `<script${typeAttribute}>${script.content.replace(/<\/script/gi, "<\\/script")}</script>`;
  },
);

export const decodeHtmlFilePreview = async (blob: Blob): Promise<HtmlFilePreviewLoadResult> => {
  if (blob.size > HTML_FILE_PREVIEW_MAX_BYTES) return { ok: false, reason: "too-large" };
  try {
    return {
      ok: true,
      html: new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer()),
    };
  } catch {
    return { ok: false, reason: "encoding" };
  }
};

export const sanitizeHtmlFilePreview = (html: string, { allowScripts = false }: { allowScripts?: boolean } = {}) => {
  const preserved = allowScripts ? preserveInlineScripts(html) : null;
  const sanitized = String(DOMPurify.sanitize(preserved?.html ?? html, {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: [
      "script",
      "iframe",
      "frame",
      "frameset",
      "object",
      "embed",
      "form",
      "base",
      "link",
      "meta",
    ],
    FORBID_ATTR: ["srcdoc", "action", "formaction", "ping"],
    ALLOWED_URI_REGEXP: /^(?:#|data:(?:image|audio|video|font)\/)/i,
    ALLOW_UNKNOWN_PROTOCOLS: false,
    ...(allowScripts ? { ADD_TAGS: ["template"] } : {}),
  }));
  const restored = preserved
    ? restoreInlineScripts(sanitized, preserved.placeholderAttribute, preserved.scripts)
    : sanitized;
  const policy = `<meta http-equiv="Content-Security-Policy" content="${allowScripts ? INTERACTIVE_HTML_PREVIEW_CSP : HTML_PREVIEW_CSP}">`;
  if (/<head(?:\s[^>]*)?>/i.test(restored)) {
    return restored.replace(/<head(\s[^>]*)?>/i, (head) => `${head}${policy}`);
  }
  return `<!doctype html><html><head>${policy}</head><body>${restored}</body></html>`;
};
