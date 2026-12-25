import {
  collection, doc, onSnapshot, addDoc, updateDoc, runTransaction, serverTimestamp, query, where, getDocFromServer, getDocsFromServer
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { db } from "/home/firebase.mjs?v=0.3.2";
import { displayLocationPairs, eventDatePassed, firstParticipationDay, getLocationPairs, locationPairsFromLocations, parsePriority } from "./model.mjs?v=0.1.34";
import { encodeData, planRevision } from "./offline.mjs?v=0.1.47";

const collections = {
  events: "comike_events",
  circles: "comike_circles",
  products: "comike_products",
  eventCircles: "comike_event_circles",
  plans: "comike_purchase_plans",
  memos: "comike_memos"
};
const reference = (type) => collection(db, collections[type]);

export function subscribe(type, userName, onUpdate, onError) {
  if (!["events", "circles", "products", "eventCircles", "memos"].includes(type)) throw new Error("データの種類を確認してください");
  if (type !== "events" && !userName) throw new Error("登録者が確認できません");
  const source = type === "events" ? reference(type) : query(reference(type), where("createdBy", "==", userName));
  return onSnapshot(source, (snapshot) => {
    onUpdate(snapshot.docs.map((item) => ({ ...item.data(), id: item.id })));
  }, onError);
}

export function subscribePlans(userName, onUpdate, onError) {
  return onSnapshot(query(reference("plans"), where("userName", "==", userName)), (snapshot) => {
    onUpdate(snapshot.docs.map((item) => ({ ...item.data(), id: item.id })));
  }, onError);
}

export async function downloadOfflineData(userName) {
  if (!userName || userName === "ゲスト") throw new Error("ログインしてください");
  const types = ["events", "circles", "products", "eventCircles", "plans", "memos"];
  const results = await Promise.all(types.map(async (type) => {
    const source = type === "events" ? reference(type) : query(reference(type),
      where(type === "plans" ? "userName" : "createdBy", "==", userName));
    const snapshot = await getDocsFromServer(source);
    if (snapshot.metadata?.hasPendingWrites) throw new Error("未完了のFirestoreへの書き込みがあります。完了後に保存してください");
    return [type, snapshot.docs.map((item) => ({ ...item.data(), id: item.id }))];
  }));
  return Object.fromEntries(results);
}

export async function syncOfflinePlan(userName, change, acceptedRevision = null) {
  if (!userName || !change?.id || !change.operationId || !["planned", "bought", "soldout"].includes(change.status)) {
    throw new Error("同期する購入状態を確認してください");
  }
  const ref = doc(reference("plans"), change.id);
  const result = await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists() || snapshot.data().userName !== userName) return { conflict: true, missing: true };
    const plan = snapshot.data();
    if (plan.offlineOperationId === change.operationId && plan.status === change.status) return { applied: true };
    const revision = planRevision(encodeData(plan));
    if (JSON.stringify(revision) !== JSON.stringify(acceptedRevision || change.baseline)) {
      return { conflict: true, revision };
    }
    transaction.update(ref, { status: change.status, updatedAt: serverTimestamp(), offlineOperationId: change.operationId });
    return { applied: true };
  });
  if (result.applied) {
    const snapshot = await getDocFromServer(ref);
    if (!snapshot.exists() || snapshot.data().userName !== userName) return { conflict: true, missing: true };
    return { applied: true, plan: { ...snapshot.data(), id: snapshot.id } };
  }
  return result;
}

export async function readOfflinePlan(userName, id) {
  const snapshot = await getDocFromServer(doc(reference("plans"), id));
  if (!snapshot.exists() || snapshot.data().userName !== userName) return null;
  return { ...snapshot.data(), id: snapshot.id };
}

export async function create(type, data, userName) {
  const owner = ["events", "circles", "products", "memos"].includes(type);
  if (owner && !userName) throw new Error("登録者が確認できません");
  await addDoc(reference(type), {
    ...data,
    ...(owner ? { createdBy: userName } : {}),
    createdAt: serverTimestamp()
  });
}

