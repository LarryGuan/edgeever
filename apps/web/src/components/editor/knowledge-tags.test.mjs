import { expect, test } from "bun:test";
import { getSchema } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { KnowledgeTagExtension } from "./knowledge-tags.ts";

const schema = getSchema([StarterKit]);
const [tags] = KnowledgeTagExtension.config.addProseMirrorPlugins();
const makeState = (...paragraphs) => EditorState.create({
  schema, plugins: [tags],
  doc: schema.node("doc", null, paragraphs.map(text => schema.node("paragraph", null, schema.text(text)))),
});
const decorations = state => tags.props.decorations(state).find();
const snapshot = state => decorations(state).map(d => [d.from, d.to, d.type.attrs["data-knowledge-tag"]]);
function assertTags(state, names) {
  const actual = snapshot(state);
  const fresh = EditorState.create({ doc: state.doc, plugins: [tags] });
  expect(actual).toEqual(snapshot(fresh));
  expect(actual.map(([, , name]) => name)).toEqual(names);
}

test("editing a Chinese tag only replaces decorations in its own paragraph", () => {
  let state = makeState("#保留", "#项目/交付", "#尾部");
  const [first, , last] = decorations(state);
  const end = state.doc.child(0).nodeSize + state.doc.child(1).nodeSize - 1;
  state = state.apply(state.tr.insertText("复盘", end));
  assertTags(state, ["保留", "项目/交付复盘", "尾部"]);
  const changed = decorations(state);
  expect(changed[0].type).toBe(first.type);
  expect(changed[2].type).toBe(last.type);
  expect(changed[2].from).toBe(last.from + 2);
});

test("split and joined paragraphs add and remove tags at the new word boundary", () => {
  let state = makeState("文字#主题", "#尾部");
  assertTags(state, ["尾部"]);
  state = state.apply(state.tr.split(3));
  assertTags(state, ["主题", "尾部"]);
  state = state.apply(state.tr.join(state.doc.child(0).nodeSize));
  assertTags(state, ["尾部"]);
});

test("code marks exclude and restore inline tags even when positions do not move", () => {
  let state = makeState("#项目 与 #复盘", "#其他");
  const last = decorations(state)[2];
  const mark = schema.marks.code.create();
  state = state.apply(state.tr.addMark(1, 4, mark));
  assertTags(state, ["复盘", "其他"]);
  state = state.apply(state.tr.removeMark(1, 4, mark));
  assertTags(state, ["项目", "复盘", "其他"]);
  expect(decorations(state)[2].type).toBe(last.type);
});

test("two edits in a transaction map ranges into the final document", () => {
  let state = makeState("#一", "#中间", "#三");
  const middle = decorations(state)[1];
  const tr = state.tr.insertText("号", state.doc.content.size - 1);
  tr.insertText("号", 3);
  state = state.apply(tr);
  assertTags(state, ["一号", "中间", "三号"]);
  expect(decorations(state)[1].type).toBe(middle.type);
});

test("node attribute operations without text ranges fall back to a fresh decoration set", () => {
  const heading = schema.node("heading", { level: 2 }, schema.text("#标题"));
  let state = EditorState.create({ doc: schema.node("doc", null, [heading]), plugins: [tags] });
  const previous = decorations(state)[0];
  state = state.apply(state.tr.setNodeAttribute(0, "level", 3));
  assertTags(state, ["标题"]);
  expect(decorations(state)[0].type).not.toBe(previous.type);
});
