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
    $("logoutBtn").hidden = true;
    return;
  }
  const { state, isGuestUser } = account;
  const guest = isGuestUser();
  $("openBugReportsBtn").disabled = guest || !usersReady || !report;
  $("openBugReportsBtn").title = guest ? "ログインすると利用できます" : "Report";
  report?.refreshSession();
  $("openAccountBtn").textContent = guest ? "ゲスト" : state.activeUserName;
  $("accountStatus").textContent = accountError || (usersReady
    ? guest ? "ゲストとして利用中です。" : `${state.activeUserName} でログイン中です。`
    : "アカウント情報を読み込み中です...");
  $("loginForm").hidden = !guest || !usersReady;
  $("registerForm").hidden = !guest || !usersReady;
  $("logoutBtn").hidden = guest;
  $("registerBtn").disabled = registerPending || avatarProcessing || avatarFailed;
}

$("openAccountBtn").addEventListener("click", () => {
  $("accountMessage").textContent = avatarFailed
    ? "アイコン画像を読み込めませんでした。別の画像を選ぶか、消去してください。"
    : "";
  renderAccount();
  $("accountDialog").showModal();
});
$("closeAccountBtn").addEventListener("click", () => $("accountDialog").close());
$("closeRegisterBtn").addEventListener("click", () => $("accountDialog").close());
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
  renderAccount();
});

for (const id of ["loginPassword", "newPassword"]) {
  $(id).addEventListener("input", () => {
    $(id).value = $(id).value.replace(/\D/g, "").slice(0, 4);
  });
}

$("loginForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!usersReady || !account) return;
  const name = $("loginName").value.trim();
  const password = $("loginPassword").value;
  const user = account.findUserByName(account.state.users, name, account.normalizeAccountName);
  if (!name || !/^\d{4}$/.test(password) || !user || password !== user.password) {
    $("accountMessage").textContent = "ユーザー名またはパスワードが正しくありません";
    return;
  }
  account.setActiveUser(user.name);
  $("loginForm").reset();
  $("accountMessage").textContent = "";
  renderAccount();
});

$("registerForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!usersReady || !account || registerPending || avatarProcessing || avatarFailed) return;
  const name = $("newName").value.trim();
  const password = $("newPassword").value;
  if (!account.isValidNewUsername(name) || !/^\d{4}$/.test(password)) {
    $("accountMessage").textContent = "ユーザー名は半角英数字、パスワードは数字4桁で入力してください";
    return;
  }
  if (account.findUserByName(account.state.users, name, account.normalizeAccountName)) {
    $("accountMessage").textContent = "そのユーザー名はすでに使われています";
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
  } catch (error) {
    console.error(error);
    $("accountMessage").textContent = error?.code === "username-already-exists"
      ? "そのユーザー名はすでに使われています"
      : "アカウントの保存に失敗しました";
  } finally {
    registerPending = false;
    renderAccount();
  }
});

async function initializeAccounts() {
  try {
    const [stateModule, firebaseModule, reportModule] = await Promise.all([
      import("./account-state.mjs?v=0.3.0"),
      import("./firebase.mjs?v=0.3.0"),
      import("../shared/report.mjs?v=0.3.0")
    ]);
    account = { ...stateModule, ...firebaseModule };
    report = reportModule.initReport({
      appId: "home", appVersion: "v0.3.0",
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
