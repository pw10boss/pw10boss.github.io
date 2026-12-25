import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { displayLocationPairs, eventDatePassed, firstParticipationDay, getLocationPairs, locationPairsFromLocations, parsePriority } from "../comike-log/model.mjs";
import { encodeData, planRevision } from "../comike-log/offline.mjs";

async function setup({ beforeTransaction, pendingCollections = [], failServerRead } = {}) {
  const docs = new Map();
  const subscriptions = [];
  let sequence = 0;
  const source = (await readFile(new URL("../comike-log/store.mjs", import.meta.url), "utf8"))
    .replace(/import\s+\{[\s\S]*?\}\s+from\s+"https:[^"]+";\s*/g, "")
    .replace('import { db } from "/home/firebase.mjs?v=0.3.2";', "")
    .replace(/import \{ displayLocationPairs, eventDatePassed, firstParticipationDay, getLocationPairs, locationPairsFromLocations, parsePriority \} from "\.\/model\.mjs\?v=[^"]+";\s*/, "")
    .replace(/import \{ encodeData, planRevision \} from "\.\/offline\.mjs\?v=[^"]+";\s*/, "")
    .replace(/^export /gm, "") + "\nglobalThis.exports = { create, update, remove, createPlan, migratePlanDays, createEventCircle, setEventCircleLocations, removeEventCircle, removePlan, subscribe, subscribePlans, setPlanStatus, finishEvent, reopenEvent, downloadOfflineData, syncOfflinePlan, readOfflinePlan };";
  const context = {
    displayLocationPairs, eventDatePassed, firstParticipationDay, getLocationPairs, locationPairsFromLocations, parsePriority, encodeData, planRevision,
    db: {},
    collection: (_db, name) => ({ name }),
    doc: (collectionRef, id) => ({ key: `${collectionRef.name}/${id || `new${++sequence}`}`, id: id || `new${sequence}` }),
    where: (...args) => args,
    query: (collectionRef, condition) => ({ collectionRef, condition }),
    getDocFromServer: async (ref) => {
      if (failServerRead?.(ref)) throw new Error("server unavailable");
      const value = structuredClone(docs.get(ref.key));
      return { id: ref.id || ref.key.split("/").at(-1), exists: () => value !== undefined, data: () => value };
    },
    onSnapshot: (ref, success, failure) => { subscriptions.push({ ref, success, failure }); return () => {}; },
    getDocsFromServer: async (source) => ({
      metadata: { hasPendingWrites: pendingCollections.includes((source.collectionRef || source).name) },
      docs: [...docs.entries()].filter(([key, value]) =>
        key.startsWith(`${(source.collectionRef || source).name}/`) &&
        (!source.condition || value[source.condition[0]] === source.condition[2]))
        .map(([key, value]) => ({ id: key.slice((source.collectionRef || source).name.length + 1), ref: { key }, data: () => value }))
    }),
    serverTimestamp: () => "time",
    addDoc: async (collectionRef, values) => {
      const id = `new${++sequence}`;
      docs.set(`${collectionRef.name}/${id}`, values);
      return { id };
    },
    updateDoc: async (ref, values) => docs.set(ref.key, { ...docs.get(ref.key), ...values }),
    runTransaction: async (_db, callback) => {
      const operations = [];
      beforeTransaction?.(docs);
      const result = await callback({
        get: async (ref) => ({ exists: () => docs.has(ref.key), data: () => docs.get(ref.key) }),
        set: (ref, value, options) => operations.push(() => {
          if (options?.merge && value.completedBy) {
            const existing = docs.get(ref.key);
            docs.set(ref.key, { ...existing, ...value, completedBy: { ...existing?.completedBy, ...value.completedBy } });
          } else docs.set(ref.key, value);
        }),
        update: (ref, value) => operations.push(() => docs.set(ref.key, { ...docs.get(ref.key), ...value })),
        delete: (ref) => operations.push(() => docs.delete(ref.key))
      });
      operations.forEach((op) => op());
      return result;
    }
  };
  vm.runInNewContext(source, context);
  return { ...context.exports, docs, subscriptions };
}

test("offline downloads include shared events and only the selected user's records", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { name: "Event" });
  store.docs.set("comike_circles/a", { createdBy: "Alice", name: "A" });
  store.docs.set("comike_circles/b", { createdBy: "Bob", name: "B" });
  store.docs.set("comike_purchase_plans/p", { userName: "Alice", status: "planned" });
  store.docs.set("comike_purchase_plans/q", { userName: "Bob", status: "planned" });
  const result = await store.downloadOfflineData("Alice");
  assert.deepEqual(Array.from(result.events, (item) => item.id), ["e"]);
  assert.deepEqual(Array.from(result.circles, (item) => item.id), ["a"]);
  assert.deepEqual(Array.from(result.plans, (item) => item.id), ["p"]);
  const pending = await setup({ pendingCollections: ["comike_purchase_plans"] });
  await assert.rejects(pending.downloadOfflineData("Alice"), /未完了/);
});

