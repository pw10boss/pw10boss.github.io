import { compressAvatarImage } from "./avatar.mjs";

const $ = (id) => document.getElementById(id);
let account;
let report;
let usersReady = false;
let accountError = "";
let registerPending = false;
let avatarData = "";
let avatarProcessing = false;
let avatarFailed = false;
let avatarRequestId = 0;
let toastTimer;

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function closeAccount() {
  $("accountDialog").classList.remove("open");
}

function resetAdminPanel() {
  $("adminUsersPanel").style.display = "none";
  $("toggleAdminUsersBtn").setAttribute("aria-expanded", "false");
  $("toggleAdminUsersBtn").textContent = "＋ ユーザー一覧を表示";
}

function renderAvatar(target, user, size) {
  const element = document.createElement(user.avatar ? "img" : "span");
  element.className = size;
  if (user.avatar) {
    element.src = user.avatar;
    element.alt = user.name;
  } else {
    element.textContent = user.name.slice(0, 1) || "?";
    element.setAttribute("aria-hidden", "true");
  }
  target.replaceChildren(element);
}

function renderUsers() {
  const box = $("accountListBox");
  box.replaceChildren();
  if (!account || account.isGuestUser() || account.state.activeUserName !== account.MASTER_NAME) return;
  for (const user of account.state.users) {
    const card = document.createElement("div");
    const current = user.name === account.state.activeUserName;
    card.className = `user-select-card${current ? " active" : ""}`;
    const left = document.createElement("div");
    left.className = "user-select-left";
    const avatar = document.createElement("span");
    renderAvatar(avatar, user, "user-avatar-sm");
    const name = document.createElement("span");
    name.className = user.name === account.MASTER_NAME ? "user-name-text is-master" : "user-name-text";
    name.style.fontSize = "0.9rem";
    name.textContent = user.name;
    left.append(avatar, name);
    const actions = document.createElement("div");
    actions.className = "user-select-actions";
    if (current) {
      const currentLabel = document.createElement("span");
      currentLabel.textContent = "使用中";
      currentLabel.style.cssText = "font-size:0.76rem; font-weight:800; color:#b45309;";
      actions.append(currentLabel);
    } else if (user.name !== account.MASTER_NAME) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn-danger-ghost";
      button.textContent = "削除";
      button.addEventListener("click", async () => {
        if (!usersReady || account.isGuestUser() || account.state.activeUserName !== account.MASTER_NAME ||
            !account.state.users.some((item) => item.name === user.name)) return;
        if (!confirm(`アカウント「${user.name}」を削除しますか？`)) return;
        button.disabled = true;
        try {
          await account.deleteUserDoc(user.docId || user.name);
          account.state.users = account.state.users.filter((item) => item.name !== user.name);
          renderAccount();
          showToast(`アカウント「${user.name}」を削除しました`);
        } catch (error) {
          console.error(error);
          showToast("アカウントの削除に失敗しました");
          button.disabled = false;
        }
      });
      actions.append(button);
    }
    card.append(left, actions);
    box.append(card);
  }
}

function updateAvatarPreview() {
  const preview = $("avatarPreview");
  if (avatarData) {
    const image = document.createElement("img");
    image.src = avatarData;
    image.alt = "アイコン";
    preview.replaceChildren(image);
  } else {
    preview.textContent = $("newName").value.trim().slice(0, 1) || "?";
  }
}

function clearAvatar() {
  avatarRequestId++;
  avatarData = "";
  avatarProcessing = false;
  avatarFailed = false;
  $("newAvatar").value = "";
  $("clearAvatarBtn").hidden = true;
  updateAvatarPreview();
}

