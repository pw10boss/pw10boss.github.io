import {
  collection, doc, onSnapshot, addDoc, updateDoc, runTransaction, serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { db } from "/home/firebase.mjs?v=0.3.2";

const collections = {
  events: "comike_events",
  circles: "comike_circles",
  products: "comike_products",
  eventCircles: "comike_event_circles",
  plans: "comike_purchase_plans"
};
const reference = (type) => collection(db, collections[type]);

export function subscribe(type, userName, onUpdate, onError) {
  if (!["events", "circles", "products", "eventCircles"].includes(type)) throw new Error("データの種類を確認してください");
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

export async function create(type, data, userName) {
  const owner = ["events", "circles", "products"].includes(type);
  if (owner && !userName) throw new Error("登録者が確認できません");
  await addDoc(reference(type), {
    ...data,
    ...(owner ? { createdBy: userName } : {}),
    createdAt: serverTimestamp()
  });
}

export async function update(type, id, data, userName) {
  if (!["circles", "products"].includes(type)) throw new Error("このデータは編集できません");
  const item = doc(reference(type), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(item);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && userName !== "ADMIN")) {
      throw new Error("自分が登録したデータ、またはADMINのみ編集できます");
    }
    transaction.update(item, { ...data, updatedAt: serverTimestamp() });
  });
}

export async function remove(type, id, userName) {
  if (!["events", "circles", "products"].includes(type) || !userName) throw new Error("削除できません");
  const item = doc(reference(type), id);
  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(item);
    if (!snapshot.exists() || snapshot.data().deletedAt ||
        (snapshot.data().createdBy !== userName && userName !== "ADMIN")) {
      throw new Error("自分が登録したデータ、またはADMINのみ削除できます");
    }
    transaction.update(item, { deletedAt: serverTimestamp() });
  });
}

export async function createEventCircle(eventId, circleId, locations, newCircle, userName, mergeLocations = false) {
  if (!userName) throw new Error("登録者が確認できません");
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
      const previous = snapshot.data().locations || [];
      const combined = [...new Set([...previous, ...locations])];
      if (combined.length === previous.length) throw new Error("この参加日・配置は登録済みです");
      transaction.update(eventCircle, { locations: combined, updatedAt: serverTimestamp() });
      return;
    }
    if (newRef) transaction.set(newRef, { ...newCircle, createdBy: userName, createdAt: serverTimestamp() });
    const entry = {
      eventId, circleId, locations, createdBy: userName, deletedAt: null, updatedAt: serverTimestamp()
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

export async function createPlan({ eventId, eventCircleId, circleId, productId, userName, price, newProduct }) {
  let product;
  if (newProduct) {
    product = doc(reference("products"));
    productId = product.id;
  }
  const id = [userName, eventId, eventCircleId, productId].map(encodeURIComponent).join("__");
  const plan = doc(reference("plans"), id);
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(plan)).exists()) throw new Error("この商品は購入予定に登録済みです");
    if (product) transaction.set(product, { ...newProduct, circleId, createdBy: userName, createdAt: serverTimestamp() });
    transaction.set(plan, {
      eventId, eventCircleId, circleId, productId, userName, price, status: "planned", createdAt: serverTimestamp()
    });
  });
}

export async function setPlanStatus(id, status) {
  await updateDoc(doc(reference("plans"), id), { status, updatedAt: serverTimestamp() });
}

export async function setEventCircleLocations(id, locations) {
  await updateDoc(doc(reference("eventCircles"), id), { locations });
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
