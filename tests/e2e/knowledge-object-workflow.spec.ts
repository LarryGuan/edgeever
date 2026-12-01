import { expect, test } from "@playwright/test";

test("an existing note can be mentioned by alias and a role can cite the mentioning note", async ({ page }) => {
  const uid = crypto.randomUUID().slice(0, 8);
  const personTitle = `孙延-${uid}`;
  const alias = `小孙${uid}`;
  const projectTitle = `试点项目-${uid}`;
  const sourceTitle = `决议-${uid}`;
  const { notebooks } = await (await page.request.get("/api/v1/notebooks")).json();
  const created: string[] = [];
  const newNote = async (title: string, contentMarkdown: string) => {
    const response = await page.request.post("/api/v1/memos", { data: { title, notebookId: notebooks[0].id, contentMarkdown } });
    expect(response.ok()).toBe(true);
    const { memo } = await response.json();
    created.push(memo.id);
    return memo.id as string;
  };
  const openNote = async (title: string, id: string) => {
    await page.getByPlaceholder("搜索笔记").fill(title);
    await page.locator(`[data-memo-id="${id}"]`).locator("button").first().click();
    await expect(page.getByPlaceholder("无标题笔记")).toHaveValue(title);
  };

  try {
    const personId = await newNote(personTitle, "联系人资料");
    const projectId = await newNote(projectTitle, "项目资料");
    const sourceId = await newNote(sourceTitle, "本次会议指定负责人");
    expect((await page.request.put(`/api/v1/knowledge/objects/${projectId}`, { data: { typeKey: "project" } })).ok()).toBe(true);
    await page.goto("/");
    await page.getByRole("button", { name: "全部笔记", exact: true }).click();
    await openNote(personTitle, personId);
    await page.getByRole("button", { name: "对象", exact: true }).click();
    const profile = page.getByRole("dialog", { name: "对象主页" });
    await profile.getByRole("button", { name: "标记为对象" }).click();
    await profile.getByLabel("对象类型").selectOption("person");
    await profile.getByLabel("别名（用逗号分隔）").fill(alias);
    await profile.getByLabel("简介").fill("试点项目联系人");
    await profile.getByRole("button", { name: "保存", exact: true }).click();
    await expect(profile.getByText(`别名 · ${alias}`)).toBeVisible();
    await page.keyboard.press("Escape");

    await openNote(sourceTitle, sourceId);
    const editor = page.locator(".ProseMirror[contenteditable=true]");
    await editor.click();
    await editor.press("ControlOrMeta+End");
    await page.keyboard.insertText(` @${alias}`);
    const suggestion = page.getByRole("option").filter({ hasText: personTitle });
    await expect(suggestion).toContainText(alias);
    await suggestion.click();
    await expect(editor.locator(`a[href="#memo=${personId}"]`)).toHaveText(personTitle);
    await editor.press("ControlOrMeta+s");
    await expect.poll(async () => (await (await page.request.get(`/api/v1/memos/${sourceId}`)).json()).memo.contentMarkdown)
      .toContain(`#memo=${personId}`);

    await openNote(personTitle, personId);
    await page.getByRole("button", { name: "对象", exact: true }).click();
    await expect(profile.getByRole("button", { name: new RegExp(sourceTitle) })).toBeVisible();
    await profile.getByRole("button", { name: "记录关系" }).click();
    await profile.getByLabel("终点 · 项目").fill(projectTitle);
    await profile.getByRole("button", { name: projectTitle, exact: true }).click();
    await profile.getByLabel("角色名称").fill("负责人");
    await profile.getByText("依据笔记", { exact: true }).locator("..").getByRole("button", { name: "更换" }).click();
    await profile.getByLabel("依据笔记").fill(sourceTitle);
    await profile.getByLabel("依据笔记").locator("..").getByRole("button", { name: new RegExp(sourceTitle) }).click();
    await profile.getByRole("button", { name: "确认记录" }).click();
    const relation = profile.getByRole("listitem").filter({ hasText: projectTitle });
    await expect(relation).toContainText("负责人");
    await expect(relation.getByRole("button", { name: new RegExp(sourceTitle + " · v[0-9]+") })).toBeVisible();
    const sourcePath = `/api/v1/memos/${sourceId}`;
    const { editSession } = await (await page.request.post(sourcePath + "/edit-sessions")).json();
    const laterText = "会后补充：负责人另行通知。";
    const update = await page.request.patch(sourcePath, { data: {
      editSessionId: editSession.id,
      expectedRevision: editSession.baseRevision,
      expectedContentHash: editSession.baseContentHash,
      contentMarkdown: laterText,
    } });
    expect(update.ok(), await update.text()).toBe(true);
    expect((await update.json()).memo.contentMarkdown).toBe(laterText);
    await relation.getByRole("button", { name: /查看记录时的正文/ }).click();
    await expect(relation.locator("pre")).toContainText(`#memo=${personId}`);
    await expect(relation.locator("pre")).not.toContainText(laterText);
  } finally {
    for (const id of created) await page.request.delete(`/api/v1/memos/${id}`);
  }
});
