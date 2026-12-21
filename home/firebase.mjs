import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getFirestore, collection, addDoc, doc, onSnapshot, runTransaction,
  serverTimestamp, updateDoc, deleteDoc
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";

const app = initializeApp({
  apiKey: "AIzaSyDzs2Lrcsfzsn-lWa6vBMGjOOfbxSdLX-w",
  authDomain: "ramen-log-sync.firebaseapp.com",
  projectId: "ramen-log-sync",
  storageBucket: "ramen-log-sync.firebasestorage.app",
  messagingSenderId: "314024116439",
  appId: "1:314024116439:web:c40cec24d4cf535ab0f092"
});
export const db = getFirestore(app);

export function subscribeUsers(options) {
  let loaded = false;
  return onSnapshot(collection(db, "ramen_users"), (snapshot) => {
    let users;
    if (snapshot.empty && !loaded) {
      users = options.getDefaultUsers();
    } else {
      const byName = new Map();
      for (const item of snapshot.docs) {
        const data = item.data();
        const name = options.normalizeAccountName(data?.name || item.id.replace(/^user_/, ""));
        const isMaster = name === options.MASTER_NAME;
        const fallback = isMaster ? options.DEFAULT_MASTER_PASSWORD
          : name === options.TEST_USER_NAME ? options.DEFAULT_TEST_PASSWORD : "0000";
        const user = {
          docId: item.id, name, password: options.normalizePassword(data?.password ?? data?.pin, fallback),
          avatar: data?.avatar || "", isMaster, order: typeof data?.order === "number" ? data.order : 99
        };
        if (!byName.has(name) || isMaster) byName.set(name, user);
      }
      if (!byName.has(options.MASTER_NAME)) {
        byName.set(options.MASTER_NAME, {
          docId: `user_${encodeURIComponent(options.MASTER_NAME)}`, name: options.MASTER_NAME,
          password: options.DEFAULT_MASTER_PASSWORD, avatar: "", isMaster: true, order: 1
        });
      }
      users = [...byName.values()].sort((a, b) =>
        Number(b.isMaster) - Number(a.isMaster) || a.order - b.order || a.name.localeCompare(b.name, "ja"));
    }
    loaded = true;
    const active = options.normalizeAccountName(options.getActiveUserName());
    if (active !== options.GUEST_NAME && !users.some((user) => user.name === active)) {
      options.setActiveUserName(options.GUEST_NAME);
    }
    options.setSyncState("Firestore同期済み", false);
    options.onUsersUpdated(users);
  }, (error) => {
    console.error(error);
    options.setSyncState("同期エラー", true);
  });
}

export async function createUserDoc(id, payload) {
  const reference = doc(db, "ramen_users", id);
  await runTransaction(db, async (transaction) => {
    if ((await transaction.get(reference)).exists()) {
      const error = new Error("Username already exists");
      error.code = "username-already-exists";
      throw error;
    }
    transaction.set(reference, payload);
  });
}

export async function deleteUserDoc(id) {
  await deleteDoc(doc(db, "ramen_users", id));
}

export function subscribeBugReports(onUpdate, onError) {
  return onSnapshot(collection(db, "ramen_bug_reports"), (snapshot) => {
    onUpdate(snapshot.docs.map((item) => {
      const data = item.data();
      return { id: item.id, ...data, reportedAt: data.reportedAt?.toMillis?.() || 0 };
    }));
  }, onError);
}

export async function createBugReport(payload) {
  await addDoc(collection(db, "ramen_bug_reports"), {
    ...payload, status: "new", reportedAt: serverTimestamp()
  });
}

export async function setBugReportStatus(id, status) {
  await updateDoc(doc(db, "ramen_bug_reports", id), { status });
}