test("offline sync detects conflicts, respects the owner's choice, and retries idempotently", async () => {
  const store = await setup();
  const key = "comike_purchase_plans/p";
  store.docs.set(key, { userName: "Alice", status: "planned", updatedAt: null });
  const change = { id: "p", baseline: planRevision(store.docs.get(key)), status: "bought", operationId: "op1" };
  store.docs.get(key).price = 900;
  assert.equal((await store.syncOfflinePlan("Alice", change)).conflict, true);
  delete store.docs.get(key).price;
  store.docs.get(key).status = "soldout";
  const conflict = await store.syncOfflinePlan("Alice", change);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.revision.status, "soldout");
  assert.equal(store.docs.get(key).status, "soldout");
  store.docs.get(key).status = "planned";
  assert.equal((await store.syncOfflinePlan("Alice", change, conflict.revision)).conflict, true);
  assert.equal(store.docs.get(key).status, "planned");
  store.docs.get(key).status = "soldout";
  const success = await store.syncOfflinePlan("Alice", change, conflict.revision);
  assert.equal(success.applied, true);
  assert.equal(store.docs.get(key).status, "bought");
  assert.equal((await store.syncOfflinePlan("Alice", change)).applied, true);
  await store.setPlanStatus("p", "planned");
  assert.equal((await store.syncOfflinePlan("Alice", change)).conflict, true);
  assert.equal((await store.syncOfflinePlan("Bob", change)).missing, true);
  assert.equal((await store.syncOfflinePlan("Alice", { ...change, id: "missing" })).missing, true);
});

test("offline sync retries a committed change after losing the server response", async () => {
  let fail = true;
  const store = await setup({ failServerRead: () => { if (!fail) return false; fail = false; return true; } });
  const key = "comike_purchase_plans/p";
  store.docs.set(key, { userName: "Alice", status: "planned", updatedAt: null });
  const change = { id: "p", baseline: planRevision(store.docs.get(key)), status: "bought", operationId: "op2" };
  await assert.rejects(store.syncOfflinePlan("Alice", change), /server unavailable/);
  assert.equal(store.docs.get(key).status, "bought");
  assert.equal((await store.syncOfflinePlan("Alice", change)).applied, true);
});

test("automatic completion preserves purchase status and only reverses its own changes after date edits", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { endDate: "2000-01-01", createdBy: "Alice", eventType: "single", dayCount: 1 });
  store.docs.set("comike_event_circles/ec", { eventId: "e", circleId: "c", createdBy: "Alice" });
  store.docs.set("comike_products/p", { circleId: "c", createdBy: "Alice", edition: "new" });
  store.docs.set("comike_products/manual", { circleId: "c", createdBy: "Alice", edition: "existing", editionCompletionEvent: "e" });
  store.docs.set("comike_purchase_plans/p", { eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", status: "soldout" });
  assert.equal(await store.finishEvent("e", "Alice", true), 1);
  assert.equal(store.docs.get("comike_events/e").completedBy.Alice.automatic, true);
  assert.equal(store.docs.get("comike_purchase_plans/p").status, "soldout");
  await assert.rejects(store.reopenEvent("e", "Alice", true), /日付が変更/);
  await store.update("events", "e", { eventType: "single", dayCount: 1, startDate: "2999-01-01", endDate: "2999-01-01" }, "Alice");
  await assert.rejects(store.finishEvent("e", "Alice", true), /日付が変更/);
  assert.equal((await store.reopenEvent("e", "Alice", true)).count, 1);
  assert.equal(store.docs.get("comike_products/p").edition, "new");
  assert.equal(store.docs.get("comike_products/manual").edition, "existing");
  assert.equal(store.docs.get("comike_purchase_plans/p").status, "soldout");
});

test("automatic cancellation recovers a partial completion and preserves other users", async () => {
  let calls = 0;
  const store = await setup({ beforeTransaction: () => { if (++calls === 2) throw new Error("offline"); } });
  store.docs.set("comike_events/e", { endDate: "2000-01-01", completedBy: { Bob: { version: 2, automatic: true } } });
  store.docs.set("comike_event_circles/ec", { eventId: "e", circleId: "c", createdBy: "Alice" });
  addPlans(store, 101);
  await assert.rejects(store.finishEvent("e", "Alice", true), /100件/);
  store.docs.get("comike_events/e").endDate = "2999-01-01";
  assert.equal((await store.reopenEvent("e", "Alice", true)).count, 100);
  assert.equal(store.docs.get("comike_products/p0").edition, "new");
  assert.equal(store.docs.get("comike_events/e").completedBy.Bob.automatic, true);
});