export async function update(type, id, data, userName) {
  if (!["events", "circles", "products", "memos"].includes(type)) throw new Error("このデータは編集できません");
  const item = doc(reference(type), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(item);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && (type === "memos" || userName !== "ADMIN"))) {
      throw new Error(type === "memos" ? "自分のメモのみ編集できます" : "自分が登録したデータ、またはADMINのみ編集できます");
    }
    if (type === "events" &&
        ((snapshot.data().eventType === "multi" && (data.eventType !== "multi" || data.dayCount < snapshot.data().dayCount)) ||
         (snapshot.data().eventType !== "multi" && data.eventType === "multi"))) {
      throw new Error("既存の参加日を保護するため、イベントの種類変更や開催日数の短縮はできません");
    }
    const changedEdition = type === "products" &&
      ((Object.hasOwn(data, "edition") && data.edition !== snapshot.data().edition) ||
       (Object.hasOwn(data, "circleId") && data.circleId !== snapshot.data().circleId));
    transaction.update(item, {
      ...data, ...(changedEdition ? { editionCompletionEvent: null, editionCompletionAutomatic: null } : {}), updatedAt: serverTimestamp()
    });
  });
}

export async function remove(type, id, userName) {
  if (!["events", "circles", "products", "memos"].includes(type) || !userName) throw new Error("削除できません");
  const item = doc(reference(type), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(item);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && (type === "memos" || userName !== "ADMIN"))) {
      throw new Error(type === "memos" ? "自分のメモのみ削除できます" : "自分が登録したデータ、またはADMINのみ削除できます");
    }
    if (type === "memos") transaction.delete(item);
    else transaction.update(item, { deletedAt: serverTimestamp() });
  });
}

export async function createEventCircle(eventId, circleId, locations, newCircle, userName, mergeLocations = false, priority = null, locationPairs = [], menuImage = "") {
  if (!userName) throw new Error("登録者が確認できません");
  priority = parsePriority(priority);
  locationPairs = locationPairs.length ? locationPairs : locationPairsFromLocations(locations);
  locations = displayLocationPairs(locationPairs);
  let newRef;
  if (newCircle) {
    newRef = doc(reference("circles"));
    circleId = newRef.id;
  }
  const legacy = doc(reference("eventCircles"), [eventId, circleId].map(encodeURIComponent).join("__"));
  const personal = doc(reference("eventCircles"), ["user", userName, eventId, circleId].map(encodeURIComponent).join("__"));
  await runTransaction(db, async (transaction) => {
    const oldSnapshot = await transaction.get(legacy);
    const personalSnapshot = await transaction.get(personal);
    const useLegacy = oldSnapshot.exists() && oldSnapshot.data().createdBy === userName;
    const eventCircle = useLegacy ? legacy : personal;
    const snapshot = useLegacy ? oldSnapshot : personalSnapshot;
    if (snapshot.exists() && !snapshot.data().deletedAt) {
      if (!mergeLocations) throw new Error("このサークルはイベントに登録済みです");
      const previousPairs = getLocationPairs(snapshot.data().locationPairs, snapshot.data().locations);
      const combinedPairs = [...previousPairs];
      const seen = new Set(previousPairs.map((pair) => JSON.stringify(pair)));
      for (const pair of locationPairs) {
        const key = JSON.stringify(pair);
        if (!seen.has(key)) {
          combinedPairs.push(pair);
          seen.add(key);
        }
      }
      if (combinedPairs.length === previousPairs.length) throw new Error("この参加日・配置は登録済みです");
      transaction.update(eventCircle, {
        locations: displayLocationPairs(combinedPairs), locationPairs: combinedPairs,
        ...(priority === null ? {} : { priority }), ...(menuImage ? { menuImage } : {}), updatedAt: serverTimestamp()
      });
      return;
    }
    if (newRef) transaction.set(newRef, { ...newCircle, createdBy: userName, createdAt: serverTimestamp() });
    const entry = {
      eventId, circleId, locations, locationPairs, priority, menuImage, createdBy: userName, deletedAt: null, updatedAt: serverTimestamp()
    };
    if (snapshot.exists()) transaction.update(eventCircle, entry);
    else transaction.set(eventCircle, { ...entry, createdAt: serverTimestamp() });
  });
}