function renderAccount() {
  if (!account) {
    $("accountStatus").textContent = accountError || "アカウント情報を読み込み中です...";
    $("loginForm").hidden = true;
    $("registerForm").hidden = true;
    $("signedInActions").style.display = "none";
    $("adminUsersSection").style.display = "none";
    return;
  }
  const { state, isGuestUser } = account;
  const guest = isGuestUser();
  $("openBugReportsBtn").disabled = guest || !usersReady || !report;
  $("openBugReportsBtn").title = guest ? "ログインすると利用できます" : "Report";
  report?.refreshSession();
  const user = state.users.find((item) => item.name === state.activeUserName) || { name: state.activeUserName };
  renderAvatar($("openAccountBtn"), user, "user-avatar-sm");
  $("openAccountBtn").title = `${user.name}（アカウント切り替え・登録）`;
  $("openAccountBtn").setAttribute("aria-label", $("openAccountBtn").title);
  $("accountStatus").textContent = accountError || (usersReady
    ? guest ? "ゲストとして閲覧中です。記録やお気に入りにはログインしてください。" : `${state.activeUserName} でログイン中です。`
    : "アカウント情報を読み込み中です...");
  $("loginForm").hidden = !guest;
  $("registerForm").hidden = false;
  $("signedInActions").style.display = guest ? "none" : "block";
  const admin = !guest && state.activeUserName === account.MASTER_NAME;
  $("adminUsersSection").style.display = admin ? "block" : "none";
  if (!admin) resetAdminPanel();
  renderUsers();
  $("registerBtn").disabled = !usersReady || registerPending || avatarProcessing || avatarFailed;
  window.dispatchEvent(new CustomEvent("account-session-changed", {
    detail: { userName: state.activeUserName, ready: usersReady }
  }));
}

$("openAccountBtn").addEventListener("click", () => {
  $("loginForm").reset();
  $("registerForm").reset();
  clearAvatar();
  resetAdminPanel();
  $("accountMessage").textContent = "";
  renderAccount();
  $("accountDialog").classList.add("open");
});
$("closeAccountBtn").addEventListener("click", closeAccount);
$("closeLoginBtn").addEventListener("click", closeAccount);
$("closeRegisterBtn").addEventListener("click", closeAccount);
$("accountDialog").addEventListener("click", (event) => {
  if (event.target === $("accountDialog")) closeAccount();
});
$("toggleAdminUsersBtn").addEventListener("click", () => {
  if (!account || account.isGuestUser() || account.state.activeUserName !== account.MASTER_NAME) return;
  const open = $("adminUsersPanel").style.display !== "none";
  $("adminUsersPanel").style.display = open ? "none" : "block";
  $("toggleAdminUsersBtn").setAttribute("aria-expanded", String(!open));
  $("toggleAdminUsersBtn").textContent = open ? "＋ ユーザー一覧を表示" : "− ユーザー一覧を閉じる";
});
$("newName").addEventListener("input", updateAvatarPreview);
$("clearAvatarBtn").addEventListener("click", () => {
  clearAvatar();
  $("accountMessage").textContent = "";
  renderAccount();
});
$("newAvatar").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const requestId = ++avatarRequestId;
  avatarData = "";
  avatarProcessing = true;
  avatarFailed = false;
  $("clearAvatarBtn").hidden = false;
  $("accountMessage").textContent = "";
  updateAvatarPreview();
  renderAccount();
  try {
    const result = await compressAvatarImage(file);
    if (requestId !== avatarRequestId) return;
    avatarData = result;
    updateAvatarPreview();
  } catch (error) {
    if (requestId !== avatarRequestId) return;
    console.error(error);
    avatarFailed = true;
    $("accountMessage").textContent = "アイコン画像を読み込めませんでした。別の画像を選ぶか、消去してください。";
  } finally {
    if (requestId === avatarRequestId) {
      avatarProcessing = false;
      renderAccount();
    }
  }
});

$("logoutBtn").addEventListener("click", () => {
  account.setActiveUser(account.GUEST_NAME);
  $("accountMessage").textContent = "";
  closeAccount();
  renderAccount();
  showToast("ゲストに切り替えました");
});

for (const id of ["loginPassword", "newPassword"]) {
  $(id).addEventListener("input", () => {
    $(id).value = $(id).value.replace(/\D/g, "").slice(0, 4);
  });
}

$("loginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!usersReady || !account) {
    showToast("アカウント情報を読み込み中です。少し待ってからお試しください");
    return;
  }
  const name = $("loginName").value.trim();
  const password = $("loginPassword").value;
  const user = account.findUserByName(account.state.users, name, account.normalizeAccountName);
  if (!name || !/^\d{4}$/.test(password) || !user || password !== user.password) {
    showToast("ユーザー名またはパスワードが正しくありません");
    return;
  }
  account.setActiveUser(user.name);
  $("loginForm").reset();
  $("accountMessage").textContent = "";
  closeAccount();
  renderAccount();
  showToast(`${user.name} でログインしました`);
});

