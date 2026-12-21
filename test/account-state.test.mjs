import test from "node:test";
import assert from "node:assert/strict";

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) || null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key)
};
const account = await import("../home/account-state.mjs");

test("HOME uses the existing shared login key and normalizes legacy admin names", () => {
  account.setActiveUser("Alice");
  assert.equal(storage.get("ramen_log_active_user_v2"), "Alice");
  assert.equal(account.loadActiveUserName(), "Alice");
  assert.equal(account.normalizeAccountName("asdf"), "ADMIN");
  account.setActiveUser(account.GUEST_NAME);
  assert.equal(account.loadActiveUserName(), account.GUEST_NAME);
  assert.equal(storage.size, 0);
});
