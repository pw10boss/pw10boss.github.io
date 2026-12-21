import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function loadFirebase() {
  const subscriptions = [];
  const writes = [];
  const source = (await readFile(new URL("../home/firebase.mjs", import.meta.url), "utf8"))
    .replace(/import\s+(?:\{[\s\S]*?\})\s+from\s+"https:[^"]+";\s*/g, "")
    .replace(/^export /gm, "") + "\nglobalThis.exports = { subscribeUsers, subscribeBugReports, createBugReport };";
  const context = {
    initializeApp: () => ({}), getFirestore: () => ({}),
    collection: (_db, name) => name,
    onSnapshot: (name, success, error) => subscriptions.push({ name, success, error }),
    addDoc: async (name, payload) => writes.push({ name, payload }),
    serverTimestamp: () => "server-time",
    console
  };
  vm.runInNewContext(source, context);
  return { ...context.exports, subscriptions, writes };
}

test("HOME reads and writes the shared report collection with its app identifier", async () => {
  const firebase = await loadFirebase();
  let reports;
  firebase.subscribeBugReports((next) => { reports = next; }, () => {});
  assert.equal(firebase.subscriptions[0].name, "ramen_bug_reports");
  firebase.subscriptions[0].success({
    docs: [{ id: "1", data: () => ({ appId: "ramen", reportedAt: { toMillis: () => 123 } }) }]
  });
  assert.equal(reports[0].appId, "ramen");
  assert.equal(reports[0].reportedAt, 123);
  await firebase.createBugReport({ appId: "home", reporter: "Alice", title: "Test" });
  assert.equal(firebase.writes[0].name, "ramen_bug_reports");
  assert.equal(firebase.writes[0].payload.appId, "home");
  assert.equal(firebase.writes[0].payload.status, "new");
  assert.equal(firebase.writes[0].payload.reportedAt, "server-time");
});