export async function removeEventCircle(id, userName) {
  if (!userName) throw new Error("削除できません");
  const entry = doc(reference("eventCircles"), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(entry);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && userName !== "ADMIN")) {
      throw new Error("追加したユーザーまたはADMINのみイベントから削除できます");
    }
    transaction.update(entry, { deletedAt: serverTimestamp() });
  });
}

export async function finishEvent(eventId, userName, automatic = false) {
  if (!eventId || !userName || userName === "ゲスト") throw new Error("イベントとユーザーを確認してください");
  const [entries, products, plans] = await Promise.all([
    getDocsFromServer(query(reference("eventCircles"), where("createdBy", "==", userName))),
    getDocsFromServer(query(reference("products"), where("createdBy", "==", userName))),
    getDocsFromServer(query(reference("plans"), where("userName", "==", userName)))
  ]);
  const entryMap = new Map(entries.docs.filter((item) =>
    item.data().eventId === eventId && !item.data().deletedAt).map((item) => [item.id, item]));
  const productMap = new Map(products.docs.filter((item) =>
    !item.data().deletedAt && item.data().edition === "new").map((item) => [item.id, item]));
  const candidates = new Map();
  for (const plan of plans.docs) {
    const data = plan.data();
    const entry = entryMap.get(data.eventCircleId);
    const product = productMap.get(data.productId);
    if (data.eventId === eventId && entry && product && data.circleId === entry.data().circleId &&
        product.data().circleId === data.circleId) candidates.set(data.productId, { plan, entry, product });
  }
  const records = [...candidates.values()];
  const event = doc(reference("events"), eventId);
  let total = 0;
  for (let offset = 0; offset < Math.max(records.length, 1); offset += 100) {
    const batch = records.slice(offset, offset + 100);
    try {
      total += await runTransaction(db, async (transaction) => {
        const eventSnapshot = await transaction.get(event);
        if (!eventSnapshot.exists() || eventSnapshot.data().deletedAt) throw new Error("イベントが見つかりません");
        if (automatic && !eventDatePassed(eventSnapshot.data().endDate)) throw new Error("イベントの日付が変更されました");
        if (!automatic && eventSnapshot.data().completedBy?.[userName]) throw new Error("このイベントは終了済みです");
        const snapshots = await Promise.all(batch.map(async ({ plan, entry, product }) => Promise.all([
          transaction.get(plan.ref), transaction.get(entry.ref), transaction.get(product.ref)
        ])));
        let updated = 0;
        for (let i = 0; i < batch.length; i++) {
          const [plan, entry, product] = snapshots[i];
          const p = plan.data(), e = entry.data(), book = product.data();
          if (plan.exists() && entry.exists() && product.exists() &&
              p.userName === userName && p.eventId === eventId &&
              p.eventCircleId === batch[i].entry.id && p.productId === batch[i].product.id &&
              e.createdBy === userName && e.eventId === eventId && !e.deletedAt &&
              book.createdBy === userName && !book.deletedAt && book.edition === "new" &&
              p.circleId === e.circleId && book.circleId === e.circleId) {
            transaction.update(batch[i].product.ref, {
              edition: "existing", editionCompletionEvent: eventId,
              editionCompletionAutomatic: automatic || null, updatedAt: serverTimestamp()
            });
            updated++;
          }
        }
        if (offset + 100 >= records.length && !eventSnapshot.data().completedBy?.[userName]) {
          transaction.set(event, { completedBy: { [userName]: { version: 2, automatic, at: serverTimestamp() } } }, { merge: true });
        }
        return updated;
      });
    } catch (error) {
      if (offset > 0) {
        throw new Error(`終了処理が途中で失敗しました。${total}件は既刊に変更済みです。再実行してください。`, { cause: error });
      }
      throw error;
    }
  }
  return total;
}

