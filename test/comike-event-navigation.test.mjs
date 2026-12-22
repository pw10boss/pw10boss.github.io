import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as model from "../comike-log/model.mjs";

async function setup(userName) {
  const elements = new Map();
  const handlers = {};
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: "", innerHTML: "", textContent: "", hidden: false,
      classList: { toggle() {}, add() {}, remove() {} },
      addEventListener() {}, querySelectorAll() { return []; }
    });
    return elements.get(id);
  };
  const source = (await readFile(new URL("../comike-log/app.mjs", import.meta.url), "utf8"))
    .replace(/^import .*;\n/gm, "")
    .replace(/\nrender\(\);\ninitialize\(\);\nsetInterval\(.*\);\s*$/, "");
  const context = {
    ...model, esc: model.escapeHtml, compressAvatarImage() {}, compressMemoImage() {},
    document: {
      getElementById: element, querySelectorAll: () => [],
      addEventListener(type, handler) { handlers[type] = handler; },
      body: { classList: { toggle() {} } }
    },
    window: { addEventListener() {} }, console, setTimeout, clearTimeout
  };
  vm.runInNewContext(source + `
    session = { ready: true, userName: ${JSON.stringify(userName)} };
    data.events = [{ id: "event1", name: "C109", createdBy: "Alice", eventType: "single" }];
    globalThis.show = render;
  `, context);
  context.show();
  return { element, handlers };
}

test("event title and circle list both open the same event, while edit is owner-only", async () => {
  for (const user of ["Alice", "ゲスト"]) {
    const app = await setup(user);
    const html = app.element("eventsList").innerHTML;
    const buttons = [...html.matchAll(/<button[^>]*data-event="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
    assert.deepEqual(buttons.map((button) => [button[1], button[2]]), [
      ["event1", "C109"], ["event1", "サークル一覧"]
    ]);
    assert.equal(html.includes('data-edit-event="event1">編集</button>'), user === "Alice");
    for (const button of buttons) {
      await app.handlers.click({ target: { closest: () => ({ id: "", dataset: { event: button[1] } }) } });
      assert.equal(app.element("eventView").hidden, false);
      assert.equal(app.element("eventTitle").textContent, "C109");
      await app.handlers.click({ target: { closest: () => ({ id: "backEvents", dataset: {} }) } });
      assert.equal(app.element("eventsView").hidden, false);
    }
  }
});
