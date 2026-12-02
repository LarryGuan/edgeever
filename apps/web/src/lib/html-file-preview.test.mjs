import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { parseHTML } from "linkedom";

const installedGlobals = ["window", "document", "Node", "Element", "HTMLElement"];
const originalGlobals = new Map(installedGlobals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const { window: previewWindow } = parseHTML("<html><body></body></html>");
for (const key of installedGlobals) {
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: key === "window" ? previewWindow : previewWindow[key] });
}
const { decodeHtmlFilePreview, HTML_FILE_PREVIEW_MAX_BYTES, sanitizeHtmlFilePreview } = await import("./html-file-preview.ts?browser-runtime");
for (const key of installedGlobals) {
  const descriptor = originalGlobals.get(key);
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else delete globalThis[key];
}

const previewSource = readFileSync(new URL("../components/file-document/HtmlFilePreview.tsx", import.meta.url), "utf8");
const policySource = readFileSync(new URL("./html-file-preview.ts", import.meta.url), "utf8");
const publicPreviewSource = readFileSync(new URL("../components/file-document/PublicFileDocumentPreview.tsx", import.meta.url), "utf8");
const publicShareSource = readFileSync(new URL("../components/PublicSharePage.tsx", import.meta.url), "utf8");

describe("HTML file preview", () => {
  test("accepts UTF-8 within the preview limit", async () => {
    await expect(decodeHtmlFilePreview(new Blob(["<!doctype html><p>你好</p>"]))).resolves.toEqual({
      ok: true,
      html: "<!doctype html><p>你好</p>",
    });
  });

  test("rejects oversized or invalid UTF-8 input", async () => {
    await expect(decodeHtmlFilePreview(new Blob([new Uint8Array(HTML_FILE_PREVIEW_MAX_BYTES + 1)]))).resolves.toEqual({
      ok: false,
      reason: "too-large",
    });
    await expect(decodeHtmlFilePreview(new Blob([new Uint8Array([0xc3, 0x28])]))).resolves.toEqual({
      ok: false,
      reason: "encoding",
    });
  });

  test("uses an opaque iframe sandbox and a deny-by-default content policy", () => {
    expect(previewSource).toContain('sandbox={interactive ? "allow-scripts" : ""}');
    expect(policySource).toContain("default-src 'none'");
    expect(policySource).toContain("connect-src 'none'");
    expect(policySource).toContain('"script"');
    expect(policySource).toContain('"form"');
  });

  test("allows only inline scripts for the opt-in fullscreen public view", () => {
    expect(policySource).toContain("script-src 'unsafe-inline'");
    expect(policySource).toContain("script-src-attr 'none'");
    expect(policySource).toContain("worker-src 'none'");
    expect(policySource).toContain("navigate-to 'none'");
    expect(policySource).toContain('ADD_TAGS: ["template"]');
    expect(policySource).toContain("preserveInlineScripts");
    expect(policySource).toContain("restoreInlineScripts");
    expect(policySource).toContain('if (/\\bsrc\\s*=/i.test(rawAttributes)) return ""');
    expect(publicPreviewSource).toContain('className="h-[100dvh] w-full overflow-hidden bg-white"');
    expect(publicPreviewSource).toContain("<HtmlFilePreview resource={resource} readResource={readResource} interactive />");
    expect(publicShareSource).toContain('share?.htmlPresentation === "interactive"');
    expect(publicShareSource).toContain("interactiveHtml />");
  });

  test("restores executable inline scripts after sanitizing and drops external scripts", () => {
    const html = sanitizeHtmlFilePreview(`<!doctype html><html><head>
      <script src="https://untrusted.example/app.js"></script>
      </head><body><button id="target">Before</button>
      <script>document.getElementById("target").textContent = "After";</script>
      </body></html>`, { allowScripts: true });
    expect(html).toContain('<script>document.getElementById("target").textContent = "After";</script>');
    expect(html).not.toContain("untrusted.example");
    expect(html).not.toContain("edgeever-inline-script");
  });
});