test("a book restored after a date correction can be completed by another ended event", async () => {
  const store = await setup();
  store.docs.set("comike_events/first", { endDate: "2000-01-01" });
  store.docs.set("comike_events/second", { endDate: "2000-01-02" });
  for (const id of ["first", "second"]) {
    store.docs.set(`comike_event_circles/${id}`, { eventId: id, circleId: "c", createdBy: "Alice" });
    store.docs.set(`comike_purchase_plans/${id}`, { eventId: id, eventCircleId: id, circleId: "c", productId: "p", userName: "Alice", status: "planned" });
  }
  store.docs.set("comike_products/p", { circleId: "c", createdBy: "Alice", edition: "new" });
  await store.finishEvent("first", "Alice", true);
  await store.finishEvent("second", "Alice", true);
  store.docs.get("comike_events/first").endDate = "2999-01-01";
  await store.reopenEvent("first", "Alice", true);
  assert.equal(store.docs.get("comike_products/p").edition, "new");
  await store.finishEvent("second", "Alice", true);
  assert.equal(store.docs.get("comike_products/p").edition, "existing");
  assert.equal(store.docs.get("comike_products/p").editionCompletionEvent, "second");
});

test("editing event dates cannot hide existing participation days", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { eventType: "multi", dayCount: 3, createdBy: "Alice" });
  await assert.rejects(store.update("events", "e", { eventType: "multi", dayCount: 2 }, "Alice"), /短縮/);
  await assert.rejects(store.update("events", "e", { eventType: "multi", dayCount: 4 }, "Bob"), /自分/);
  await store.update("events", "e", { eventType: "multi", dayCount: 4 }, "Alice");
  assert.equal(store.docs.get("comike_events/e").dayCount, 4);
});

test("event completion and undo only affect new products planned for that event, not purchase statuses", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { name: "C109", completedBy: { Bob: "earlier" } });
  store.docs.set("comike_event_circles/a", { eventId: "e", circleId: "c", createdBy: "Alice" });
  store.docs.set("comike_event_circles/a2", { eventId: "e", circleId: "c", createdBy: "Alice" });
  store.docs.set("comike_event_circles/deleted", { eventId: "e", circleId: "d", createdBy: "Alice", deletedAt: "time" });
  store.docs.set("comike_event_circles/bob", { eventId: "e", circleId: "b", createdBy: "Bob" });
  store.docs.set("comike_event_circles/other", { eventId: "other", circleId: "o", createdBy: "Alice" });
  for (const [id, circleId, createdBy, edition, deletedAt] of [
    ["new", "c", "Alice", "new", null], ["unplanned", "c", "Alice", "new", null],
    ["existing", "c", "Alice", "existing", null], ["unspecified", "c", "Alice", "", null],
    ["deleted", "c", "Alice", "new", "time"], ["other", "o", "Alice", "new", null],
    ["deletedCircle", "d", "Alice", "new", null], ["bob", "c", "Bob", "new", null]
  ]) store.docs.set(`comike_products/${id}`, { circleId, createdBy, edition, deletedAt });
  store.docs.set("comike_products/sold", { circleId: "c", createdBy: "Alice", edition: "new" });
  store.docs.set("comike_products/bought", { circleId: "c", createdBy: "Alice", edition: "new" });
  store.docs.set("comike_purchase_plans/p", { eventId: "e", eventCircleId: "a", circleId: "c", productId: "new", status: "planned", userName: "Alice" });
  store.docs.set("comike_purchase_plans/q", { eventId: "e", eventCircleId: "a", circleId: "c", productId: "sold", status: "soldout", userName: "Alice" });
  store.docs.set("comike_purchase_plans/r", { eventId: "e", eventCircleId: "a", circleId: "c", productId: "bought", status: "bought", userName: "Alice" });
  store.docs.set("comike_purchase_plans/other", { eventId: "other", eventCircleId: "other", circleId: "o", productId: "other", status: "bought", userName: "Alice" });
  assert.equal(await store.finishEvent("e", "Alice"), 3);
  assert.equal(store.docs.get("comike_products/new").edition, "existing");
  assert.equal(store.docs.get("comike_products/sold").edition, "existing");
  assert.equal(store.docs.get("comike_products/bought").edition, "existing");
  assert.equal(store.docs.get("comike_products/unplanned").edition, "new");
  assert.equal(store.docs.get("comike_products/unspecified").edition, "");
  for (const id of ["other", "deletedCircle", "bob", "deleted"]) assert.equal(store.docs.get(`comike_products/${id}`).edition, "new");
  assert.equal(store.docs.get("comike_purchase_plans/p").status, "planned");
  assert.equal(store.docs.get("comike_purchase_plans/q").status, "soldout");
  assert.equal(store.docs.get("comike_events/e").completedBy.Alice.version, 2);
  assert.equal(store.docs.get("comike_events/e").completedBy.Bob, "earlier");
  await assert.rejects(store.finishEvent("e", "Alice"), /終了済み/);
  const result = await store.reopenEvent("e", "Alice");
  assert.equal(result.count, 3);
  assert.equal(store.docs.get("comike_products/new").edition, "new");
  assert.equal(store.docs.get("comike_products/sold").edition, "new");
  assert.equal(store.docs.get("comike_products/bought").edition, "new");
  assert.equal(store.docs.get("comike_products/existing").edition, "existing");
  assert.equal(store.docs.get("comike_purchase_plans/q").status, "soldout");
  assert.equal(store.docs.get("comike_purchase_plans/r").status, "bought");
  assert.equal(store.docs.get("comike_events/e").completedBy.Alice, null);
  assert.equal(store.docs.get("comike_events/e").completedBy.Bob, "earlier");
});

