import { expect, test } from "@playwright/test";

test("creating a note from @ survives a lost response and persists a cross-device link", async ({ page, browser }) => {
  const unique = crypto.randomUUID().slice(0, 8);
  const title = `Link source ${unique}`;
  const targetTitle = `引用目标${unique}`;
  const books = (await (await page.request.get("/api/v1/notebooks")).json()).notebooks;
  const source = (await (await page.request.post("/api/v1/memos", {
    data: { title, notebookId: books[0].id, contentMarkdown: "Source" },
  })).json()).memo;
  const book = (await (await page.request.post("/api/v1/notebooks", { data: { name: `Link target ${unique}` } })).json()).notebook;
  let targetId = "";
  let attempts = 0;
  try {
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await page.getByPlaceholder("搜索笔记").fill(title);
    await page.locator(`[data-memo-id="${source.id}"]`).locator("button").first().click();
    const editor = page.locator(".ProseMirror[contenteditable=true]");
    await editor.click();
    await page.keyboard.press("ControlOrMeta+End");
    await page.keyboard.insertText(` @${targetTitle}`);
    await page.getByRole("option", { name: `新建并引用 · ${targetTitle}` }).click();
    const dialog = page.getByRole("dialog", { name: "新建并引用" });
    await expect(dialog.getByRole("combobox")).toHaveValue(source.notebookId);
    await dialog.getByRole("combobox").selectOption(book.id);
    await page.route("**/api/v1/note-link-targets", async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      expect(response.ok()).toBe(true);
      if (!targetId) targetId = body.memo.id;
      expect(body.memo.id).toBe(targetId);
      expect(body.memo.notebookId).toBe(book.id);
      if (++attempts === 1) return route.abort();
      await route.fulfill({ response });
    });
    const confirm = dialog.getByRole("button", { name: "新建并引用", exact: true });
    await confirm.click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(editor).toContainText(`@${targetTitle}`);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(editor.locator(`a[href="#memo=${targetId}"]`)).toHaveText(targetTitle);
    await expect(page.getByPlaceholder("无标题笔记")).toHaveValue(title);
    expect(attempts).toBe(2);
    await editor.press("ControlOrMeta+s");
    const reader = await browser.newContext({ baseURL: page.url(), storageState: await page.context().storageState() });
    try {
      await expect.poll(async () => (await (await reader.request.get(`/api/v1/memos/${source.id}`)).json()).memo.contentMarkdown,
        { timeout: 20000 }).toContain(`#memo=${targetId}`);
      expect((await (await reader.request.get(`/api/v1/memos/${targetId}`)).json()).memo.title).toBe(targetTitle);
    } finally { await reader.close(); }
  } finally {
    await page.unrouteAll({ behavior: "wait" });
    for (const id of [source.id, targetId].filter(Boolean)) {
      await page.request.delete(`/api/v1/memos/${id}`);
    }
    await page.request.delete(`/api/v1/notebooks/${book.id}`);
  }
});
