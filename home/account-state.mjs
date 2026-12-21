export const MASTER_NAME = "ADMIN";
export const GUEST_NAME = "ゲスト";
export const DEFAULT_MASTER_PASSWORD = "0000";
export const TEST_USER_NAME = "TEST";
export const DEFAULT_TEST_PASSWORD = "1111";
export const ACTIVE_USER_STORAGE_KEY = "ramen_log_active_user_v2";

export function normalizeAccountName(value) {
  const name = String(value ?? "").trim();
  if (name === GUEST_NAME) return GUEST_NAME;
  if (!name || ["ADMIN", "ASDF"].includes(name.toUpperCase())) return MASTER_NAME;
  return name;
}

export function normalizePassword(value, fallback = "0000") {
  const digits = String(value ?? "").replace(/\D/g, "").slice(0, 4);
  return /^\d{4}$/.test(digits) ? digits : fallback;
}

export function getDefaultUsers() {
  return [
    { name: MASTER_NAME, password: DEFAULT_MASTER_PASSWORD, avatar: "", isMaster: true, order: 1 },
    { name: TEST_USER_NAME, password: DEFAULT_TEST_PASSWORD, avatar: "", isMaster: false, order: 2 }
  ];
}

export function loadActiveUserName() {
  try {
    const saved = localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
    if (saved) return normalizeAccountName(saved);
  } catch (_) {}
  return GUEST_NAME;
}

export const state = { users: getDefaultUsers(), activeUserName: loadActiveUserName() };

export function setActiveUser(name) {
  state.activeUserName = normalizeAccountName(name);
  try {
    if (state.activeUserName === GUEST_NAME) localStorage.removeItem(ACTIVE_USER_STORAGE_KEY);
    else localStorage.setItem(ACTIVE_USER_STORAGE_KEY, state.activeUserName);
  } catch (_) {}
}

export function isGuestUser() {
  return state.activeUserName === GUEST_NAME;
}

export function isValidNewUsername(value) {
  return /^[A-Za-z0-9]+$/.test(String(value ?? "").trim());
}

export function findUserByName(users, name, normalize) {
  const target = normalize(name).toLowerCase();
  return users.find((user) => normalize(user.name).toLowerCase() === target) || null;
}