function addPlans(store, count) {
  for (let i = 0; i < count; i++) {
    store.docs.set(`comike_products/p${i}`, { circleId: "c", createdBy: "Alice", edition: "new" });
    store.docs.set(`comike_purchase_plans/p${i}`, { eventId: "e", eventCircleId: "ec", circleId: "c", productId: `p${i}`, userName: "Alice", status: "planned" });
  }
}

test("event completion rejects missing events and handles more than one batch", async () => {
  const store = await setup();
  await assert.rejects(store.finishEvent("missing", "Alice"), /イベントが見つかりません/);
  await assert.rejects(store.finishEvent("e", ""), /ユーザー/);
  store.docs.set("comike_events/e", { name: "C109" });
  store.docs.set("comike_event_circles/ec", { eventId: "e", circleId: "c", createdBy: "Alice" });
  addPlans(store, 101);
  assert.equal(await store.finishEvent("e", "Alice"), 101);
  assert.equal(store.docs.get("comike_products/p0").edition, "existing");
  assert.equal(store.docs.get("comike_products/p100").edition, "existing");
  assert.equal(store.docs.get("comike_events/e").completedBy.Alice.version, 2);
  assert.equal((await store.reopenEvent("e", "Alice")).count, 101);
});

test("event completion reports partial failure and can retry the remaining products", async () => {
  let calls = 0;
  const store = await setup({ beforeTransaction: () => {
    if (++calls === 2) throw new Error("offline");
  } });
  store.docs.set("comike_events/e", { name: "C109" });
  store.docs.set("comike_event_circles/ec", { eventId: "e", circleId: "c", createdBy: "Alice" });
  addPlans(store, 101);
  await assert.rejects(store.finishEvent("e", "Alice"), /100件は既刊に変更済み/);
  assert.equal(store.docs.get("comike_events/e").completedBy, undefined);
  assert.equal(store.docs.get("comike_products/p100").edition, "new");
  assert.equal(await store.finishEvent("e", "Alice"), 1);
  assert.equal(store.docs.get("comike_products/p100").edition, "existing");
  assert.equal(store.docs.get("comike_events/e").completedBy.Alice.version, 2);
  assert.equal((await store.reopenEvent("e", "Alice")).count, 101);
});

test("event completion rechecks products and membership before writing", async () => {
  const store = await setup({ beforeTransaction: (docs) => {
    docs.get("comike_event_circles/removed").deletedAt = "time";
    docs.get("comike_products/edited").edition = "";
  } });
  store.docs.set("comike_events/e", { name: "C109" });
  store.docs.set("comike_event_circles/kept", { eventId: "e", circleId: "c", createdBy: "Alice" });
  store.docs.set("comike_event_circles/removed", { eventId: "e", circleId: "d", createdBy: "Alice" });
  store.docs.set("comike_products/edited", { circleId: "c", edition: "new", createdBy: "Alice" });
  store.docs.set("comike_products/removed", { circleId: "d", edition: "new", createdBy: "Alice" });
  store.docs.set("comike_purchase_plans/p", { eventId: "e", eventCircleId: "kept", circleId: "c", productId: "edited", userName: "Alice" });
  store.docs.set("comike_purchase_plans/q", { eventId: "e", eventCircleId: "removed", circleId: "d", productId: "removed", userName: "Alice" });
  assert.equal(await store.finishEvent("e", "Alice"), 0);
  assert.equal(store.docs.get("comike_products/edited").edition, "");
  assert.equal(store.docs.get("comike_products/removed").edition, "new");
});

test("undo preserves later manual edition edits and does not guess legacy history", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { completedBy: { Alice: { version: 2 } } });
  store.docs.set("comike_products/p", { circleId: "c", edition: "existing", editionCompletionEvent: "e", createdBy: "Alice" });
  await store.update("products", "p", { edition: "new" }, "Alice");
  await store.update("products", "p", { edition: "existing" }, "Alice");
  assert.equal((await store.reopenEvent("e", "Alice")).count, 0);
  assert.equal(store.docs.get("comike_products/p").edition, "existing");
  store.docs.set("comike_events/legacy", { completedBy: { Alice: "time" } });
  store.docs.set("comike_products/legacy", { circleId: "c", edition: "existing", createdBy: "Alice" });
  assert.equal((await store.reopenEvent("legacy", "Alice")).legacy, true);
  assert.equal(store.docs.get("comike_products/legacy").edition, "existing");
});

test("events are shared while personal collections subscribe only to their creator", async () => {
  const store = await setup();
  store.subscribe("events", "", () => {}, () => {});
  assert.equal(store.subscriptions[0].ref.name, "comike_events");
  for (const [index, type] of ["circles", "products", "eventCircles", "memos"].entries()) {
    store.subscribe(type, "Alice", () => {}, () => {});
    assert.equal(store.subscriptions[index + 1].ref.condition[0], "createdBy");
    assert.equal(store.subscriptions[index + 1].ref.condition[2], "Alice");
    assert.throws(() => store.subscribe(type, "", () => {}, () => {}), /登録者/);
  }
});