$("registerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!usersReady || !account || registerPending || avatarProcessing || avatarFailed) return;
  const name = $("newName").value.trim();
  const password = $("newPassword").value;
  if (!account.isValidNewUsername(name)) {
    showToast("ユーザー名は半角英数字のみ使用できます");
    $("newName").focus();
    return;
  }
  if (!/^\d{4}$/.test(password)) {
    showToast("パスワードは4桁の数字で入力してください");
    $("newPassword").focus();
    return;
  }
  if (account.findUserByName(account.state.users, name, account.normalizeAccountName)) {
    showToast("そのユーザー名はすでに使われています");
    $("newName").focus();
    return;
  }
  const normalizedName = account.normalizeAccountName(name);
  registerPending = true;
  $("accountMessage").textContent = "";
  renderAccount();
  try {
    await account.createUserDoc(`user_${encodeURIComponent(normalizedName.toLowerCase())}`, {
      name: normalizedName,
      password,
      avatar: avatarData,
      isMaster: false,
      order: account.state.users.length + 10,
      updatedAt: Date.now()
    });
    account.setActiveUser(normalizedName);
    $("registerForm").reset();
    clearAvatar();
    closeAccount();
    showToast(`${normalizedName} でログインしました`);
  } catch (error) {
    console.error(error);
    showToast(error?.code === "username-already-exists"
      ? "そのユーザー名はすでに使われています"
      : "アカウントの保存に失敗しました");
  } finally {
    registerPending = false;
    renderAccount();
  }
});

async function initializeAccounts() {
  try {
    const [stateModule, firebaseModule, reportModule] = await Promise.all([
      import("./account-state.mjs?v=0.3.0"),
      import("./firebase.mjs?v=0.3.2"),
      import("../shared/report.mjs?v=0.4.0")
    ]);
    account = { ...stateModule, ...firebaseModule };
    report = reportModule.initReport({
      appId: document.documentElement.dataset.appId || "home",
      appVersion: document.documentElement.dataset.appVersion || "v0.4.0",
      getUser: () => account.state.activeUserName,
      isGuest: () => account.isGuestUser() || !usersReady,
      isAdmin: () => usersReady && account.state.activeUserName === account.MASTER_NAME,
      create: account.createBugReport,
      setStatus: account.setBugReportStatus,
      open: () => $("bugReportsModal").classList.add("open"),
      close: () => $("bugReportsModal").classList.remove("open"),
      notify: (message) => { $("reportMessage").textContent = message; },
      sync: () => {}
    });
    $("openBugReportsBtn").addEventListener("click", () => {
      $("reportMessage").textContent = "";
      report.open();
    });
    $("closeBugReportsBtn").addEventListener("click", () => $("bugReportsModal").classList.remove("open"));
    $("bugReportsModal").addEventListener("click", (event) => {
      if (event.target === $("bugReportsModal")) $("bugReportsModal").classList.remove("open");
    });
    account.subscribeBugReports((reports) => report.setReports(reports), (error) => {
      console.error(error);
      $("reportLoadError").textContent = "報告一覧を取得できませんでした。再読み込みしてください。";
    });
    account.state.activeUserName = account.loadActiveUserName();
    window.addEventListener("storage", (event) => {
      if (event.key !== account.ACTIVE_USER_STORAGE_KEY && event.key !== null) return;
      account.state.activeUserName = account.loadActiveUserName();
      renderAccount();
    });
    account.subscribeUsers({
      normalizeAccountName: account.normalizeAccountName,
      normalizePassword: account.normalizePassword,
      getDefaultUsers: account.getDefaultUsers,
      getActiveUserName: () => account.state.activeUserName,
      setActiveUserName: account.setActiveUser,
      MASTER_NAME: account.MASTER_NAME,
      DEFAULT_MASTER_PASSWORD: account.DEFAULT_MASTER_PASSWORD,
      TEST_USER_NAME: account.TEST_USER_NAME,
      DEFAULT_TEST_PASSWORD: account.DEFAULT_TEST_PASSWORD,
      GUEST_NAME: account.GUEST_NAME,
      setSyncState: (message) => {
        if (message === "同期エラー") {
          usersReady = false;
          accountError = "アカウント情報を取得できませんでした。再読み込みしてください。";
          renderAccount();
        }
      },
      onUsersUpdated: (users) => {
        account.state.users = users;
        usersReady = true;
        accountError = "";
        renderAccount();
      }
    });
    renderAccount();
  } catch (error) {
    console.error(error);
    accountError = "アカウント機能を読み込めませんでした。再読み込みしてください。";
    renderAccount();
  }
}

renderAccount();
initializeAccounts();
