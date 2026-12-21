import test from "node:test";
import assert from "node:assert/strict";
import { filterReports, initReport } from "../shared/report.mjs";

test("filters and sorts reports by app, including legacy ramen reports", () => {
  const reports = [
    { id: "legacy", reportedAt: 1 },
    { id: "home", appId: "home", reportedAt: 3 },
    { id: "ramen", appId: "ramen", reportedAt: 2 }
  ];
  assert.deepEqual(filterReports(reports, "ramen").map((report) => report.id), ["ramen", "legacy"]);
  assert.deepEqual(filterReports(reports, "home").map((report) => report.id), ["home"]);
  assert.equal(reports[0].id, "legacy");
});

function setup(appId) {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, {
        value: "", innerHTML: "", textContent: "", hidden: false, disabled: false,
        dataset: {}, handlers: {}, classList: { toggle() {} },
        addEventListener(type, handler) { this.handlers[type] = handler; },
        setAttribute(name, value) { this[name] = value; },
        querySelectorAll() { return []; }, reset() { this.resetCalled = true; }
      });
    }
    return elements.get(id);
  }
  globalThis.document = { getElementById: element };
  let guest = true;
  let admin = false;
  let opened = 0;
  let closed = 0;
  const writes = [];
  const updates = [];
  const messages = [];
  const ui = initReport({
    appId, appVersion: "v-test", getUser: () => "Alice",
    isGuest: () => guest, isAdmin: () => admin,
    create: async (payload) => writes.push(payload),
    setStatus: async (id, status) => updates.push({ id, status }),
    open: () => opened++, close: () => closed++,
    notify: (message) => messages.push(message), sync() {}
  });
  return {
    element, ui, writes, updates, messages,
    setGuest(value) { guest = value; },
    setAdmin(value) { admin = value; },
    get opened() { return opened; }, get closed() { return closed; }
  };
}

for (const appId of ["home", "ramen", "comike"]) {
  test(`${appId} reports require login and record the current app and version`, async () => {
    const app = setup(appId);
    app.element("bugReportTitle").value = "  title ";
    app.element("bugReportDescription").value = "  details ";
    app.ui.open();
    await app.element("bugReportForm").handlers.submit({ preventDefault() {} });
    assert.equal(app.opened, 0);
    assert.equal(app.writes.length, 0);
    app.setGuest(false);
    app.ui.open();
    await app.element("bugReportForm").handlers.submit({ preventDefault() {} });
    assert.equal(app.opened, 1);
    assert.equal(app.writes[0].appId, appId);
    assert.equal(app.writes[0].appVersion, "v-test");
    assert.equal(app.writes[0].reporter, "Alice");
    assert.equal(app.writes[0].title, "title");
    app.setGuest(true);
    app.ui.refreshSession();
    assert.equal(app.closed, 1);
  });
}

test("report list escapes content and only offers status editing to ADMIN", () => {
  const app = setup("home");
  app.setGuest(false);
  app.ui.setReports([{ id: "1", appId: "home", title: "<img>", description: "x", status: "resolved" }]);
  assert.match(app.element("bugReportList").innerHTML, /&lt;img&gt;/);
  assert.doesNotMatch(app.element("bugReportList").innerHTML, /data-report-status/);
  assert.match(app.element("bugReportList").innerHTML, /解決済み/);
  app.setAdmin(true);
  app.ui.refreshSession();
  assert.match(app.element("bugReportList").innerHTML, /data-report-status/);
});

test("status changes are rejected after ADMIN logs out", async () => {
  const app = setup("ramen");
  app.setGuest(false);
  app.setAdmin(true);
  const select = {
    value: "resolved", dataset: { reportStatus: "1" }, handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; }
  };
  app.element("bugReportList").querySelectorAll = () => [select];
  app.ui.setReports([{ id: "1", title: "Test", status: "new" }]);
  await select.handlers.change();
  assert.deepEqual(app.updates, [{ id: "1", status: "resolved" }]);
  app.setAdmin(false);
  await select.handlers.change();
  assert.equal(app.updates.length, 1);
});
