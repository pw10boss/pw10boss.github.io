import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function setup({ failImport = false, compressAvatarImage = async () => "data:image/jpeg;base64,abc" } = {}) {
  const elements = new Map();
  function node() {
    const classes = new Set();
    return {
      value: "", textContent: "", hidden: false, disabled: false, handlers: {}, style: {},
      classList: { add(value) { classes.add(value); }, remove(value) { classes.delete(value); }, contains(value) { return classes.has(value); } },
      addEventListener(type, handler) { this.handlers[type] = handler; },
      setAttribute(name, value) { this[name] = value; },
      append(...children) { this.children = [...(this.children || []), ...children]; },
      reset() {}, focus() {}, replaceChildren(...children) { this.children = children; this.child = children[0]; }
    };
  }
  function element(id) {
    if (!elements.has(id)) {
      elements.set(id, node());
    }
    return elements.get(id);
  }
  const windowHandlers = {};
  let storedName = "ゲスト";
  let subscription;
  const writes = [];
  const deletes = [];
  const stateModule = {
    state: { users: [], activeUserName: storedName },
    GUEST_NAME: "ゲスト", MASTER_NAME: "ADMIN", DEFAULT_MASTER_PASSWORD: "0000",
    TEST_USER_NAME: "TEST", DEFAULT_TEST_PASSWORD: "1111",
    ACTIVE_USER_STORAGE_KEY: "ramen_log_active_user_v2",
    normalizeAccountName: (name) => String(name).trim(),
    normalizePassword: (password) => password,
    getDefaultUsers: () => [],
    isGuestUser() { return stateModule.state.activeUserName === "ゲスト"; },
    setActiveUser(name) { stateModule.state.activeUserName = name; storedName = name; },
    loadActiveUserName() { return storedName; }
  };
  const firebaseModule = {
    subscribeUsers(options) { subscription = options; },
    subscribeBugReports() {},
    async createUserDoc(id, payload) { writes.push({ id, payload }); },
    async deleteUserDoc(id) { deletes.push(id); }
  };
  const helpersModule = {
    isValidNewUsername: (name) => /^[A-Za-z0-9]+$/.test(name),
    findUserByName: (users, name) => users.find((user) => user.name.toLowerCase() === name.toLowerCase())
  };
  const source = (await readFile(new URL("../home/account.js", import.meta.url), "utf8"))
    .replace('import { compressAvatarImage } from "./avatar.mjs";', "")
    .replace('import("./account-state.mjs?v=0.3.0")', failImport ? "Promise.reject(new Error('offline'))" : "Promise.resolve(mockState)")
    .replace('import("./firebase.mjs?v=0.3.2")', "Promise.resolve(mockFirebase)")
    .replace('import("../shared/report.mjs?v=0.4.0")', "Promise.resolve(mockReport)");
  Object.assign(stateModule, helpersModule);
  vm.runInNewContext(source, {
    document: { getElementById: element, createElement: node, documentElement: { dataset: {} } },
    window: { addEventListener(type, handler) { windowHandlers[type] = handler; }, dispatchEvent() {} },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    mockState: stateModule, mockFirebase: firebaseModule,
    mockReport: { initReport: () => ({ open() {}, setReports() {}, refreshSession() {} }) },
    compressAvatarImage, setTimeout: () => 1, clearTimeout() {}, confirm: () => true,
    console: { error() {} }
  });
  await new Promise((resolve) => setImmediate(resolve));
  return { element, stateModule, windowHandlers, writes, deletes, subscription, setStoredName(name) { storedName = name; } };
}

test("HOME login and logout update the shared session", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([{ name: "Alice", password: "1234" }]);
  app.element("loginName").value = "alice";
  app.element("loginPassword").value = "9999";
  app.element("loginForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.stateModule.state.activeUserName, "ゲスト");
  app.element("loginPassword").value = "1234";
  app.element("loginForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.stateModule.state.activeUserName, "Alice");
  assert.equal(app.element("openAccountBtn").child.textContent, "A");
  app.element("logoutBtn").handlers.click();
  assert.equal(app.stateModule.state.activeUserName, "ゲスト");
});

test("HOME registration uses the shared user collection and rejects duplicate names", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([{ name: "Alice", password: "1234" }]);
  app.element("newName").value = "alice";
  app.element("newPassword").value = "1234";
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes.length, 0);
  app.element("newName").value = "Bob";
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes.length, 1);
  assert.equal(app.writes[0].id, "user_bob");
  assert.equal(app.stateModule.state.activeUserName, "Bob");
});