test("memos are created and managed only by their creator", async () => {
  const store = await setup();
  await assert.rejects(store.create("memos", { text: "メモ" }, ""), /登録者/);
  await store.create("memos", { text: "頼まれたもの", image: "photo" }, "Alice");
  assert.equal(store.docs.get("comike_memos/new1").createdBy, "Alice");
  await assert.rejects(store.update("memos", "new1", { text: "変更" }, "Bob"), /自分のメモ/);
  await assert.rejects(store.remove("memos", "new1", "ADMIN"), /自分のメモ/);
  await store.update("memos", "new1", { text: "変更", image: "" }, "Alice");
  assert.equal(store.docs.get("comike_memos/new1").text, "変更");
  await store.remove("memos", "new1", "Alice");
  assert.equal(store.docs.has("comike_memos/new1"), false);
});

test("purchase plans subscribe to the selected user, not other users", async () => {
  const store = await setup();
  store.subscribePlans("Alice", () => {}, () => {});
  assert.equal(store.subscriptions[0].ref.collectionRef.name, "comike_purchase_plans");
  assert.equal(store.subscriptions[0].ref.condition[0], "userName");
  assert.equal(store.subscriptions[0].ref.condition[2], "Alice");
});

test("duplicate plans do not overwrite purchase history and another user has a separate plan", async () => {
  const store = await setup();
  const plan = { userName: "Alice", eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", price: 600 };
  await store.createPlan(plan);
  const id = "Alice__e__ec__p";
  await store.setPlanStatus(id, "bought");
  await assert.rejects(store.createPlan(plan), /登録済み/);
  assert.equal(store.docs.get(`comike_purchase_plans/${id}`).status, "bought");
  await store.createPlan({ ...plan, userName: "Bob" });
  assert.equal(store.docs.get("comike_purchase_plans/Bob__e__ec__p").status, "planned");
  await assert.rejects(store.removePlan(id, "Alice"), /削除できません/);
  await assert.rejects(store.removePlan("Bob__e__ec__p", "Alice"), /削除できません/);
  await store.removePlan("Bob__e__ec__p", "Bob");
  assert.equal(store.docs.has("comike_purchase_plans/Bob__e__ec__p"), false);
});

test("legacy multi-day plans are assigned once to the first participation day", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { eventType: "multi", dayCount: 3 });
  store.docs.set("comike_event_circles/ec", {
    eventId: "e", circleId: "c", createdBy: "Alice", locations: ["3日目 西", "2日目 東"]
  });
  store.docs.set("comike_purchase_plans/Alice__e__ec__p", {
    eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", status: "bought"
  });
  await assert.rejects(store.createPlan({ eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", price: 600, day: 2 }), /再読み込み/);
  await store.migratePlanDays("Alice");
  assert.equal(store.docs.get("comike_purchase_plans/Alice__e__ec__p").day, 2);
  store.docs.get("comike_event_circles/ec").locations.push("1日目 南");
  await store.migratePlanDays("Alice");
  assert.equal(store.docs.get("comike_purchase_plans/Alice__e__ec__p").day, 2);
  await assert.rejects(store.createPlan({ eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", price: 600, day: 2 }), /登録済み/);
  await store.createPlan({ eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", price: 600, day: 3 });
  assert.equal(store.docs.get("comike_purchase_plans/Alice__e__ec__p__day__3").day, 3);
  await store.setPlanStatus("Alice__e__ec__p__day__3", "soldout");
  assert.equal(store.docs.get("comike_purchase_plans/Alice__e__ec__p").status, "bought");
  await store.setPlanStatus("Alice__e__ec__p__day__3", "planned");
  await assert.rejects(store.createPlan({ eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice", price: 600, day: 3 }), /登録済み/);
  await assert.rejects(store.setEventCircleLocations("ec", ["3日目 西"], null, "Alice"), /購入予定がある参加日/);
  await assert.rejects(store.createPlan({ eventId: "e", eventCircleId: "ec", circleId: "c", productId: "other", userName: "Alice", price: 600, day: 4 }), /参加日/);
  await store.removePlan("Alice__e__ec__p__day__3", "Alice");
  await store.setEventCircleLocations("ec", ["2日目 東"], null, "Alice");
  assert.deepEqual(Array.from(store.docs.get("comike_event_circles/ec").locations), ["2日目 東"]);
});

test("participation changes reject concurrent new purchases", async () => {
  const store = await setup({ beforeTransaction: (docs) => { docs.get("comike_event_circles/ec").planRevision = 1; } });
  store.docs.set("comike_event_circles/ec", {
    createdBy: "Alice", locations: ["1日目 東", "2日目 西"], planRevision: 0
  });
  await assert.rejects(store.setEventCircleLocations("ec", ["1日目 東"], null, "Alice"), /購入予定が変更/);
  assert.equal(store.docs.get("comike_event_circles/ec").locations.length, 2);
});

test("legacy plans with missing participation days report an error without being modified", async () => {
  const store = await setup();
  store.docs.set("comike_events/e", { eventType: "multi", dayCount: 3 });
  store.docs.set("comike_event_circles/ec", { eventId: "e", circleId: "c", createdBy: "Alice", locations: [] });
  const plan = { eventId: "e", eventCircleId: "ec", circleId: "c", productId: "p", userName: "Alice" };
  store.docs.set("comike_purchase_plans/p", plan);
  await assert.rejects(store.migratePlanDays("Alice"), /参加日/);
  assert.equal(store.docs.get("comike_purchase_plans/p").day, undefined);
});

test("new circles and event participation are saved together without duplicates", async () => {
  const store = await setup();
  await store.createEventCircle("e", "", ["1日目 東A-10b", "2日目 西1"], { name: "サークル" }, "Alice");
  assert.equal(store.docs.get("comike_circles/new1").name, "サークル");
  assert.equal(store.docs.get("comike_circles/new1").createdBy, "Alice");
  assert.equal(store.docs.get("comike_event_circles/user__Alice__e__new1").locations.length, 2);
  assert.equal(store.docs.get("comike_event_circles/user__Alice__e__new1").createdBy, "Alice");
  await assert.rejects(store.createEventCircle("e", "new1", [], null, "Alice"), /登録済み/);
  assert.equal(store.docs.get("comike_event_circles/user__Alice__e__new1").locations.length, 2);
});

test("only the event-circle creator or ADMIN can remove it, and removed entries can be re-added", async () => {
  const store = await setup();
  await store.createEventCircle("e", "c1", ["1日目"], null, "Alice");
  const eventCircle = store.docs.get("comike_event_circles/user__Alice__e__c1");
  assert.equal(eventCircle.createdBy, "Alice");
  await assert.rejects(store.removeEventCircle("user__Alice__e__c1", "Bob"), /追加したユーザーまたはADMIN/);
  await store.removeEventCircle("user__Alice__e__c1", "Alice");
  assert.ok(store.docs.get("comike_event_circles/user__Alice__e__c1").deletedAt);
  await store.createEventCircle("e", "c1", ["2日目"], null, "Bob");
  assert.equal(store.docs.get("comike_event_circles/user__Bob__e__c1").createdBy, "Bob");
  assert.ok(store.docs.get("comike_event_circles/user__Alice__e__c1").deletedAt);
  assert.deepEqual(store.docs.get("comike_event_circles/user__Bob__e__c1").locations, ["2日目"]);
  await store.createEventCircle("e", "c1", ["3日目"], null, "Alice");
  assert.equal(store.docs.get("comike_event_circles/user__Alice__e__c1").deletedAt, null);
  assert.deepEqual(store.docs.get("comike_event_circles/user__Alice__e__c1").locations, ["3日目"]);
  assert.deepEqual(store.docs.get("comike_event_circles/user__Bob__e__c1").locations, ["2日目"]);
  store.docs.set("comike_event_circles/legacy", { eventId: "e", circleId: "old" });
  await assert.rejects(store.removeEventCircle("legacy", "Alice"), /追加したユーザーまたはADMIN/);
  await store.removeEventCircle("legacy", "ADMIN");
  assert.ok(store.docs.get("comike_event_circles/legacy").deletedAt);
});

test("event priorities are saved per user and can be edited or cleared", async () => {
  const store = await setup();
  await store.createEventCircle("e", "c", ["東A-1"], null, "Alice", false, 2);
  await store.createEventCircle("e", "c", ["東A-2"], null, "Bob", false, 1);
  const alice = "comike_event_circles/user__Alice__e__c";
  const bob = "comike_event_circles/user__Bob__e__c";
  assert.equal(store.docs.get(alice).priority, 2);
  assert.equal(store.docs.get(bob).priority, 1);
  await assert.rejects(store.setEventCircleLocations("user__Alice__e__c", [], 4, "Bob"), /追加したユーザー/);
  await assert.rejects(store.setEventCircleLocations("user__Alice__e__c", [], -1, "Alice"), /優先度/);
  await store.setEventCircleLocations("user__Alice__e__c", ["東A-3"], 3, "Alice");
  assert.equal(store.docs.get(alice).priority, 3);
  assert.deepEqual(store.docs.get(alice).locations, ["東A-3"]);
  await store.setEventCircleLocations("user__Alice__e__c", ["東A-3"], null, "Alice");
  assert.equal(store.docs.get(alice).priority, null);
  assert.equal(store.docs.get(bob).priority, 1);
  await assert.rejects(store.createEventCircle("e", "x", [], null, "Alice", false, 0), /優先度/);
});

test("placement pairs are saved, edited, and merged without losing the legacy display values", async () => {
  const store = await setup();
  const firstDay = [{ day: 1, location1: "東A", location2: "10b" }];
  const secondDay = [{ day: 2, location1: "西1", location2: "" }];
  await store.createEventCircle("e", "c", [], null, "Alice", true, null, firstDay);
  const id = "comike_event_circles/user__Alice__e__c";
  assert.deepEqual(Array.from(store.docs.get(id).locationPairs, (pair) => ({ ...pair })), firstDay);
  assert.deepEqual(Array.from(store.docs.get(id).locations), ["1日目 東A 10b"]);
  await store.createEventCircle("e", "c", [], null, "Alice", true, null, secondDay);
  assert.deepEqual(Array.from(store.docs.get(id).locationPairs, (pair) => ({ ...pair })), [...firstDay, ...secondDay]);
  assert.deepEqual(Array.from(store.docs.get(id).locations), ["1日目 東A 10b", "2日目 西1"]);
  const edited = [{ day: 1, location1: "東B", location2: "20a" }];
  await store.setEventCircleLocations("user__Alice__e__c", [], 1, "Alice", edited);
  assert.deepEqual(Array.from(store.docs.get(id).locationPairs, (pair) => ({ ...pair })), edited);
  assert.deepEqual(Array.from(store.docs.get(id).locations), ["1日目 東B 20a"]);
});

test("event-circle menu images are saved per event, preserved on day merges, and can be cleared", async () => {
  const store = await setup();
  const firstDay = [{ day: 1, location1: "A", location2: "1" }];
  const secondDay = [{ day: 2, location1: "B", location2: "2" }];
  const id = "comike_event_circles/user__Alice__e__c";
  await store.createEventCircle("e", "c", [], null, "Alice", true, null, firstDay, "image-one");
  assert.equal(store.docs.get(id).menuImage, "image-one");
  await store.createEventCircle("e", "c", [], null, "Alice", true, null, secondDay);
  assert.equal(store.docs.get(id).menuImage, "image-one");
  await assert.rejects(store.setEventCircleLocations("user__Alice__e__c", [], null, "Bob", firstDay, ""), /追加したユーザー/);
  assert.equal(store.docs.get(id).menuImage, "image-one");
  await store.setEventCircleLocations("user__Alice__e__c", [], null, "Alice", firstDay, "image-two");
  assert.equal(store.docs.get(id).menuImage, "image-two");
  await store.setEventCircleLocations("user__Alice__e__c", [], null, "Alice", firstDay, "");
  assert.equal(store.docs.get(id).menuImage, "");
  await store.createEventCircle("another", "c", [], null, "Alice", true, null, firstDay, "other-event");
  assert.equal(store.docs.get(id).menuImage, "");
  assert.equal(store.docs.get("comike_event_circles/user__Alice__another__c").menuImage, "other-event");
});

test("merging a previously saved hyphenated placement does not duplicate it", async () => {
  const store = await setup();
  const id = "comike_event_circles/user__Alice__e__c";
  store.docs.set(id, {
    createdBy: "Alice", locations: ["1日目 東A-10b"],
    locationPairs: [{ day: 1, location1: "東A", location2: "10b" }]
  });
  await store.createEventCircle("e", "c", [], null, "Alice", true, null,
    [{ day: 2, location1: "西B", location2: "20a" }]);
  const entry = store.docs.get(id);
  assert.deepEqual(Array.from(entry.locations), ["1日目 東A 10b", "2日目 西B 20a"]);
  assert.equal(entry.locationPairs.length, 2);
});

test("multi-day additions preserve the existing circle and its ownership", async () => {
  const store = await setup();
  await store.createEventCircle("e", "c", ["1日目 東A-10b"], null, "Alice", true, 2);
  await store.createPlan({ eventId: "e", eventCircleId: "user__Alice__e__c", circleId: "c", productId: "p", userName: "Alice", price: 600 });
  const planId = ["Alice", "e", "user__Alice__e__c", "p"].map(encodeURIComponent).join("__");
  await store.setPlanStatus(planId, "bought");
  await store.createEventCircle("e", "c", ["2日目 西B-20a"], null, "Alice", true);
  const entry = store.docs.get("comike_event_circles/user__Alice__e__c");
  assert.deepEqual(Array.from(entry.locations), ["1日目 東A-10b", "2日目 西B-20a"]);
  assert.equal(entry.createdBy, "Alice");
  assert.equal(entry.priority, 2);
  assert.equal(store.docs.get(`comike_purchase_plans/${planId}`).status, "bought");
  await assert.rejects(store.createEventCircle("e", "c", ["2日目 西B-20a"], null, "Alice", true), /登録済み/);
  await store.createEventCircle("e", "c", ["3日目"], null, "Alice", true, 1);
  assert.equal(store.docs.get("comike_event_circles/user__Alice__e__c").priority, 1);
  await store.createEventCircle("e", "c", ["3日目"], null, "Bob", true);
  assert.deepEqual(Array.from(entry.locations), ["1日目 東A-10b", "2日目 西B-20a"]);
  assert.equal(store.docs.get("comike_event_circles/user__Bob__e__c").createdBy, "Bob");
});

test("legacy event entries are reused only by their creator", async () => {
  const store = await setup();
  store.docs.set("comike_event_circles/e__c", { createdBy: "Alice", locations: ["1日目"] });
  await store.createEventCircle("e", "c", ["2日目"], null, "Bob", true);
  assert.deepEqual(store.docs.get("comike_event_circles/e__c").locations, ["1日目"]);
  await store.createEventCircle("e", "c", ["2日目"], null, "Alice", true);
  assert.deepEqual(Array.from(store.docs.get("comike_event_circles/e__c").locations), ["1日目", "2日目"]);
  assert.equal(store.docs.get("comike_event_circles/user__Bob__e__c").createdBy, "Bob");
});

test("event removal is limited to the creator or ADMIN and keeps related records", async () => {
  const store = await setup();
  await assert.rejects(store.create("events", { name: "登録者なし" }), /登録者/);
  await store.create("events", { name: "イベント" }, "Alice");
  assert.equal(store.docs.get("comike_events/new1").createdBy, "Alice");
  await store.createEventCircle("new1", "c", ["1日目"], null, "Alice");
  await store.createPlan({ eventId: "new1", eventCircleId: "new1__c", circleId: "c", productId: "p", userName: "Alice", price: 600 });
  await assert.rejects(store.remove("events", "new1", "Bob"), /自分が登録した/);
  await store.remove("events", "new1", "Alice");
  assert.ok(store.docs.get("comike_events/new1").deletedAt);
  assert.ok(store.docs.has("comike_event_circles/user__Alice__new1__c"));
  assert.ok(store.docs.has("comike_purchase_plans/Alice__new1__new1__c__p"));
  await assert.rejects(store.remove("events", "new1", "Alice"), /削除できます/);
  store.docs.set("comike_events/legacy", { name: "登録者不明" });
  await assert.rejects(store.remove("events", "legacy", "Alice"), /自分が登録した/);
  await store.remove("events", "legacy", "ADMIN");
  assert.ok(store.docs.get("comike_events/legacy").deletedAt);
});

test("creator and ADMIN can hide circles and products, but other users cannot", async () => {
  const store = await setup();
  await store.create("circles", { name: "サークル" }, "Alice");
  await store.create("products", { name: "本" }, "Alice");
  await assert.rejects(store.create("circles", { name: "登録者なし" }), /登録者/);
  const circle = store.docs.get("comike_circles/new1");
  const product = store.docs.get("comike_products/new2");
  assert.equal(circle.createdBy, "Alice");
  assert.equal(product.createdBy, "Alice");
  await assert.rejects(store.remove("circles", "new1", "Bob"), /自分が登録した/);
  await assert.rejects(store.remove("products", "new2", "Bob"), /自分が登録した/);
  store.docs.set("comike_circles/legacy", { name: "登録者不明" });
  await assert.rejects(store.remove("circles", "legacy", "Alice"), /自分が登録した/);
  await store.remove("circles", "legacy", "ADMIN");
  assert.ok(store.docs.get("comike_circles/legacy").deletedAt);
  await store.remove("circles", "new1", "Alice");
  await store.remove("products", "new2", "Alice");
  assert.ok(store.docs.get("comike_circles/new1").deletedAt);
  assert.ok(store.docs.get("comike_products/new2").deletedAt);
  await assert.rejects(store.remove("circles", "new1", "Alice"), /自分が登録した/);
});

test("only the creator or ADMIN can update circle and product fields", async () => {
  const store = await setup();
  store.docs.set("comike_circles/c1", { name: "旧名", createdBy: "Alice" });
  store.docs.set("comike_products/p1", { name: "旧刊", createdBy: "Alice" });
  await assert.rejects(store.update("circles", "c1", { name: "無断変更" }, "Bob"), /ADMINのみ編集できます/);
  await assert.rejects(store.update("products", "p1", { name: "無断変更" }, "Bob"), /ADMINのみ編集できます/);
  await store.update("circles", "c1", { name: "新名" }, "Alice");
  await store.update("products", "p1", { name: "新刊" }, "ADMIN");
  assert.equal(store.docs.get("comike_circles/c1").name, "新名");
  assert.equal(store.docs.get("comike_products/p1").name, "新刊");
  await assert.rejects(store.update("plans", "e1", { name: "更新不可" }, "ADMIN"), /編集できません/);
});

test("new products created from purchase plans retain their creator", async () => {
  const store = await setup();
  await store.createPlan({
    eventId: "e", eventCircleId: "ec", circleId: "c", productId: "",
    userName: "Alice", price: 600, newProduct: { name: "本", type: "漫画", edition: "new", price: 600 }
  });
  assert.equal(store.docs.get("comike_products/new1").createdBy, "Alice");
  assert.equal(store.docs.get("comike_products/new1").edition, "new");
  await store.update("products", "new1", { edition: "existing" }, "Alice");
  assert.equal(store.docs.get("comike_products/new1").edition, "existing");
  assert.equal(store.docs.get("comike_purchase_plans/Alice__e__ec__new1").price, 600);
});
