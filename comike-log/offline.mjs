const DB_NAME = "comike-offline";
const STORE = "snapshots";
const TYPES = ["events", "circles", "products", "eventCircles", "plans", "memos"];
const STATUS = ["planned", "bought", "soldout"];

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "userName" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("端末のデータベースを開けません。他のタブを閉じてください"));
  });
}

async function transaction(userName, update) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, update ? "readwrite" : "readonly");
      const objects = tx.objectStore(STORE);
      const request = objects.get(userName);
      let result;
      request.onsuccess = () => {
        try {
          result = update ? update(request.result) : request.result;
          if (update && result !== undefined) objects.put(result);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("端末への保存を中止しました"));
    });
  } finally {
    db.close();
  }
}

export async function locked(userName, callback) {
  if (!navigator.locks) throw new Error("このブラウザは安全なオフライン保存に対応していません");
  return navigator.locks.request(`comike-offline:${userName}`, { mode: "exclusive" }, callback);
}

function validateSnapshot(snapshot, userName) {
  if (!snapshot) return;
  if (snapshot.userName !== userName || !snapshot.data || !snapshot.pending ||
      typeof snapshot.pending !== "object" || Array.isArray(snapshot.pending) ||
      !Number.isFinite(snapshot.savedAt) || TYPES.some((type) => !Array.isArray(snapshot.data[type])) ||
      Object.entries(snapshot.pending).some(([id, change]) => !change || change.id !== id ||
        !change.baseline || typeof change.baseline !== "object" || !STATUS.includes(change.status) ||
        typeof change.operationId !== "string" || !change.operationId)) {
    throw new Error("端末の保存データを確認できません。未同期データの上書きは行いません");
  }
}

export async function readSnapshot(userName) {
  const snapshot = await transaction(userName);
  validateSnapshot(snapshot, userName);
  return snapshot;
}

export function saveSnapshot(userName, data) {
  if (!userName || userName === "ゲスト" || TYPES.some((type) => !Array.isArray(data[type]))) {
    throw new Error("保存するデータを確認してください");
  }
  return transaction(userName, (current) => {
    validateSnapshot(current, userName);
    if (current && Object.keys(current.pending).length) throw new Error("未同期の変更があるため上書きできません");
    return { userName, data, pending: {}, savedAt: Date.now() };
  });
}

export function changeStatus(userName, planId, status, expectedStatus) {
  if (!STATUS.includes(status)) throw new Error("購入状態を確認してください");
  return transaction(userName, (snapshot) => {
    if (!snapshot) throw new Error("オフラインデータがありません");
    validateSnapshot(snapshot, userName);
    const plan = snapshot.data.plans.find((item) => item.id === planId && item.userName === userName);
    if (!plan) throw new Error("購入予定が見つかりません");
    if (plan.status !== expectedStatus) throw new Error("別の画面で購入状態が変更されました。画面を確認してください");
    const pending = Object.hasOwn(snapshot.pending, planId) ? snapshot.pending[planId] : null;
    if (!pending) {
      Object.defineProperty(snapshot.pending, planId, { enumerable: true, configurable: true, writable: true,
        value: { id: planId, baseline: planRevision(plan),
          status, operationId: crypto.randomUUID() } });
    } else {
      pending.status = status;
      pending.operationId = crypto.randomUUID();
    }
    plan.status = status;
    return snapshot;
  });
}

export function planRevision(plan) {
  return {
    status: plan.status ?? null,
    updatedAt: plan.updatedAt ?? null,
    createdAt: plan.createdAt ?? null,
    userName: plan.userName ?? null,
    eventId: plan.eventId ?? null,
    eventCircleId: plan.eventCircleId ?? null,
    circleId: plan.circleId ?? null,
    productId: plan.productId ?? null,
    day: plan.day ?? null,
    price: plan.price ?? null
  };
}

export function resolveChange(userName, planId, operationId, plan) {
  return transaction(userName, (snapshot) => {
    validateSnapshot(snapshot, userName);
    if (!snapshot || !Object.hasOwn(snapshot.pending, planId) || snapshot.pending[planId].operationId !== operationId) {
      throw new Error("端末の購入状態が変更されました。もう一度お試しください");
    }
    delete snapshot.pending[planId];
    const index = snapshot.data.plans.findIndex((item) => item.id === planId);
    if (index >= 0) {
      if (plan) snapshot.data.plans[index] = plan;
      else snapshot.data.plans.splice(index, 1);
    }
    return snapshot;
  });
}

export function encodeData(value) {
  if (value && typeof value.toMillis === "function") {
    return { __comikeTimestamp: { seconds: value.seconds, nanoseconds: value.nanoseconds } };
  }
  if (Array.isArray(value)) return value.map(encodeData);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encodeData(item)]));
  return value;
}

export function decodeData(value) {
  if (Array.isArray(value)) return value.map(decodeData);
  if (value && typeof value === "object") {
    if (Object.keys(value).length === 1 && value.__comikeTimestamp &&
        Number.isFinite(value.__comikeTimestamp.seconds) && Number.isFinite(value.__comikeTimestamp.nanoseconds)) {
      const { seconds, nanoseconds } = value.__comikeTimestamp;
      return { toMillis: () => seconds * 1000 + nanoseconds / 1000000 };
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeData(item)]));
  }
  return value;
}
