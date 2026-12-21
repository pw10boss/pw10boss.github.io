const $ = (id) => document.getElementById(id);
let account;
let usersReady = false;
let accountError = "";
let registerPending = false;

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
  $("openAccountBtn").textContent = guest ? "ゲスト" : state.activeUserName;
  $("accountStatus").textContent = accountError || (usersReady
    ? guest ? "ゲストとして利用中です。" : `${state.activeUserName} でログイン中です。`
    : "アカウント情報を読み込み中です...");
  $("loginForm").hidden = !guest || !usersReady;
  $("registerForm").hidden = !guest || !usersReady;
  $("logoutBtn").hidden = guest;
  $("registerBtn").disabled = registerPending;
}

$("openAccountBtn").addEventListener("click", () => {
  $("accountMessage").textContent = "";
  renderAccount();
  $("accountDialog").showModal();
});
$("closeAccountBtn").addEventListener("click", () => $("accountDialog").close());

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
  if (!usersReady || !account || registerPending) return;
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
      avatar: "",
      isMaster: false,
      order: account.state.users.length + 10,
      updatedAt: Date.now()
    });
    account.setActiveUser(normalizedName);
    $("registerForm").reset();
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
    const [stateModule, firebaseModule, helpers] = await Promise.all([
      import("/ramen-log/js/state.js?v=1.5.2"),
      import("/ramen-log/js/firebase.js?v=1.5.2"),
      import("/ramen-log/js/account-helpers.mjs")
    ]);
    account = { ...stateModule, ...firebaseModule, ...helpers };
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