export async function reopenEvent(eventId, userName, automatic = false) {
  if (!eventId || !userName || userName === "ゲスト") throw new Error("イベントとユーザーを確認してください");
  const products = await getDocsFromServer(query(reference("products"), where("createdBy", "==", userName)));
  const records = products.docs.filter((item) => item.data().editionCompletionEvent === eventId &&
    (!automatic || item.data().editionCompletionAutomatic === true));
  const event = doc(reference("events"), eventId);
  let total = 0;
  let legacy = false;
  for (let offset = 0; offset < Math.max(records.length, 1); offset += 100) {
    const batch = records.slice(offset, offset + 100);
    try {
      total += await runTransaction(db, async (transaction) => {
        const eventSnapshot = await transaction.get(event);
        const completion = eventSnapshot.data()?.completedBy?.[userName];
        if (!eventSnapshot.exists() || eventSnapshot.data().deletedAt || (!automatic && !completion)) throw new Error("終了済みのイベントが見つかりません");
        if (automatic && (!eventSnapshot.data().endDate || eventDatePassed(eventSnapshot.data().endDate))) throw new Error("イベントの日付が変更されました");
        legacy = !automatic && completion.version !== 2;
        const current = await Promise.all(batch.map((item) => transaction.get(item.ref)));
        let updated = 0;
        if (!legacy) for (let i = 0; i < batch.length; i++) {
          const snapshot = current[i], product = snapshot.data();
          if (snapshot.exists() && product.createdBy === userName && product.edition === "existing" &&
              product.editionCompletionEvent === eventId && (!automatic || product.editionCompletionAutomatic === true)) {
            transaction.update(batch[i].ref, { edition: "new", editionCompletionEvent: null, editionCompletionAutomatic: null, updatedAt: serverTimestamp() });
            updated++;
          }
        }
        if (offset + 100 >= records.length && (!automatic || completion?.automatic)) {
          transaction.set(event, { completedBy: { [userName]: null } }, { merge: true });
        }
        return updated;
      });
    } catch (error) {
      if (offset > 0) throw new Error(`取消処理が途中で失敗しました。${total}件は新刊に戻っています。再実行してください。`, { cause: error });
      throw error;
    }
  }
  return { count: total, legacy };
}

export async function migratePlanDays(userName) {
  const plans = await getDocsFromServer(query(reference("plans"), where("userName", "==", userName)));
  for (const plan of plans.docs) {
    const data = plan.data();
    if (data.day != null) continue;
    await runTransaction(db, async (transaction) => {
      const current = await transaction.get(plan.ref);
      if (!current.exists() || current.data().userName !== userName || current.data().day != null) return;
      const value = current.data();
      const event = await transaction.get(doc(reference("events"), value.eventId));
      if (!event.exists() || event.data().deletedAt || event.data().eventType !== "multi") return;
      const entry = await transaction.get(doc(reference("eventCircles"), value.eventCircleId));
      if (!entry.exists() || entry.data().deletedAt || entry.data().createdBy !== userName ||
          entry.data().eventId !== value.eventId || entry.data().circleId !== value.circleId) return;
      const day = firstParticipationDay(entry.data());
      if (!day || day > event.data().dayCount) throw new Error("既存の購入予定の参加日を確認できません。サークルの配置を確認してください");
      transaction.update(plan.ref, { day });
    });
  }
}

