import { expect, test } from "@playwright/test";

test("a nested inline tag opens matching paragraphs and returns to its position", async ({ page }) => {
  const uid = crypto.randomUUID().slice(0, 8);
  const title = `Tag navigation ${uid}`;
  const tag = `项目/复盘${uid}`;
  const text = `本次交付记录 #${tag}`;
  const notebooks = (await (await page.request.get("/api/v1/notebooks")).json()).notebooks;
  const { memo } = await (await page.request.post("/api/v1/memos", {
    data: { notebookId: notebooks[0].id, title, contentMarkdown: `开头\n\n${text}\n\n结尾` },
  })).json();
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(title);
    await page.locator(`[data-memo-id="${memo.id}"]`).locator("button").first().click();
    const editor = page.locator(".ProseMirror[contenteditable=true]");
    await editor.locator(`[data-knowledge-tag="${tag}"]`).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "匹配所有所选标签的段落" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: `#${tag} ×` })).toBeVisible();
    await dialog.getByRole("button", { name: `${title} ${text}` }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => editor.evaluate(() =>
      window.getSelection()?.anchorNode?.parentElement?.closest("p")?.textContent
    )).toBe(text);
  } finally {
    await page.request.delete(`/api/v1/memos/${memo.id}`);
  }
});
