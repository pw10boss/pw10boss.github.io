import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import * as model from "../comike-log/model.mjs";

async function setup(userName, compress = async () => "data:image/jpeg;base64,new", now = new Date(), offlineOptions = {}) {
  const elements = new Map();
  const handlers = {};
  const storage = new Map([["ramen_log_active_user_v2", userName], ["comike_offline_user_v1", userName]]);
  let reloads = 0;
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
    .replaceAll('import("./store.mjs?v=0.1.19")', "loadMockStore()")
    .replace("await prepareOfflineShell();", "await prepareShellMock();")
    .replace(/\nrender\(\);\ninitialize\(\);\nsetInterval\(.*\);\s*$/, "");
  const context = {
    ...model, defaultEventDay: (event) => model.defaultEventDay(event, now), esc: model.escapeHtml, compressAvatarImage() {}, compressMemoImage: compress,
    offline: offlineOptions.offline || {}, loadMockStore: async () => offlineOptions.remoteStore,
    prepareShellMock: async () => {},
    prompt: () => offlineOptions.answer, localStorage: {
      getItem: (key) => storage.get(key) || null, setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
    },
    location: { reload() { reloads++; } },
    document: {
      getElementById: element, querySelectorAll: (selector) => selector === ".sync-pill"
        ? Array.from({ length: 5 }, (_, i) => element(`sync-pill-${i}`)) : [],
      querySelector: (selector) => selector === "[data-offline-toggle]" ? element("offlineToggle") : null,
      addEventListener(type, handler) { handlers[type] = handler; },
      body: { classList: { toggle() {} } }
    },
    window: { addEventListener() {} }, navigator: offlineOptions.navigator || {}, console, setTimeout, clearTimeout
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
      plansReady = true;
      types.forEach((type) => loaded.add(type));
      activeEvent = "event1";
      editingCircle = "entry1";
      resetMenuImage(data.eventCircles[0].menuImage);
      render();
    };
    globalThis.setScenario = (events, circles, entries, plans, products = []) => {
      data.events = events;
      data.circles = circles;
      data.eventCircles = entries;
      data.plans = plans;
      data.products = products;
      plansReady = true;
      storeReady = true;
      types.forEach((type) => loaded.add(type));
      activeEvent = "event1";
      activeDay = 0;
      activeLocation = "";
      render();
    };
    globalThis.setPlanStatus = (id, status) => {
      data.plans.find((plan) => plan.id === id).status = status;
      render();
    };
    globalThis.setStore = (value) => { store = value; };
    globalThis.setOnlineReady = () => {
      plansReady = true;
      storeReady = true;
      types.forEach((type) => loaded.add(type));
      loaded.add("memos");
      render();
    };
    globalThis.setOfflineScenario = (snapshot) => {
      offlineMode = true;
      session = { ready: true, userName: ${JSON.stringify(userName)} };
      applyOfflineSnapshot(snapshot);
      plansReady = true;
      storeReady = true;
      types.forEach((type) => loaded.add(type));
      loaded.add("memos");
      render();
    };
    globalThis.setSyncScenario = (ready, plansLoaded, error) => {
      loaded.clear();
      if (ready) types.forEach((type) => loaded.add(type));
      plansReady = plansLoaded;
      if (error) failures.set("test", error);
      else failures.delete("test");
      render();
    };
  `, context);
  context.show();
  return { element, handlers, show: context.show, prepareCircle: context.prepareCircle, setScenario: context.setScenario, setPlanStatus: context.setPlanStatus, setStore: context.setStore, setOnlineReady: context.setOnlineReady, setSyncScenario: context.setSyncScenario, setOfflineScenario: context.setOfflineScenario, storage, reloads: () => reloads };
}

test("offline export saves only the selected event for the current account", async () => {
  for (const switchAccount of [false, true]) {
    const saved = [];
    const downloaded = {
      events: [{ id: "event1", name: "C109" }, { id: "event2", name: "別のイベント" }],
      circles: [{ id: "c1", name: "サークル1" }, { id: "c2", name: "サークル2" }],
      products: [{ id: "p1", name: "本1" }, { id: "p2", name: "本2" }],
      eventCircles: [{ id: "ec1", eventId: "event1", circleId: "c1" }, { id: "ec2", eventId: "event2", circleId: "c2" }],
      plans: [{ id: "plan1", eventId: "event1", eventCircleId: "ec1", productId: "p1", status: "planned" },
        { id: "plan2", eventId: "event2", eventCircleId: "ec2", productId: "p2", status: "planned" }],
      memos: [{ id: "memo", text: "個人メモ" }]
    };
    const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data,
      saveSnapshot: async (...args) => saved.push(args) };
    const app = await setup("Alice", undefined, new Date(), { offline });
    app.setStore({ downloadOfflineData: async () => {
      if (switchAccount) app.storage.set("ramen_log_active_user_v2", "Bob");
      return downloaded;
    } });
    app.setOnlineReady();
    await app.handlers.click({ target: { closest: () => ({ dataset: { event: "event1" } }) } });
    await app.handlers.click({ target: { closest: () => ({ dataset: { offlineSave: "" } }) } });
    assert.equal(saved.length, switchAccount ? 0 : 1);
    assert.equal(app.element("offlineNoteModal").classList.contains("open"), !switchAccount);
    if (!switchAccount) {
      assert.deepEqual(saved[0], ["Alice", {
        events: [downloaded.events[0]], circles: [downloaded.circles[0]], products: [downloaded.products[0]],
        eventCircles: [downloaded.eventCircles[0]], plans: [downloaded.plans[0]], memos: []
      }]);
      assert.equal(app.element("offlineNoteShare").hidden, true);
      assert.match(app.element("offlineNoteText").value, /サークル1/);
      assert.doesNotMatch(app.element("offlineNoteText").value, /別のイベント|サークル2|本2/);
      assert.match(app.element("offlineNoteEvent").textContent, /C109/);
    }
  }
});

test("note export opens only after saving, and shares the saved data on a separate tap", async () => {
  let finishSave, signalSave;
  const saving = new Promise((resolve) => { signalSave = resolve; });
  const waitForSave = new Promise((resolve) => { finishSave = resolve; });
  const shared = [];
  const downloaded = {
    events: [{ id: "event1", name: "保存したイベント" }],
    circles: [{ id: "c", name: "保存したサークル" }],
    eventCircles: [{ id: "ec", eventId: "event1", circleId: "c", locations: ["東A 1"] }],
    products: [{ id: "p", name: "同人誌" }],
    plans: [{ eventId: "event1", eventCircleId: "ec", productId: "p", status: "planned", price: 500 }], memos: []
  };
  const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data,
    saveSnapshot: async () => { signalSave(); await waitForSave; } };
  const app = await setup("Alice", undefined, new Date(), { offline, navigator: { share: async (value) => shared.push(value.text) } });
  app.setStore({ downloadOfflineData: async () => downloaded });
  app.setOnlineReady();
  const click = (button) => app.handlers.click({ target: { closest: () => button } });
  await click({ dataset: { event: "event1" } });
  const save = click({ dataset: { offlineSave: "" } });
  await saving;
  assert.equal(app.element("offlineNoteModal").classList.contains("open"), false);
  assert.equal(shared.length, 0);
  finishSave();
  await save;
  assert.equal(app.element("offlineNoteModal").classList.contains("open"), true);
  assert.equal(app.element("offlineNoteShare").hidden, false);
  await click({ id: "offlineNoteShare", dataset: {} });
  assert.match(shared[0], /保存したイベント/);
  assert.match(shared[0], /東A 1/);
  assert.match(shared[0], /同人誌.*500.*未購入/);
  await click({ dataset: { close: "offlineNoteModal" } });
  assert.equal(app.element("offlineNoteText").value, "");
});

test("saving uses the event selected when tapped even if navigation changes", async () => {
  let releaseDownload, signalDownload;
  const started = new Promise((resolve) => { signalDownload = resolve; });
  const wait = new Promise((resolve) => { releaseDownload = resolve; });
  const saved = [];
  const downloaded = {
    events: [{ id: "event1", name: "イベント1" }, { id: "event2", name: "イベント2" }],
    circles: [], products: [], eventCircles: [], plans: [], memos: []
  };
  const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data,
    saveSnapshot: async (...args) => saved.push(args) };
  const app = await setup("Alice", undefined, new Date(), { offline });
  app.setScenario(downloaded.events, [], [], []);
  app.setStore({ downloadOfflineData: async () => { signalDownload(); await wait; return downloaded; } });
  app.setOnlineReady();
  const click = (button) => app.handlers.click({ target: { closest: () => button } });
  const save = click({ dataset: { offlineSave: "" } });
  await started;
  await click({ dataset: { event: "event2" } });
  releaseDownload();
  await save;
  assert.deepEqual(saved[0][1].events, [downloaded.events[0]]);
  assert.match(app.element("offlineNoteEvent").textContent, /イベント1/);
  assert.match(app.element("offlineNoteText").value, /イベント1/);
  assert.doesNotMatch(app.element("offlineNoteText").value, /イベント2/);
});

test("missing or removed events never overwrite offline data", async () => {
  for (const downloadedEvents of [[], [{ id: "event1", deletedAt: true }]]) {
    let saves = 0;
    const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data,
      saveSnapshot: async () => saves++ };
    const app = await setup("Alice", undefined, new Date(), { offline });
    app.setStore({ downloadOfflineData: async () => ({
      events: downloadedEvents, circles: [], products: [], eventCircles: [], plans: [], memos: []
    }) });
    app.setOnlineReady();
    const click = (button) => app.handlers.click({ target: { closest: () => button } });
    await click({ dataset: { offlineSave: "" } });
    assert.equal(saves, 0);
    await click({ dataset: { event: "event1" } });
    await click({ dataset: { offlineSave: "" } });
    assert.equal(saves, 0);
    assert.equal(app.element("offlineNoteModal").classList.contains("open"), false);
    assert.match(app.element("toast").textContent, /イベントが見つかりません/);
  }
});

test("failed saving does not offer sharing and a changed account cannot share", async () => {
  for (const fail of [true, false]) {
    let shares = 0;
    const downloaded = { events: [{ id: "event1", name: "C109" }], circles: [], products: [], eventCircles: [], plans: [], memos: [] };
    const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data,
      saveSnapshot: async () => { if (fail) throw new Error("未同期の変更があります"); } };
    const app = await setup("Alice", undefined, new Date(), { offline, navigator: { share: async () => shares++ } });
    app.setStore({ downloadOfflineData: async () => downloaded });
    app.setOnlineReady();
    const click = (button) => app.handlers.click({ target: { closest: () => button } });
    await click({ dataset: { event: "event1" } });
    await click({ dataset: { offlineSave: "" } });
    assert.equal(app.element("offlineNoteModal").classList.contains("open"), !fail);
    if (!fail) {
      app.storage.set("ramen_log_active_user_v2", "Bob");
      await click({ id: "offlineNoteShare", dataset: {} });
      assert.equal(app.element("offlineNoteModal").classList.contains("open"), false);
      assert.equal(app.element("offlineNoteText").value, "");
    }
    assert.equal(shares, 0);
  }
});

test("share errors preserve selectable text and cancelled sharing is not reported as an error", async () => {
  for (const name of ["AbortError", "NotAllowedError"]) {
    const downloaded = { events: [{ id: "event1", name: "C109" }], circles: [], products: [], eventCircles: [], plans: [], memos: [] };
    const offline = { locked: async (_user, callback) => callback(), encodeData: (data) => data, saveSnapshot: async () => {} };
    const app = await setup("Alice", undefined, new Date(), { offline, navigator: { share: async () => { const error = new Error("failed"); error.name = name; throw error; } } });
    app.setStore({ downloadOfflineData: async () => downloaded });
    app.setOnlineReady();
    const click = (button) => app.handlers.click({ target: { closest: () => button } });
    await click({ dataset: { event: "event1" } });
    await click({ dataset: { offlineSave: "" } });
    await click({ id: "offlineNoteShare", dataset: {} });
    assert.match(app.element("offlineNoteText").value, /購入リスト/);
    assert.equal(Boolean(app.element("offlineNoteError").textContent), name !== "AbortError");
  }
});

test("offline conflict resolution preserves pending changes on cancel and syncs the selected version", async () => {
  for (const answer of [null, "1", "2"]) {
    const change = { id: "p", status: "bought", operationId: "op" };
    const snapshot = {
      pending: { p: change },
      data: { events: [], circles: [{ id: "c", name: "Circle" }], products: [{ id: "book", name: "Book" }],
        eventCircles: [], memos: [], plans: [{ id: "p", circleId: "c", productId: "book", status: "bought" }] }
    };
    const calls = [];
    const revision = { status: "soldout" };
    const offline = {
      locked: async (_user, callback) => callback(), readSnapshot: async () => snapshot,
      decodeData: (data) => data, encodeData: (data) => data,
      planRevision: (plan) => ({ status: plan.status }),
      resolveChange: async (_user, id, _op, plan) => {
        delete snapshot.pending[id];
        snapshot.data.plans[0] = plan;
        return snapshot;
      }
    };
    const remoteStore = { syncOfflinePlan: async (_user, _change, accepted) => {
      calls.push(accepted);
      return accepted ? { applied: true, plan: snapshot.data.plans[0] } : { conflict: true, revision };
    }, readOfflinePlan: async () => ({ ...snapshot.data.plans[0], status: "soldout" }) };
    const app = await setup("Alice", undefined, new Date(), { offline, remoteStore, answer });
    app.setOfflineScenario(snapshot);
    await app.handlers.change({ target: { matches: () => true } });
    if (answer === null) {
      assert.equal(Object.keys(snapshot.pending).length, 1);
      assert.match(app.element("syncStatus").textContent, /未同期1件/);
      assert.equal(app.element("syncSwitch").classList.contains("offline"), true);
      assert.equal(app.element("syncSwitch").classList.contains("syncing"), false);
      assert.equal(app.storage.get("comike_offline_user_v1"), "Alice");
      assert.equal(app.reloads(), 0);
    } else if (answer === "1") {
      assert.equal(calls.length, 2);
      assert.equal(calls[1], revision);
      assert.equal(Object.keys(snapshot.pending).length, 0);
      assert.equal(app.storage.has("comike_offline_user_v1"), false);
      assert.equal(app.reloads(), 1);
    } else {
      assert.equal(calls.length, 1);
      assert.equal(snapshot.data.plans[0].status, "soldout");
      assert.equal(Object.keys(snapshot.pending).length, 0);
      assert.equal(app.storage.has("comike_offline_user_v1"), false);
      assert.equal(app.reloads(), 1);
    }
  }
});

test("sync indicators accompany every view heading and reflect loading, errors, and recovery", async () => {
  const html = await readFile(new URL("../comike-log/index.html", import.meta.url), "utf8");
  for (const id of ["eventsView", "circlesView", "productsView", "memosView", "eventView"]) {
    const section = html.match(new RegExp(`<section id="${id}"[^>]*>([\\s\\S]*?)</section>`))[1];
    assert.match(section, /<div class="section-heading"><h1[^>]*>[^<]*<\/h1><\/div>/);
  }
  assert.match(html, /<label class="sync-pill syncing" id="syncSwitch">[\s\S]*?data-offline-toggle role="switch"/);
  assert.match(html, /data-offline-save aria-label="端末に保存"/);
  const css = await readFile(new URL("../comike-log/style.css", import.meta.url), "utf8");
  assert.match(css, /#eventView \.offline-save\s*\{\s*display:\s*grid/);
  assert.doesNotMatch(css, /#eventsView \.offline-save\s*\{\s*display:\s*grid/);
  const app = await setup("Alice");
  for (const [ready, plansLoaded, error, text, syncing, failed] of [
    [false, false, "", "データを読み込み中です...", true, false],
    [true, false, "", "購入予定を読み込み中です...", true, false],
    [true, true, "failed", "同期エラー", false, true],
    [true, true, "", "Firestore同期済み", false, false]
  ]) {
    app.setSyncScenario(ready, plansLoaded, error);
    assert.equal(app.element("syncStatus").textContent, text);
    assert.equal(app.element("syncSwitch").classList.contains("syncing"), syncing);
    assert.equal(app.element("syncSwitch").classList.contains("sync-error"), failed);
  }
});

test("swiping the sync indicator toggles only in the intended direction", async () => {
  const app = await setup("Alice");
  const toggle = app.element("offlineToggle");
  let clicks = 0;
  toggle.click = () => { clicks++; toggle.checked = !toggle.checked; };
  const swipe = (start, end, vertical = 0) => {
    let prevented = false;
    app.element("syncSwitch").handlers.touchstart({ touches: [{ clientX: start, clientY: 0 }] });
    app.element("syncSwitch").handlers.touchend({ changedTouches: [{ clientX: end, clientY: vertical }], preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(swipe(100, 60), true);
  assert.equal(clicks, 1);
  swipe(100, 60);
  assert.equal(clicks, 1);
  swipe(60, 100);
  assert.equal(clicks, 2);
  assert.equal(swipe(100, 90), false);
  assert.equal(swipe(100, 60, 80), false);
  toggle.disabled = true;
  swipe(100, 60);
  assert.equal(clicks, 2);
});

test("circle list sorts by name and filters by circle name or author", async () => {
  const app = await setup("Alice", undefined, new Date(), { offline: { decodeData: (data) => data } });
  app.setScenario(
    [{ id: "event1", name: "Event", eventType: "single" }],
    [
      { id: "c", name: "さくら", author: "TARO" },
      { id: "b", name: "かえで", author: "花子" },
      { id: "a", name: "あおい" },
      { id: "d", name: "あかね", author: "花子", deletedAt: true }
    ],
    [], []
  );
  const list = () => app.element("circlesList").innerHTML;
  assert.ok(list().indexOf("あおい") < list().indexOf("かえで"));
  assert.ok(list().indexOf("かえで") < list().indexOf("さくら"));
  assert.doesNotMatch(list(), /あかね/);
  const search = (value) => {
    app.element("circleListSearch").value = value;
    app.element("circleListSearch").handlers.input();
  };
  search("カエ");
  assert.match(list(), /かえで/);
  assert.doesNotMatch(list(), /さくら|あおい/);
  search("ｔａｒｏ");
  assert.match(list(), /さくら/);
  assert.doesNotMatch(list(), /かえで|あおい/);
  search("花子");
  assert.match(list(), /かえで/);
  assert.doesNotMatch(list(), /あかね/);
  search("見つからない");
  assert.match(list(), /該当するサークルはありません/);
  search("  ");
  assert.match(list(), /あおい/);
  assert.match(list(), /さくら/);
  app.setOfflineScenario({ data: { circles: [
    { id: "c", name: "さくら", author: "TARO" },
    { id: "b", name: "かえで", author: "花子" }
  ] }, pending: {} });
  search("ｔａｒｏ");
  assert.match(list(), /さくら/);
  assert.doesNotMatch(list(), /かえで/);
  search("");
  app.setScenario([], [], [], []);
  assert.match(list(), /サークルはまだ登録されていません/);
});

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

test("opening a multi-day event selects today's day and preserves manual changes until reopening", async () => {
  const app = await setup("Alice", undefined, new Date("2025-12-30T00:00:00Z"));
  app.setScenario(
    [{ id: "event1", name: "C109", eventType: "multi", startDate: "2025-12-29", endDate: "2025-12-31", dayCount: 3 }],
    [{ id: "a", name: "First" }, { id: "b", name: "Second" }],
    [{ id: "a", eventId: "event1", circleId: "a", locations: ["1日目 東"] },
      { id: "b", eventId: "event1", circleId: "b", locations: ["2日目 西"] }],
    [
      { id: "p1", eventId: "event1", eventCircleId: "a", productId: "p", status: "planned", price: 500, day: 1 },
      { id: "p2", eventId: "event1", eventCircleId: "b", productId: "p", status: "planned", price: 800, day: 2 }
    ],
    [{ id: "p", name: "Book" }]
  );
  const click = (id, dataset = {}) => app.handlers.click({ target: { closest: () => ({ id, dataset }) } });
  await click("backEvents");
  await click("", { event: "event1" });
  assert.match(app.element("eventDays").innerHTML, /data-event-day="2" aria-pressed="true"/);
  assert.match(app.element("eventCirclesList").innerHTML, /Second/);
  assert.doesNotMatch(app.element("eventCirclesList").innerHTML, /First/);
  assert.equal(app.element("budgetBar").hidden, false);
  assert.equal(app.element("totalAmount").textContent, "¥800");
  await click("", { eventDay: "1" });
  app.show();
  assert.match(app.element("eventDays").innerHTML, /data-event-day="1" aria-pressed="true"/);
  assert.equal(app.element("totalAmount").textContent, "¥500");
  await click("backEvents");
  await click("", { event: "event1" });
  assert.match(app.element("eventDays").innerHTML, /data-event-day="2" aria-pressed="true"/);
});

test("opening a multi-day event outside its dates shows the first day", async () => {
  for (const date of ["2025-12-01T00:00:00Z", "2026-01-01T00:00:00Z"]) {
    const app = await setup("Alice", undefined, new Date(date));
    app.setScenario(
      [{ id: "event1", name: "C109", eventType: "multi", startDate: "2025-12-29", endDate: "2025-12-31", dayCount: 3 }],
      [{ id: "a", name: "First" }],
      [{ id: "a", eventId: "event1", circleId: "a", locations: ["1日目 東"] }],
      []
    );
    await app.handlers.click({ target: { closest: () => ({ id: "", dataset: { event: "event1" } }) } });
    assert.match(app.element("eventDays").innerHTML, /data-event-day="1" aria-pressed="true"/);
    assert.match(app.element("eventCirclesList").innerHTML, /First/);
    assert.equal(app.element("budgetBar").hidden, false);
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

test("day-specific placement filter and completed-circle ordering follow the selected day", async () => {
  const app = await setup("Alice");
  app.setScenario(
    [{ id: "event1", name: "C109", eventType: "multi", dayCount: 2 }],
    [{ id: "a", name: "Alpha" }, { id: "b", name: "Bravo" }, { id: "c", name: "Charlie" }],
    [
      { id: "a", eventId: "event1", circleId: "a", priority: 1, locationPairs: [
        { day: 1, location1: "東", location2: "1" }, { day: 2, location1: "西", location2: "3" }
      ] },
      { id: "b", eventId: "event1", circleId: "b", priority: 2, locationPairs: [
        { day: 1, location1: "東", location2: "2" }, { day: 2, location1: "南", location2: "4" }
      ] },
      { id: "c", eventId: "event1", circleId: "c", priority: 3, locations: ["1日目 旧配置-5"] }
    ],
    [
      { eventId: "event1", eventCircleId: "a", status: "bought", day: 1 },
      { eventId: "event1", eventCircleId: "a", status: "soldout", day: 1 },
      { id: "plan-b", eventId: "event1", eventCircleId: "b", status: "planned", day: 1 }
    ]
  );
  assert.equal(app.element("eventLocationFilter").hidden, true);
  const clickDay = (day) => app.handlers.click({ target: { closest: () => ({ id: "", dataset: { eventDay: String(day) } }) } });
  await clickDay(1);
  const list = () => app.element("eventCirclesList").innerHTML;
  assert.ok(list().indexOf("Bravo") < list().indexOf("Charlie"));
  assert.ok(list().indexOf("Charlie") < list().indexOf("Alpha"));
  assert.match(list(), /circle-complete/);
  assert.match(app.element("eventLocationFilter").innerHTML, /旧配置-5/);
  app.element("eventLocationFilter").handlers.change({ target: { value: "東" } });
  assert.match(list(), /Alpha/);
  assert.match(list(), /Bravo/);
  assert.doesNotMatch(list(), /Charlie/);
  app.setPlanStatus("plan-b", "soldout");
  assert.ok(list().indexOf("Alpha") < list().indexOf("Bravo"));
  app.setPlanStatus("plan-b", "planned");
  assert.ok(list().indexOf("Bravo") < list().indexOf("Alpha"));
  await clickDay(2);
  assert.equal(app.element("eventLocationFilter").value, "");
  assert.doesNotMatch(app.element("eventLocationFilter").innerHTML, /旧配置-5|value="東"/);
  assert.match(app.element("eventLocationFilter").innerHTML, /value="西"|value="南"/);
  app.element("eventLocationFilter").handlers.change({ target: { value: "南" } });
  assert.match(list(), /Bravo/);
  assert.doesNotMatch(list(), /Alpha/);
});

test("multi-day budgets, products and completion are independent for the same circle", async () => {
  const app = await setup("Alice");
  app.setScenario(
    [{ id: "event1", name: "Event", eventType: "multi", dayCount: 3 }],
    [{ id: "a", name: "Alpha" }],
    [{ id: "a", eventId: "event1", circleId: "a", locationPairs: [
      { day: 1, location1: "東", location2: "1" },
      { day: 3, location1: "西", location2: "2" }
    ] }],
    [
      { id: "p1", eventId: "event1", eventCircleId: "a", productId: "p", status: "bought", price: 500, day: 1 },
      { id: "p3", eventId: "event1", eventCircleId: "a", productId: "p", status: "planned", price: 800, day: 3 }
    ],
    [{ id: "p", name: "Book", circleId: "a", price: 500 }]
  );
  assert.equal(app.element("budgetBar").hidden, true);
  const clickDay = (day) => app.handlers.click({ target: { closest: () => ({ id: "", dataset: { eventDay: String(day) } }) } });
  await clickDay(1);
  assert.equal(app.element("totalAmount").textContent, "¥500");
  assert.equal(app.element("remainingAmount").textContent, "¥0");
  assert.match(app.element("eventCirclesList").innerHTML, /circle-complete/);
  assert.match(app.element("eventCirclesList").innerHTML, /data-plan-status="p1"/);
  assert.doesNotMatch(app.element("eventCirclesList").innerHTML, /data-plan-status="p3"/);
  await clickDay(3);
  assert.equal(app.element("totalAmount").textContent, "¥800");
  assert.equal(app.element("remainingAmount").textContent, "¥800");
  assert.doesNotMatch(app.element("eventCirclesList").innerHTML, /circle-complete/);
  assert.match(app.element("eventCirclesList").innerHTML, /data-plan-status="p3"/);
  assert.doesNotMatch(app.element("eventCirclesList").innerHTML, /data-plan-status="p1"/);
});

test("adding a product records the selected participation day", async () => {
  const app = await setup("Alice");
  const writes = [];
  app.setStore({ createPlan: async (plan) => writes.push(plan) });
  app.setScenario(
    [{ id: "event1", name: "Event", eventType: "multi", dayCount: 3 }],
    [{ id: "a", name: "Alpha" }],
    [{ id: "a", eventId: "event1", circleId: "a", locationPairs: [{ day: 3, location1: "西", location2: "2" }] }],
    [],
    [{ id: "p", name: "Book", circleId: "a", price: 500 }]
  );
  await app.handlers.click({ target: { closest: () => ({ id: "", dataset: { eventDay: "3" } }) } });
  await app.handlers.click({ target: { closest: () => ({ id: "", dataset: { addPlan: "a" }, hasAttribute: () => false }) } });
  assert.match(app.element("planTitle").textContent, /3日目/);
  app.element("planProduct").value = "p";
  app.element("planExistingPrice").value = "500";
  await app.element("planForm").handlers.submit({ preventDefault() {}, submitter: { disabled: false } });
  assert.equal(writes.length, 1);
  assert.equal(writes[0].day, 3);
  assert.equal(writes[0].productId, "p");
});

test("single-day placement filters work without hiding the event budget", async () => {
  const app = await setup("Alice");
  app.setScenario(
    [{ id: "event1", name: "Event", eventType: "single" }],
    [{ id: "a", name: "Alpha" }, { id: "b", name: "Bravo" }],
    [
      { id: "a", eventId: "event1", circleId: "a", locationPairs: [{ day: 0, location1: "東", location2: "1" }] },
      { id: "b", eventId: "event1", circleId: "b", locationPairs: [{ day: 0, location1: "西", location2: "2" }] }
    ],
    [{ eventId: "event1", eventCircleId: "a", productId: "p", status: "planned", price: 500 }],
    [{ id: "p", circleId: "a", price: 500 }]
  );
  assert.equal(app.element("eventLocationFilter").hidden, false);
  assert.match(app.element("eventLocationFilter").innerHTML, /value="東"/);
  assert.equal(app.element("totalAmount").textContent, "¥500");
  app.element("eventLocationFilter").handlers.change({ target: { value: "西" } });
  assert.doesNotMatch(app.element("eventCirclesList").innerHTML, /Alpha/);
  assert.match(app.element("eventCirclesList").innerHTML, /Bravo/);
  assert.equal(app.element("totalAmount").textContent, "¥500");
});