export async function createPlan({ eventId, eventCircleId, circleId, productId, userName, price, newProduct, day = 0 }) {
  if (!Number.isInteger(day) || day < 0 || day > 10) throw new Error("参加日を確認してください");
  let product;
  if (newProduct) {
    product = doc(reference("products"));
    productId = product.id;
  }
  const id = [userName, eventId, eventCircleId, productId].map(encodeURIComponent).join("__");
  const legacy = doc(reference("plans"), id);
  const plan = day ? doc(reference("plans"), `${id}__day__${day}`) : legacy;
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(plan)).exists()) throw new Error("この商品は購入予定に登録済みです");
    if (day) {
      const legacyPlan = await transaction.get(legacy);
      if (legacyPlan.exists() && legacyPlan.data().day == null) {
        throw new Error("既存の購入予定の日付を確認するため、画面を再読み込みしてください");
      }
      if (legacyPlan.exists() && legacyPlan.data().day === day) throw new Error("この商品は購入予定に登録済みです");
      const event = await transaction.get(doc(reference("events"), eventId));
      const entry = await transaction.get(doc(reference("eventCircles"), eventCircleId));
      if (!event.exists() || event.data().deletedAt || event.data().eventType !== "multi" || day > event.data().dayCount ||
          !entry.exists() || entry.data().deletedAt || entry.data().createdBy !== userName ||
          entry.data().eventId !== eventId || entry.data().circleId !== circleId ||
          !getLocationPairs(entry.data().locationPairs, entry.data().locations).some((pair) => pair.day === day)) {
        throw new Error("参加日が変更されました。画面を確認してください");
      }
      transaction.update(doc(reference("eventCircles"), eventCircleId), { planRevision: (entry.data().planRevision || 0) + 1 });
    }
    if (product) transaction.set(product, { ...newProduct, circleId, createdBy: userName, createdAt: serverTimestamp() });
    transaction.set(plan, {
      eventId, eventCircleId, circleId, productId, userName, price, ...(day ? { day } : {}), status: "planned", createdAt: serverTimestamp()
    });
  });
}

export async function setPlanStatus(id, status) {
  await updateDoc(doc(reference("plans"), id), { status, updatedAt: serverTimestamp(), offlineOperationId: null });
}

export async function setEventCircleLocations(id, locations, priority, userName, locationPairs = [], menuImage) {
  if (!userName) throw new Error("登録者が確認できません");
  priority = parsePriority(priority);
  locationPairs = locationPairs.length ? locationPairs : locationPairsFromLocations(locations);
  locations = displayLocationPairs(locationPairs);
  const entry = doc(reference("eventCircles"), id);
  const before = await getDocFromServer(entry);
  const owner = before.exists() && userName === "ADMIN" ? before.data().createdBy || userName : userName;
  const plans = await getDocsFromServer(query(reference("plans"), where("userName", "==", owner)));
  const related = plans.docs.filter((plan) => plan.data().eventCircleId === id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(entry);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && userName !== "ADMIN")) {
      throw new Error("追加したユーザーまたはADMINのみ編集できます");
    }
    if (!before.exists() || (before.data().planRevision || 0) !== (snapshot.data().planRevision || 0)) {
      throw new Error("購入予定が変更されました。再度お試しください");
    }
    const currentPlans = await Promise.all(related.map((plan) => transaction.get(plan.ref)));
    if (currentPlans.some((plan) => {
      if (!plan.exists() || plan.data().eventCircleId !== id) return false;
      const day = plan.data().day ?? firstParticipationDay(snapshot.data());
      return Number.isInteger(day) && day > 0 && !locationPairs.some((pair) => pair.day === day);
    })) {
      throw new Error("購入予定がある参加日は削除できません。先にその日の購入予定を削除してください");
    }
    transaction.update(entry, { locations, locationPairs, priority, ...(menuImage === undefined ? {} : { menuImage }), updatedAt: serverTimestamp() });
  });
}

export async function removePlan(id, userName) {
  const plan = doc(reference("plans"), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(plan);
    if (!snapshot.exists() || snapshot.data().userName !== userName || snapshot.data().status !== "planned") {
      throw new Error("購入予定が変更されたため削除できませんでした");
    }
    transaction.delete(plan);
  });
}