test("HOME follows session changes from other tabs", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([{ name: "Alice", password: "1234" }]);
  app.setStoredName("Alice");
  app.windowHandlers.storage({ key: "ramen_log_active_user_v2" });
  assert.equal(app.element("openAccountBtn").child.textContent, "A");
  app.setStoredName("ゲスト");
  app.windowHandlers.storage({ key: "ramen_log_active_user_v2" });
  assert.equal(app.element("openAccountBtn").child.textContent, "ゲ");
});

test("HOME reports account loading failure", async () => {
  const app = await setup({ failImport: true });
  assert.match(app.element("accountStatus").textContent, /読み込めません/);
  assert.equal(app.element("loginForm").hidden, true);
});

test("registration saves the selected avatar and supports clearing it", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([]);
  app.element("newName").value = "Bob";
  app.element("newPassword").value = "1234";
  await app.element("newAvatar").handlers.change({ target: { files: [{}] } });
  assert.equal(app.element("avatarPreview").child.src, "data:image/jpeg;base64,abc");
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes[0].payload.avatar, "data:image/jpeg;base64,abc");
  assert.equal(app.element("clearAvatarBtn").hidden, true);
});

test("image processing failure prevents registration until the image is cleared", async () => {
  const app = await setup({ compressAvatarImage: async () => { throw new Error("bad image"); } });
  app.subscription.onUsersUpdated([]);
  app.element("newName").value = "Bob";
  app.element("newPassword").value = "1234";
  await app.element("newAvatar").handlers.change({ target: { files: [{}] } });
  assert.equal(app.element("registerBtn").disabled, true);
  assert.match(app.element("accountMessage").textContent, /読み込めません/);
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes.length, 0);
  app.element("clearAvatarBtn").handlers.click();
  assert.equal(app.element("registerBtn").disabled, false);
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes[0].payload.avatar, "");
});

test("clearing an image while it is processing does not restore the old image", async () => {
  let resolveImage;
  const app = await setup({
    compressAvatarImage: () => new Promise((resolve) => { resolveImage = resolve; })
  });
  app.subscription.onUsersUpdated([]);
  app.element("newName").value = "Bob";
  app.element("newPassword").value = "1234";
  const processing = app.element("newAvatar").handlers.change({ target: { files: [{}] } });
  assert.equal(app.element("registerBtn").disabled, true);
  app.element("clearAvatarBtn").handlers.click();
  resolveImage("data:image/jpeg;base64,stale");
  await processing;
  await app.element("registerForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.writes[0].payload.avatar, "");
});

test("account popup closes on login and registration remains available while signed in", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([{ name: "Alice", password: "1234" }]);
  app.element("openAccountBtn").handlers.click();
  assert.equal(app.element("accountDialog").classList.contains("open"), true);
  app.element("loginName").value = "Alice";
  app.element("loginPassword").value = "1234";
  app.element("loginForm").handlers.submit({ preventDefault() {} });
  assert.equal(app.element("accountDialog").classList.contains("open"), false);
  app.element("openAccountBtn").handlers.click();
  assert.equal(app.element("loginForm").hidden, true);
  assert.equal(app.element("registerForm").hidden, false);
  assert.equal(app.element("signedInActions").style.display, "block");
});

test("ADMIN can show the user list and delete only other users", async () => {
  const app = await setup();
  app.subscription.onUsersUpdated([
    { name: "ADMIN", password: "0000", docId: "admin" },
    { name: "Alice", password: "1234", docId: "alice" }
  ]);
  app.element("loginName").value = "ADMIN";
  app.element("loginPassword").value = "0000";
  app.element("loginForm").handlers.submit({ preventDefault() {} });
  app.element("openAccountBtn").handlers.click();
  assert.equal(app.element("adminUsersSection").style.display, "block");
  app.element("toggleAdminUsersBtn").handlers.click();
  assert.equal(app.element("adminUsersPanel").style.display, "block");
  const cards = app.element("accountListBox").children;
  assert.equal(cards[0].children[1].children[0].textContent, "使用中");
  const deleteButton = cards[1].children[1].children[0];
  await deleteButton.handlers.click();
  assert.deepEqual(app.deletes, ["alice"]);
  app.element("logoutBtn").handlers.click();
  assert.equal(app.element("adminUsersSection").style.display, "none");
  await deleteButton.handlers.click();
  assert.deepEqual(app.deletes, ["alice"]);
});
