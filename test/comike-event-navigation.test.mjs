import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as model from "../comike-log/model.mjs";

async function setup(userName, compress = async () => "data:image/jpeg;base64,new") {
  const elements = new Map();
  const handlers = {};
  const element = (id) => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        value: "", innerHTML: "", textContent: "", hidden: false, handlers: {},
        classList: {
          toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
          add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
          contains(name) { return classes.has(name); }
        },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        removeAttribute(name) { delete this[name]; },
        querySelectorAll() { return []; }, reset() {}, closest() { return { id: "eventCircleModal" }; }
      });
    }
    return elements.get(id);
  };
  const source = (await readFile(new URL("../comike-log/app.mjs", import.meta.url), "utf8"))
    .replace(/^import .*;\n/gm, "")
    .replace(/\nrender\(\);\ninitialize\(\);\nsetInterval\(.*\);\s*$/, "");
  const context = {
    ...model, esc: model.escapeHtml, compressAvatarImage() {}, compressMemoImage: compress,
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
    globalThis.prepareCircle = (storeMock) => {
      data.circles = [{ id: "circle1", name: "Circle" }];
      data.eventCircles = [{ id: "entry1", eventId: "event1", circleId: "circle1", createdBy: "Alice", locations: ["A 1"], menuImage: "data:image/jpeg;base64,old" }];
      store = storeMock;
      storeReady = true;
      types.forEach((type) => loaded.add(type));
      activeEvent = "event1";
      editingCircle = "entry1";
      resetMenuImage(data.eventCircles[0].menuImage);
      render();
    };
  `, context);
  context.show();
  return { element, handlers, prepareCircle: context.prepareCircle };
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

test("menu image thumbnail opens, upload waits for processing, and editing saves or clears the image", async () => {
  let resolveImage;
  const pending = new Promise((resolve) => { resolveImage = resolve; });
  const app = await setup("Alice", () => pending);
  const saved = [];
  app.prepareCircle({ setEventCircleLocations: async (...args) => saved.push(args) });
  const html = app.element("eventCirclesList").innerHTML;
  assert.match(html, /data-open-menu-image="entry1"/);
  assert.ok(html.indexOf("circle-card-head") < html.indexOf('data-open-menu-image="entry1"'));
  await app.handlers.click({ target: { closest: () => ({ id: "", dataset: { openMenuImage: "entry1" } }) } });
  assert.equal(app.element("menuImageFull").src, "data:image/jpeg;base64,old");
  assert.equal(app.element("menuImageModal").classList.contains("open"), true);
  const upload = app.element("eventCircleMenuInput").handlers.change({ target: { files: [{}] } });
  const submit = app.element("eventCircleForm").handlers.submit;
  const event = { preventDefault() {}, submitter: { disabled: false } };
  await submit(event);
  assert.equal(saved.length, 0);
  resolveImage("data:image/jpeg;base64,new");
  await upload;
  assert.equal(app.element("eventCircleMenuPreview").src, "data:image/jpeg;base64,new");
  app.element("eventCircleLocationRows").querySelectorAll = () => [{
    querySelectorAll: () => [{ value: "A" }, { value: "1" }]
  }];
  await submit(event);
  assert.equal(saved[0][5], "data:image/jpeg;base64,new");
  app.element("clearEventCircleMenu").handlers.click();
  await submit(event);
  assert.equal(saved[1][5], "");
});

test("clearing an image while it is being processed does not restore it afterward", async () => {
  let resolveImage;
  const app = await setup("Alice", () => new Promise((resolve) => { resolveImage = resolve; }));
  app.prepareCircle({});
  const upload = app.element("eventCircleMenuInput").handlers.change({ target: { files: [{}] } });
  app.element("clearEventCircleMenu").handlers.click();
  resolveImage("data:image/jpeg;base64,late");
  await upload;
  assert.equal(app.element("eventCircleMenuPreview").hidden, true);
  assert.equal(app.element("eventCircleMenuPreview").src, undefined);
});
