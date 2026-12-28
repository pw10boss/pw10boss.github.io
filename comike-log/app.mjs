import { calculateBudget, compareEventCircles, compareEventDates, compareNames, compareNewFirst, defaultEventDay, displayLocationPairs, editionLabel, escapeHtml as esc, eventDatePassed, eventDates, eventOfflineData, formatLocationPairs, formatOfflineNote, getLocationPairs, locationsForDay, nameIncludes, parseEdition, parseLocations, parsePrice, parsePriority, plansComplete, productHistory, sameCircleIdentity, safeExternalUrl, yen, DENOMINATIONS } from "./model.mjs?v=0.1.54";
import { compressAvatarImage } from "/home/avatar.mjs?v=0.3.0";
import { compressMemoImage } from "./memo-image.mjs?v=0.1.21";
import * as offline from "./offline.mjs?v=0.1.47";

const $ = (id) => document.getElementById(id);
const removeIcon = '<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" /></svg>';
const addIcon = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>';
const data = { events: [], circles: [], products: [], eventCircles: [], plans: [], memos: [] };
const collapsedPlans = new Set();
let store;
let offlineMode = false;
let offlineBusy = false;
let noteExportUser = "";
let offlinePending = 0;
let availableOfflineUser = "";
const offlineUserKey = "comike_offline_user_v1";
const activeUserKey = "ramen_log_active_user_v2";
let session = { userName: "ゲスト", ready: false };
let activeEvent = "";
let activeCircle = "";
let activeDay = 0;
let activeLocation = "";
let activeTab = "events";
let planCircle = "";
let planDay = 0;
let editingCircle = "";
let editingEvent = "";
let editingCircleRecord = "";
let editingProductRecord = "";
let editingMemoRecord = "";
let selectedEventCircle = "";
let unsubscribePlans;
let plansUser = "";
let plansGeneration = 0;
let plansRetryTimer;
let plansMigrationFailed = false;
let plansReady = false;
let storeReady = false;
let automaticRunning = false;
let automaticTimer;
let automaticPending = false;
let personalUser = "";
let personalGeneration = 0;
const personalSubscriptions = [];
const loaded = new Set();
const failures = new Map();
const types = ["events", "circles", "products", "eventCircles"];
const personalTypes = ["circles", "products", "eventCircles", "memos"];
const memoImage = { data: "", processing: false, failed: false, requestId: 0 };
const menuImage = { data: "", processing: false, failed: false, requestId: 0 };
const avatarStates = {
  circle: { data: "", processing: false, failed: false, requestId: 0 },
  eventCircle: { data: "", processing: false, failed: false, requestId: 0 }
};

function isSignedIn() {
  return session.ready && session.userName !== "ゲスト";
}

function isAdmin() {
  return isSignedIn() && session.userName === "ADMIN";
}

function canManage(item) {
  return isSignedIn() && (isAdmin() || item.createdBy === session.userName);
}

function assertUniqueCircle(circle, ignoreId = "") {
  const duplicate = data.circles.some((item) =>
    !item.deletedAt && item.id !== ignoreId && sameCircleIdentity(item, circle));
  if (duplicate) throw new Error("同じサークル名と作者名のサークルがすでに登録されています");
}

function notify(message) {
  const toast = $("toast");
  if (!toast) { $("appError").textContent = message; return; }
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => toast.classList.remove("show"), 2800);
}

function showError(key, message, error) {
  if (error) console.error(error);
  failures.set(key, message);
  $("appError").textContent = [...failures.values()].join(" ");
}

function clearError(key) {
  failures.delete(key);
  $("appError").textContent = [...failures.values()].join(" ");
}

function modal(id, open = true) {
  $(id).classList.toggle("open", open);
  if (id === "offlineNoteModal" && !open) {
    noteExportUser = "";
    $("offlineNoteText").value = "";
  }
}

function circleName(id) {
  return data.circles.find((circle) => circle.id === id)?.name || "不明なサークル";
}

function productById(id) {
  return data.products.find((product) => product.id === id);
}

function editionBadge(product) {
  const label = editionLabel(product?.edition);
  return label ? `<span class="edition-badge edition-${product.edition === "new" ? "new" : "existing"}">${label}</span> ` : "";
}

function planEventName(plan) {
  const event = data.events.find((item) => item.id === plan.eventId);
  return `${event?.name || "不明なイベント"}${event?.eventType === "multi" && plan.day ? ` ${plan.day}日目` : ""}`;
}

function ownPlans() {
  return isSignedIn() && plansReady ? data.plans : [];
}

function applyOfflineSnapshot(snapshot) {
  Object.assign(data, offline.decodeData(snapshot.data));
  offlinePending = Object.keys(snapshot.pending).length;
}

function authorHtml(circle) {
  const author = circle?.author?.trim() || "";
  const url = safeExternalUrl(circle?.xUrl);
  const name = esc(author || "未登録");
  if (!url) return `作者: ${name}`;
  const link = `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(author || "作者")}のXを開く">${author ? name : "X"} ↗</a>`;
  return author ? `作者: ${link}` : `作者: ${name} · ${link}`;
}

function addressLink(value) {
  return value ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(value)}" target="_blank" rel="noopener noreferrer">${esc(value)} ↗</a>` : "住所未登録";
}

function circleAvatarHtml(circle, className = "circle-avatar-image") {
  const initial = esc((circle?.name || "?").slice(0, 1));
  return circle?.avatar
    ? `<img class="${className}" src="${esc(circle.avatar)}" alt="${esc(circle.name || "サークル")}" />`
    : `<span class="${className}" aria-hidden="true">${initial}</span>`;
}

function historyText(productId) {
  const history = ownPlans().filter((plan) => plan.productId === productId && ["bought", "soldout"].includes(plan.status));
  if (!history.length) return "";
  return history.map((plan) => `${plan.status === "bought" ? "購入済み" : "完売"}: ${planEventName(plan)}`).join(" / ");
}

function historyHtml(productId) {
  const labels = { bought: "購入済み", soldout: "完売", planned: "未購入" };
  return productHistory(ownPlans(), productId).map((plan) =>
    `<p class="product-history history-${plan.status}">${labels[plan.status]}: ${esc(planEventName(plan))}</p>`).join("");
}

function wasPurchased(productId) {
  return ownPlans().some((plan) => plan.productId === productId && plan.status === "bought");
}

function setDisabled() {
  const disabled = !isSignedIn() || !storeReady || !types.every((type) => loaded.has(type));
  document.querySelectorAll(".requires-login").forEach((button) => {
    button.disabled = disabled || offlineBusy || (offlineMode && !button.dataset.planStatus);
  });
  document.querySelectorAll(".requires-memo").forEach((button) => { button.disabled = disabled || offlineBusy || offlineMode || !loaded.has("memos"); });
  document.querySelectorAll("[data-offline-save]").forEach((button) => {
    button.disabled = offlineBusy || offlineMode || disabled || !plansReady || !loaded.has("memos") || failures.size > 0 ||
      !activeEvent || !data.events.some((event) => event.id === activeEvent && !event.deletedAt);
  });
  document.querySelectorAll("[data-offline-toggle]").forEach((input) => {
    input.checked = offlineMode;
    input.disabled = offlineBusy || (!offlineMode && !availableOfflineUser);
  });
  if (offlineMode) {
    $("openAccountBtn").disabled = true;
    $("openBugReportsBtn").disabled = true;
  }
  const syncing = !types.every((type) => loaded.has(type)) || (isSignedIn() && !plansReady);
  const status = offlineMode ? `オフライン${offlinePending ? `（未同期${offlinePending}件）` : ""}` : failures.size ? "同期エラー" : !types.every((type) => loaded.has(type))
    ? "データを読み込み中です..." : isSignedIn() && !plansReady ? "購入予定を読み込み中です..." : "Firestore同期済み";
  if ($("syncStatus").textContent !== status) $("syncStatus").textContent = status;
  $("syncSwitch").classList.toggle("syncing", !offlineMode && !failures.size && syncing);
  $("syncSwitch").classList.toggle("sync-error", !offlineMode && Boolean(failures.size));
  $("syncSwitch").classList.toggle("offline", offlineMode);
}

function renderCircleList() {
  const circleSearch = $("circleListSearch").value.trim();
  const activeCircles = data.circles.filter((circle) => !circle.deletedAt &&
    (!circleSearch || nameIncludes(circle.name, circleSearch) || nameIncludes(circle.author, circleSearch))).sort(compareNames);
  $("circlesList").innerHTML = activeCircles.length ? activeCircles.map((circle) => `
    <article class="card"><div class="circle-card-head"><button type="button" class="circle-avatar-button" data-circle="${esc(circle.id)}" aria-label="${esc(circle.name)}の同人誌を表示">${circleAvatarHtml(circle, "circle-avatar-image")}</button><div class="circle-card-details"><h2><button type="button" class="event-title" data-circle="${esc(circle.id)}">${esc(circle.name)}</button></h2><p class="muted">${authorHtml(circle)}</p></div></div>
      ${canManage(circle) ? `<div class="card-actions"><button type="button" class="btn-secondary requires-login" data-edit-circle="${esc(circle.id)}">編集</button>
      ${(isAdmin() || circle.createdBy === session.userName) ? `<button type="button" class="btn-danger-ghost requires-login" data-remove-circle="${esc(circle.id)}">削除</button>` : ""}</div>` : ""}
    </article>`).join("")
    : `<p class="muted">${circleSearch ? "該当するサークルはありません。" : "サークルはまだ登録されていません。"}</p>`;
}

function render() {
  if (activeEvent && data.events.some((event) => event.id === activeEvent && event.deletedAt)) {
    activeEvent = "";
    activeDay = 0;
    activeLocation = "";
    for (const id of ["eventCircleModal", "planModal", "budgetModal"]) modal(id, false);
    notify("イベントは一覧から削除されました");
  }
  if (activeCircle && data.circles.some((circle) => circle.id === activeCircle && circle.deletedAt)) {
    activeCircle = "";
    modal("productModal", false);
    notify("サークルは一覧から削除されました");
  }
  setDisabled();
  $("eventsView").hidden = activeTab !== "events" || Boolean(activeEvent);
  $("circlesView").hidden = activeTab !== "circles" || Boolean(activeCircle);
  $("productsView").hidden = activeTab !== "circles" || !activeCircle;
  $("memosView").hidden = activeTab !== "memos";
  $("eventView").hidden = !activeEvent;
  const view = activeEvent ? "eventView" : activeTab === "circles" ? (activeCircle ? "productsView" : "circlesView")
    : activeTab === "memos" ? "memosView" : "eventsView";
  const heading = $(view).querySelector?.(".section-heading");
  if (heading) {
    if ($("offlineControls").parentElement !== heading) heading.append($("offlineControls"));
    $("offlineControls").hidden = false;
  }
  document.querySelectorAll("[data-tab]").forEach((button) => button.classList.toggle("active", button.dataset.tab === activeTab));
  const selectedEvent = data.events.find((event) => event.id === activeEvent);
  const showBudget = Boolean(activeEvent) && isSignedIn() && plansReady &&
    (selectedEvent?.eventType !== "multi" || activeDay > 0);
  $("budgetBar").hidden = !showBudget;
  document.body.classList.toggle("event-open", showBudget);

  const activeEvents = data.events.filter((event) => !event.deletedAt).sort(compareEventDates);
  $("eventsList").innerHTML = activeEvents.length ? activeEvents.map((event) => `
    <article class="card event-card${eventDatePassed(event.endDate) || (!event.endDate && isSignedIn() && event.completedBy?.[session.userName]) ? " event-ended" : ""}">
      ${canManage(event) ? `<button type="button" class="event-circle-remove requires-login" data-remove-event="${esc(event.id)}" aria-label="${esc(event.name)}を削除" title="イベントを削除">${removeIcon}</button>` : ""}
      <h2><button type="button" class="event-title" data-event="${esc(event.id)}">${esc(event.name)}</button></h2><p class="event-list-address">${addressLink(event.address)}</p>
      <p class="muted">${event.startDate ? esc(event.startDate + (event.endDate && event.endDate !== event.startDate ? ` 〜 ${event.endDate}` : "")) : "開催日未設定"}${isSignedIn() && event.completedBy?.[session.userName] ? " · 終了処理済み" : ""}</p>
      <div class="card-actions"><button type="button" class="btn-secondary" data-event="${esc(event.id)}">サークル一覧</button>${canManage(event) ? `<button type="button" class="btn-secondary requires-login" data-edit-event="${esc(event.id)}">編集</button>` : ""}</div>
    </article>`).join("")
    : '<p class="muted">イベントはまだ登録されていません。</p>';
  renderCircleList();
  const activeProducts = data.products.filter((product) =>
    !product.deletedAt && product.circleId === activeCircle).sort(compareNewFirst);
  $("productsTitle").textContent = `${circleName(activeCircle)}の同人誌`;
  $("productsList").innerHTML = activeProducts.length ? activeProducts.map((product) => `
    <article class="card"><h2>${editionBadge(product)}${esc(product.name)}</h2><p>${esc(circleName(product.circleId))} · ${esc(product.type)} · ${yen(product.price)}</p>
    ${historyHtml(product.id)}
    ${canManage(product) ? `<div class="card-actions"><button type="button" class="btn-secondary requires-login" data-edit-product="${esc(product.id)}">編集</button>
    ${(isAdmin() || product.createdBy === session.userName) ? `<button type="button" class="btn-danger-ghost requires-login" data-remove-product="${esc(product.id)}">削除</button>` : ""}</div>` : ""}
    </article>`).join("")
    : '<p class="muted">商品はまだ登録されていません。</p>';
  const memos = [...data.memos].sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  $("memosList").innerHTML = memos.length ? memos.map((memo) => `
    <article class="card">
      ${memo.text ? `<p class="memo-text">${esc(memo.text)}</p>` : ""}
      ${memo.image ? `<img class="memo-image" src="${esc(memo.image)}" alt="メモの写真" />` : ""}
      <div class="card-actions"><button type="button" class="btn-secondary requires-login requires-memo" data-edit-memo="${esc(memo.id)}">編集</button><button type="button" class="btn-danger-ghost requires-login requires-memo" data-remove-memo="${esc(memo.id)}">削除</button></div>
    </article>`).join("") : `<p class="muted">${offlineMode ? "端末の保存データにメモはありません。" : "メモはまだありません。"}</p>`;
  setDisabled();
  if (!activeEvent) return;
  const event = data.events.find((item) => item.id === activeEvent);
  if (!event) {
    $("eventTitle").textContent = "イベントを読み込み中...";
    $("eventCirclesList").innerHTML = "";
    return;
  }
  $("eventTitle").textContent = event.name;
  $("eventAddress").innerHTML = addressLink(event.address);
  const multiDay = event.eventType === "multi";
  $("eventDays").hidden = !multiDay;
  $("eventDays").innerHTML = multiDay
    ? Array.from({ length: event.dayCount }, (_, index) =>
      `<button type="button" class="btn-secondary" data-event-day="${index + 1}" aria-pressed="${activeDay === index + 1}">${index + 1}日目</button>`).join("")
    : "";
  $("selectedEventDay").hidden = !multiDay || !activeDay;
  $("selectedEventDay").textContent = activeDay ? `${activeDay}日目のサークル` : "";
  $("eventCirclesList").hidden = multiDay && !activeDay;
  const eventCircles = data.eventCircles.filter((item) => item.eventId === activeEvent && !item.deletedAt &&
    data.circles.some((circle) => circle.id === item.circleId)).map((item) => {
    const pairs = getLocationPairs(item.locationPairs, item.locations);
    return { ...item, pairs, locations: displayLocationPairs(pairs) };
  });
  const activeEventCircleIds = new Set(eventCircles.map((item) => item.id));
  const selectedPlans = ownPlans().filter((item) => item.eventId === activeEvent &&
    (!multiDay || item.day === activeDay));
  const plans = selectedPlans.filter((item) =>
    activeEventCircleIds.has(item.eventCircleId) && productById(item.productId));
  const budget = calculateBudget(plans);
  $("remainingAmount").textContent = yen(budget.remaining);
  $("totalAmount").textContent = yen(budget.total);
  $("budgetDetail").innerHTML = `<p>予定合計: <strong>${yen(budget.total)}</strong> / 残り: <strong>${yen(budget.remaining)}</strong></p>` +
    DENOMINATIONS.filter((value) => budget.denominations[value]).map((value) =>
      `<div class="money-row"><span>${yen(value)}</span><strong>${budget.denominations[value]} 枚</strong></div>`).join("") +
    (budget.total === 0 ? '<p class="muted">用意する金額はありません。</p>' : "");
  const dayCircles = multiDay
    ? eventCircles.filter((entry) => locationsForDay(entry.locations, activeDay).length)
    : eventCircles;
  const location1s = (entry) => entry.pairs.filter((pair) => !multiDay || pair.day === activeDay)
    .map((pair) => pair.location1).filter(Boolean);
  const locationOptions = [...new Set(dayCircles.flatMap(location1s))].sort((a, b) => compareNames({ name: a }, { name: b }));
  if (!locationOptions.includes(activeLocation)) activeLocation = "";
  const locationFilter = $("eventLocationFilter");
  locationFilter.hidden = multiDay && !activeDay;
  locationFilter.innerHTML = option("", "すべて") + locationOptions.map((location) => option(location, location)).join("");
  locationFilter.value = activeLocation;
  const visibleCircles = activeLocation ? dayCircles.filter((entry) => location1s(entry).includes(activeLocation)) : dayCircles;
  const circlesById = new Map(data.circles.map((circle) => [circle.id, circle]));
  const plansByCircle = new Map();
  for (const plan of selectedPlans) {
    if (!plansByCircle.has(plan.eventCircleId)) plansByCircle.set(plan.eventCircleId, []);
    plansByCircle.get(plan.eventCircleId).push(plan);
  }
  const isComplete = (entry) => plansComplete(plansByCircle.get(entry.id) || []);
  visibleCircles.sort((a, b) => Number(isComplete(a)) - Number(isComplete(b)) ||
    compareEventCircles(a, b, circlesById, multiDay ? activeDay : 0));
  $("eventCirclesList").innerHTML = visibleCircles.length ? visibleCircles.map((entry) => {
    const circle = circlesById.get(entry.circleId);
    const circlePlans = plans.filter((item) => item.eventCircleId === entry.id)
      .sort((first, second) => compareNewFirst(productById(first.productId), productById(second.productId)));
    const summary = isSignedIn() && plansReady
      ? `${circlePlans.length}件：合計${calculateBudget(circlePlans).total.toLocaleString("ja-JP")}円`
      : "購入予定";
    const expanded = !collapsedPlans.has(entry.id);
    return `<article class="card event-circle-card">
      ${isSignedIn() && (isAdmin() || entry.createdBy === session.userName) ? `<button type="button" class="event-circle-remove requires-login" data-remove-event-circle="${esc(entry.id)}" aria-label="イベントから削除" title="イベントから削除">${removeIcon}</button>` : ""}
      <button type="button" class="event-circle-locations requires-login" data-edit-locations="${esc(entry.id)}" aria-label="${esc(circle?.name || "サークル")}の配置・優先度・お品書きを編集" title="配置・優先度・お品書きを編集">${(multiDay ? locationsForDay(entry.locations, activeDay) : (entry.locations || [])).map((location) => `<span class="tag">${esc(location)}</span>`).join("") || '<span class="tag">配置未登録</span>'}${Number.isSafeInteger(entry.priority) && entry.priority > 0 ? `<span class="priority-badge">優先 ${entry.priority}</span>` : ""}</button>
      <div class="event-circle-menu-row">
      <div class="circle-card-head">${circleAvatarHtml(circle)}<div class="circle-card-details"><h2>${esc(circle?.name || "不明なサークル")}${isComplete(entry) ? ' <svg class="circle-complete" role="img" aria-label="購入予定はすべて購入済みまたは完売" viewBox="0 0 24 24"><path d="M4 12.5l5 5L20 6" /></svg>' : ""}</h2><p class="muted">${authorHtml(circle)}</p>
      </div></div>
      ${entry.menuImage ? `<button type="button" class="event-circle-menu-thumb" data-open-menu-image="${esc(entry.id)}" aria-label="${esc(circle?.name || "サークル")}のお品書きを拡大"><img src="${esc(entry.menuImage)}" alt="" /></button>` : ""}
      </div>
      <div class="plan-toolbar">
        <button type="button" class="plan-toggle" data-toggle-plans="${esc(entry.id)}" aria-label="${isSignedIn() && plansReady ? "購入予定 " : ""}${esc(summary)}" aria-expanded="${expanded}"><span class="plan-toggle-state" aria-hidden="true">${expanded ? "▲" : "▼"}</span><span>${esc(summary)}</span></button>
        <button type="button" class="btn-primary btn-add-circle requires-login" data-add-plan="${esc(entry.id)}" aria-label="買いたい商品を追加" title="買いたい商品を追加">${addIcon}</button>
      </div>
      <div class="circle-plans"${expanded ? "" : " hidden"}>
      ${!isSignedIn() ? '<p class="muted">ログインすると購入予定を利用できます。</p>' : !plansReady ? '<p class="muted">購入予定を読み込み中です...</p>' : circlePlans.length ? circlePlans.map((plan) => {
        const product = productById(plan.productId);
        return `<div class="plan"><div class="plan-title"><strong>${editionBadge(product)}${esc(product?.name || "不明な商品")} · ${yen(plan.price)}</strong></div>
          <div class="card-actions"><button class="btn-secondary requires-login plan-bought" type="button" data-plan-status="${esc(plan.id)}" data-status="${plan.status === "bought" ? "planned" : "bought"}" aria-pressed="${plan.status === "bought"}" ${plan.status === "bought" ? 'title="押すと購入済みを取り消します"' : ""}>購入済み</button>
          ${plan.status !== "bought" ? `<button class="btn-secondary requires-login plan-soldout" type="button" data-plan-status="${esc(plan.id)}" data-status="${plan.status === "soldout" ? "planned" : "soldout"}" aria-pressed="${plan.status === "soldout"}" ${plan.status === "soldout" ? 'title="押すと完売を取り消します"' : ""}>完売</button>` : ""}
          ${plan.status === "planned" ? `<button class="btn-ghost requires-login" type="button" data-remove-plan="${esc(plan.id)}">予定から外す</button>` : ""}</div></div>`;
      }).join("") : '<p class="muted">購入予定はありません。</p>'}
      </div>
    </article>`;
  }).join("")   : `<p class="muted">${activeLocation ? "該当するサークルはありません。" : "サークルはまだ追加されていません。"}</p>`;
  setDisabled();
}

function option(value, label) { return `<option value="${esc(value)}">${esc(label)}</option>`; }
function options(items, label) { return items.map((item) => option(item.id, label(item))).join(""); }

function addEventDayRow(dayCount, day = 0, location1 = "", location2 = "") {
  const row = document.createElement("div");
  row.className = "event-day-row";
  row.innerHTML = `<label>参加日 *<select aria-label="参加日" required><option value="">選択してください</option>${Array.from({ length: dayCount }, (_, i) =>
    `<option value="${i + 1}"${i + 1 === day ? " selected" : ""}>${i + 1}日目</option>`).join("")}</select></label>` +
    `<label>配置1<input aria-label="配置1" maxlength="200" placeholder="例: 東A" value="${esc(location1)}" /></label>` +
    `<label>配置2<input aria-label="配置2" maxlength="200" placeholder="例: 10b" value="${esc(location2)}" /></label>` +
    `<button type="button" class="btn-ghost" data-remove-day-row aria-label="参加日を削除">×</button>`;
  $("eventCircleDayRows").append(row);
}

function addEventLocationRow(location1 = "", location2 = "") {
  const row = document.createElement("div");
  row.className = "event-day-row event-location-row";
  row.innerHTML = `<label>配置1<input aria-label="配置1" maxlength="200" placeholder="例: 東A" value="${esc(location1)}" /></label>` +
    `<label>配置2<input aria-label="配置2" maxlength="200" placeholder="例: 10b" value="${esc(location2)}" /></label>` +
    `<button type="button" class="btn-ghost" data-remove-day-row aria-label="配置を削除">×</button>`;
  $("eventCircleLocationRows").append(row);
}

function setupEventCircleLocations(event, entry) {
  const multiDay = event?.eventType === "multi";
  $("eventCircleDaysField").hidden = !multiDay;
  $("eventCircleLocationsField").hidden = multiDay;
  $("eventCircleDayRows").replaceChildren();
  $("eventCircleLocationRows").replaceChildren();
  const pairs = entry ? getLocationPairs(entry.locationPairs, entry.locations) : [];
  for (const pair of pairs) {
    if (multiDay) {
      if (pair.day < 1 || pair.day > event.dayCount) {
        throw new Error("参加日の形式を読み取れません。変更せず管理者にお問い合わせください");
      }
      addEventDayRow(event.dayCount, pair.day, pair.location1, pair.location2);
    } else addEventLocationRow(pair.location1, pair.location2);
  }
  if (!pairs.length) {
    if (multiDay) addEventDayRow(event.dayCount, activeDay);
    else addEventLocationRow();
  }
}

function renderEventCircleChoices() {
  const search = $("eventCircleSearch").value.trim();
  const choices = data.circles.filter((circle) => !circle.deletedAt &&
    (!search || nameIncludes(circle.name, search) || nameIncludes(circle.author, search))).sort(compareNames);
  $("eventCircleNewChoice").setAttribute("aria-pressed", String(selectedEventCircle === "__new"));
  $("eventCircleNewChoice").disabled = Boolean(editingCircle);
  $("eventCircleChoices").innerHTML = choices.length ? choices.map((circle) => `
      <button class="circle-choice" type="button" data-select-circle="${esc(circle.id)}" aria-pressed="${selectedEventCircle === circle.id}" ${editingCircle ? "disabled" : ""}>
        ${circleAvatarHtml(circle, "circle-avatar-image")}
        <span class="circle-choice-info"><span class="circle-choice-name">${esc(circle.name)}</span><span class="circle-choice-author">作者: ${esc(circle.author || "未登録")}</span></span>
      </button>`).join("") : '<p class="muted">該当するサークルはありません。</p>';
  $("eventCircleSelectionError").hidden = true;
}

function renderCircleSuggestions() {
  for (const [input, property, field, list] of [
    ["eventNewCircleName", "name", "eventCircleSuggestionsField", "eventCircleSuggestions"],
    ["eventNewCircleAuthor", "author", "eventCircleAuthorSuggestionsField", "eventCircleAuthorSuggestions"]
  ]) {
    const matches = data.circles.filter((circle) =>
      !circle.deletedAt && nameIncludes(circle[property], $(input).value)).sort(compareNames);
    $(list).innerHTML = matches.map((circle) => `
      <button class="circle-choice" type="button" data-select-circle="${esc(circle.id)}">
        ${circleAvatarHtml(circle, "circle-avatar-image")}
        <span class="circle-choice-info"><span class="circle-choice-name">${esc(circle.name)}</span><span class="circle-choice-author">作者: ${esc(circle.author || "未登録")}</span></span>
      </button>`).join("");
    $(field).hidden = !matches.length;
  }
}

function updateNewCircleFields() {
  const isNew = selectedEventCircle === "__new";
  $("newCircleFields").hidden = !isNew;
  $("eventCircleExisting").hidden = isNew;
  $("eventNewCircleName").required = isNew;
}

function updateAvatarPreview(key) {
  const isCircle = key === "circle";
  const input = $(isCircle ? "circleName" : "eventNewCircleName");
  let preview = $(isCircle ? "circleAvatarPreview" : "eventNewCircleAvatarPreview");
  const state = avatarStates[key];
  if (!state.data) {
    preview.textContent = input.value.trim().slice(0, 1) || "?";
    return;
  }
  const image = document.createElement("img");
  image.className = "circle-avatar-image circle-avatar-preview";
  image.src = state.data;
  image.alt = "サークル画像プレビュー";
  image.id = preview.id;
  preview.replaceWith(image);
}

function resetAvatar(key) {
  const isCircle = key === "circle";
  const state = avatarStates[key];
  state.requestId++;
  state.data = "";
  state.processing = false;
  state.failed = false;
  const input = $(isCircle ? "circleAvatarInput" : "eventNewCircleAvatarInput");
  input.value = "";
  $(isCircle ? "clearCircleAvatar" : "clearEventNewCircleAvatar").hidden = true;
  const previewId = isCircle ? "circleAvatarPreview" : "eventNewCircleAvatarPreview";
  const current = $(previewId);
  const preview = document.createElement("span");
  preview.id = previewId;
  preview.className = "circle-avatar-preview";
  preview.textContent = $(isCircle ? "circleName" : "eventNewCircleName").value.trim().slice(0, 1) || "?";
  current.replaceWith(preview);
}

function setupAvatarInput(key) {
  const isCircle = key === "circle";
  const inputId = isCircle ? "circleAvatarInput" : "eventNewCircleAvatarInput";
  const nameId = isCircle ? "circleName" : "eventNewCircleName";
  const clearId = isCircle ? "clearCircleAvatar" : "clearEventNewCircleAvatar";
  $(nameId).addEventListener("input", () => updateAvatarPreview(key));
  $(inputId).addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const state = avatarStates[key];
    const requestId = ++state.requestId;
    state.data = "";
    state.processing = true;
    state.failed = false;
    $(clearId).hidden = false;
    updateAvatarPreview(key);
    try {
      state.data = await compressAvatarImage(file);
    } catch (error) {
      if (requestId !== state.requestId) return;
      console.error(error);
      state.failed = true;
      notify("画像を読み込めませんでした。別の画像を選ぶか、消去してください");
    } finally {
      if (requestId === state.requestId) {
        state.processing = false;
        updateAvatarPreview(key);
      }
    }
  });
  $(clearId).addEventListener("click", () => {
    resetAvatar(key);
  });
}

function updateMemoImagePreview() {
  const preview = $("memoImagePreview");
  preview.hidden = !memoImage.data;
  if (memoImage.data) preview.src = memoImage.data;
  else preview.removeAttribute("src");
  $("clearMemoImage").hidden = !memoImage.data && !memoImage.processing && !memoImage.failed;
}

function resetMemoImage(image = "") {
  memoImage.requestId++;
  memoImage.data = image;
  memoImage.processing = false;
  memoImage.failed = false;
  $("memoImageInput").value = "";
  updateMemoImagePreview();
}

$("memoImageInput").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const requestId = ++memoImage.requestId;
  memoImage.processing = true;
  memoImage.failed = false;
  updateMemoImagePreview();
  try {
    const image = await compressMemoImage(file);
    if (requestId === memoImage.requestId) memoImage.data = image;
  } catch (error) {
    if (requestId !== memoImage.requestId) return;
    console.error(error);
    memoImage.failed = true;
    notify(error.message || "写真を読み込めませんでした");
  } finally {
    if (requestId === memoImage.requestId) {
      memoImage.processing = false;
      updateMemoImagePreview();
    }
  }
});
$("clearMemoImage").addEventListener("click", () => resetMemoImage());

function updateMenuImagePreview() {
  const preview = $("eventCircleMenuPreview");
  preview.hidden = !menuImage.data;
  if (menuImage.data) preview.src = menuImage.data;
  else preview.removeAttribute("src");
  $("clearEventCircleMenu").hidden = !menuImage.data && !menuImage.processing && !menuImage.failed;
}

function resetMenuImage(image = "") {
  menuImage.requestId++;
  menuImage.data = image;
  menuImage.processing = false;
  menuImage.failed = false;
  $("eventCircleMenuInput").value = "";
  updateMenuImagePreview();
}

$("eventCircleMenuInput").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const requestId = ++menuImage.requestId;
  menuImage.processing = true;
  menuImage.failed = false;
  updateMenuImagePreview();
  try {
    const image = await compressMemoImage(file);
    if (requestId === menuImage.requestId) menuImage.data = image;
  } catch (error) {
    if (requestId !== menuImage.requestId) return;
    console.error(error);
    menuImage.failed = true;
    notify(error.message || "お品書き画像を読み込めませんでした");
  } finally {
    if (requestId === menuImage.requestId) {
      menuImage.processing = false;
      updateMenuImagePreview();
    }
  }
});
$("clearEventCircleMenu").addEventListener("click", () => resetMenuImage());

function updateNewProductFields() {
  const isNew = $("planProduct").value === "__new";
  const product = productById($("planProduct").value);
  $("newProductFields").hidden = !isNew;
  $("planNewName").required = isNew;
  $("planNewPrice").required = isNew;
  $("existingProductPrice").hidden = !product;
  $("planExistingPrice").required = Boolean(product);
  $("planExistingPrice").value = product ? String(product.price) : "";
  updatePurchaseWarning();
}

function updatePurchaseWarning() {
  const isNew = $("planProduct").value === "__new";
  if (!isNew) {
    $("purchaseWarning").textContent = historyText($("planProduct").value);
    return;
  }
  const entry = data.eventCircles.find((item) => item.id === planCircle);
  const name = $("planNewName").value.trim().toLowerCase();
  const matches = name ? data.products.filter((item) => item.circleId === entry?.circleId && item.name.trim().toLowerCase() === name) : [];
  $("purchaseWarning").textContent = matches.length
    ? `同名の商品が登録されています。${matches.map((item) => historyText(item.id)).filter(Boolean).join(" / ")}` : "";
}

function renderProductSuggestions() {
  const entry = data.eventCircles.find((item) => item.id === planCircle);
  const matches = data.products.filter((item) => !item.deletedAt && item.circleId === entry?.circleId &&
    nameIncludes(item.name, $("planNewName").value)).sort(compareNames);
  $("planProductSuggestions").innerHTML = matches.map((item) =>
    `<button type="button" class="circle-choice" data-suggest-product="${esc(item.id)}"><span>${wasPurchased(item.id) ? "【購入済み】" : ""}${esc(editionLabel(item.edition) ? `【${editionLabel(item.edition)}】` : "")}${esc(item.name)} (${yen(item.price)})</span></button>`).join("");
  $("planProductSuggestionsField").hidden = !matches.length;
}

function requireLogin() {
  if (offlineMode) { notify("オフライン中は購入状態のみ変更できます"); return false; }
  if (isSignedIn() && storeReady && types.every((type) => loaded.has(type))) return true;
  notify("ログインとデータの読み込みが必要です");
  return false;
}

function xUrl(id) {
  const raw = $(id).value.trim();
  const url = safeExternalUrl(raw);
  if (raw && !url) throw new Error("URLはhttpまたはhttpsで入力してください");
  return url;
}

function required(id, label) {
  const value = $(id).value.trim();
  if (!value) throw new Error(`${label}を入力してください`);
  return value;
}

function attachForm(id, handler) {
  $(id).addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!requireLogin()) return;
    const button = event.submitter || $(id).querySelector('button[type="submit"]');
    const avatarKey = id === "circleForm" ? "circle" : id === "eventCircleForm" && selectedEventCircle === "__new" ? "eventCircle" : "";
    if (avatarKey && avatarStates[avatarKey].processing) {
      notify("画像を処理中です。完了してから登録してください");
      return;
    }
    if (avatarKey && avatarStates[avatarKey].failed) {
      notify("画像を読み込めませんでした。別の画像を選ぶか、消去してください");
      return;
    }
    if (id === "memoForm" && (memoImage.processing || memoImage.failed)) {
      notify(memoImage.processing ? "写真を処理中です。完了してから保存してください" : "写真を選び直すか、消去してください");
      return;
    }
    if (id === "eventCircleForm" && (menuImage.processing || menuImage.failed)) {
      notify(menuImage.processing ? "お品書き画像を処理中です。完了してから保存してください" : "お品書き画像を選び直すか、消去してください");
      return;
    }
    if (id === "eventCircleForm" && !editingCircle && !selectedEventCircle) {
      $("eventCircleSelectionError").hidden = false;
      return;
    }
    button.disabled = true;
    try {
      await handler();
      $(id).reset();
      if (avatarKey) resetAvatar(avatarKey);
      if (id === "circleForm") editingCircleRecord = "";
      if (id === "productForm") editingProductRecord = "";
      if (id === "memoForm") { editingMemoRecord = ""; resetMemoImage(); }
      if (id === "eventCircleForm") resetMenuImage();
      modal($(id).closest(".modal-backdrop").id, false);
      notify("保存しました");
    } catch (error) {
      console.error(error);
      notify(error.message || "保存に失敗しました。通信状況を確認してください");
    } finally {
      button.disabled = false;
    }
  });
}

attachForm("eventForm", () => {
  const eventType = $("eventType").value;
  const start = $("eventStartDate").value;
  const dates = eventDates(start, eventType === "multi" ? $("eventEndDate").value : start, eventType);
  return editingEvent
    ? store.update("events", editingEvent, dates, session.userName)
    : store.create("events", {
      name: required("eventName", "イベント名"), address: $("eventLocation").value.trim(), ...dates
    }, session.userName);
});
attachForm("circleForm", () => {
  const values = {
    name: required("circleName", "サークル名"), author: $("circleAuthor").value.trim(),
    avatar: avatarStates.circle.data, xUrl: xUrl("circleX")
  };
  assertUniqueCircle(values, editingCircleRecord);
  return editingCircleRecord
    ? store.update("circles", editingCircleRecord, values, session.userName)
    : store.create("circles", values, session.userName);
});
attachForm("productForm", () => {
  const values = {
    circleId: required("productCircle", "サークル"), name: required("productName", "商品名"),
    type: $("productType").value, edition: parseEdition($("productEdition").value), price: parsePrice($("productPrice").value)
  };
  return editingProductRecord
    ? store.update("products", editingProductRecord, values, session.userName)
    : store.create("products", values, session.userName);
});
attachForm("memoForm", () => {
  if (!loaded.has("memos")) throw new Error("メモを読み込み中です");
  const text = $("memoText").value.trim();
  if (!text && !memoImage.data) throw new Error("メモまたは写真を入力してください");
  const values = { text, image: memoImage.data };
  return editingMemoRecord
    ? store.update("memos", editingMemoRecord, values, session.userName)
    : store.create("memos", values, session.userName);
});
attachForm("eventCircleForm", () => {
  if (!plansReady && !(plansMigrationFailed && editingCircle)) {
    throw new Error("購入予定の日付を確認中です。完了後に操作してください");
  }
  const event = data.events.find((item) => item.id === activeEvent);
  if (!event) throw new Error("イベントが見つかりません");
  const rows = event.eventType === "multi"
    ? [...$("eventCircleDayRows").querySelectorAll(".event-day-row")].map((row) => {
      const inputs = row.querySelectorAll("input");
      return { day: row.querySelector("select").value, location1: inputs[0].value, location2: inputs[1].value };
    })
    : [...$("eventCircleLocationRows").querySelectorAll(".event-location-row")].map((row) => {
      const inputs = row.querySelectorAll("input");
      return { location1: inputs[0].value, location2: inputs[1].value };
    });
  const locationPairs = formatLocationPairs(rows, event.eventType, event.dayCount);
  const locations = displayLocationPairs(locationPairs);
  const priority = parsePriority($("eventCirclePriority").value);
  if (editingCircle) return store.setEventCircleLocations(editingCircle, locations, priority, session.userName, locationPairs, menuImage.data);
  const circleId = selectedEventCircle;
  if (!circleId) throw new Error("サークルを選択してください");
  const newCircle = circleId === "__new" ? {
    name: required("eventNewCircleName", "サークル名"), author: $("eventNewCircleAuthor").value.trim(),
    xUrl: xUrl("eventNewCircleX"), avatar: avatarStates.eventCircle.data
  } : null;
  if (newCircle) assertUniqueCircle(newCircle);
  $("eventCircleSelectionError").hidden = true;
  return store.createEventCircle(activeEvent, circleId, locations, newCircle, session.userName, event.eventType === "multi", priority, locationPairs, menuImage.data);
});
attachForm("planForm", () => {
  if (!plansReady) throw new Error("購入予定を読み込み中です");
  const entry = data.eventCircles.find((item) => item.id === planCircle && item.eventId === activeEvent);
  if (!entry) throw new Error("サークルが見つかりません。画面を再読み込みしてください");
  const productId = required("planProduct", "商品");
  const newProduct = productId === "__new" ? {
    name: required("planNewName", "商品名"), type: $("planNewType").value,
    edition: parseEdition($("planNewEdition").value), price: parsePrice($("planNewPrice").value)
  } : null;
  const product = newProduct || data.products.find((item) => item.id === productId && item.circleId === entry.circleId);
  if (!product) throw new Error("商品が見つかりません");
  return store.createPlan({
    eventId: activeEvent, eventCircleId: entry.id, circleId: entry.circleId, productId,
    userName: session.userName, price: newProduct ? newProduct.price : parsePrice($("planExistingPrice").value), newProduct, day: planDay
  });
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.offlineSave !== undefined) {
    if (offlineBusy || offlineMode || !isSignedIn() || !plansReady || !loaded.has("memos") || failures.size ||
        !activeEvent || !data.events.some((event) => event.id === activeEvent && !event.deletedAt)) return;
    const eventId = activeEvent;
    offlineBusy = true;
    render();
    let downloaded;
    try {
      const userName = session.userName;
      await offline.locked(userName, async () => {
        if (localStorage.getItem(activeUserKey) !== userName) throw new Error("アカウントが変更されました");
        await prepareOfflineShell();
        downloaded = eventOfflineData(await store.downloadOfflineData(userName), eventId);
        if (!isSignedIn() || session.userName !== userName || localStorage.getItem(activeUserKey) !== userName) {
          throw new Error("アカウントが変更されました");
        }
        await offline.saveSnapshot(userName, offline.encodeData(downloaded));
      });
      notify("端末に保存しました。オフラインに切り替えて利用できます");
      if (isSignedIn() && session.userName === userName && localStorage.getItem(activeUserKey) === userName) {
        try {
          $("offlineNoteText").value = formatOfflineNote(downloaded);
          $("offlineNoteEvent").textContent = `「${downloaded.events[0].name}」の端末保存が完了しました。以前の端末保存データは上書きされています。`;
          $("offlineNoteError").textContent = "";
          $("offlineNoteShare").hidden = typeof navigator.share !== "function";
          noteExportUser = userName;
          modal("offlineNoteModal");
        } catch (error) {
          console.error(error);
          notify("端末への保存は完了しましたが、メモ用テキストを作成できませんでした");
        }
      }
    } catch (error) {
      console.error(error);
      notify(error.message || "端末に保存できませんでした");
    } finally {
      offlineBusy = false;
      render();
    }
    return;
  }
  if (button.id === "offlineNoteShare") {
    if (!noteExportUser || !isSignedIn() || session.userName !== noteExportUser || localStorage.getItem(activeUserKey) !== noteExportUser) {
      modal("offlineNoteModal", false);
      notify("アカウントが変更されました");
      return;
    }
    if (typeof navigator.share !== "function") {
      $("offlineNoteError").textContent = "共有機能を利用できません。テキストを選択してコピーしてください。";
      return;
    }
    $("offlineNoteError").textContent = "";
    try {
      await navigator.share({ text: $("offlineNoteText").value });
    } catch (error) {
      if (error.name !== "AbortError") {
        console.error(error);
        $("offlineNoteError").textContent = "共有できませんでした。テキストを選択してコピーしてください。";
      }
    }
    return;
  }
  if (button.id === "backToCircleChoices") {
    selectedEventCircle = "";
    renderEventCircleChoices();
    updateNewCircleFields();
    return;
  }
  if (button.dataset.selectCircle) {
    if (editingCircle) return;
    selectedEventCircle = button.dataset.selectCircle;
    if (button.closest("#eventCircleSuggestionsField, #eventCircleAuthorSuggestionsField")) $("eventCircleSearch").value = "";
    renderEventCircleChoices();
    updateNewCircleFields();
    return;
  }
  if (button.dataset.suggestProduct) {
    const product = data.products.find((item) => item.id === button.dataset.suggestProduct && !item.deletedAt &&
      item.circleId === data.eventCircles.find((entry) => entry.id === planCircle)?.circleId);
    if (!product) return;
    $("planProduct").value = product.id;
    updateNewProductFields();
    return;
  }
  if (button.dataset.close) { modal(button.dataset.close, false); return; }
  if (button.dataset.tab) {
    collapsedPlans.clear();
    activeTab = button.dataset.tab;
    activeEvent = "";
    activeCircle = "";
    activeDay = 0;
    activeLocation = "";
    render();
    return;
  }
  if (button.id === "backEvents") { collapsedPlans.clear(); activeEvent = ""; activeDay = 0; activeLocation = ""; render(); return; }
  if (button.id === "backCircles") { activeCircle = ""; render(); return; }
  if (button.dataset.circle) {
    if (!data.circles.some((circle) => circle.id === button.dataset.circle && !circle.deletedAt)) return;
    activeCircle = button.dataset.circle;
    render();
    return;
  }
  if (button.dataset.event) {
    collapsedPlans.clear();
    activeEvent = button.dataset.event;
    const event = data.events.find((item) => item.id === activeEvent);
    activeDay = event?.eventType === "multi" ? defaultEventDay(event) : 0;
    activeLocation = "";
    activeTab = "events";
    render();
    return;
  }
  if (button.dataset.openMenuImage) {
    const entry = data.eventCircles.find((item) => item.id === button.dataset.openMenuImage && item.eventId === activeEvent && !item.deletedAt);
    if (!entry?.menuImage) return;
    $("menuImageFull").src = entry.menuImage;
    modal("menuImageModal");
    return;
  }
  if (button.dataset.eventDay) { activeDay = Number(button.dataset.eventDay); activeLocation = ""; render(); return; }
  if (button.dataset.togglePlans) {
    const id = button.dataset.togglePlans;
    const expanded = button.getAttribute("aria-expanded") !== "true";
    if (expanded) collapsedPlans.delete(id);
    else collapsedPlans.add(id);
    button.setAttribute("aria-expanded", String(expanded));
    button.querySelector(".plan-toggle-state").textContent = expanded ? "▲" : "▼";
    button.closest(".plan-toolbar").nextElementSibling.hidden = !expanded;
    return;
  }
  if (button.dataset.editEvent) {
    if (!requireLogin()) return;
    const item = data.events.find((event) => event.id === button.dataset.editEvent && !event.deletedAt);
    if (!item || !canManage(item)) return;
    editingEvent = item.id;
    $("eventForm").reset();
    $("eventName").value = item.name;
    $("eventLocation").value = item.address || "";
    $("eventName").readOnly = true;
    $("eventLocation").readOnly = true;
    $("eventType").value = item.eventType === "multi" ? "multi" : "single";
    $("eventType").disabled = true;
    $("eventStartDate").value = item.startDate || "";
    $("eventEndDate").value = item.endDate || "";
    $("eventEndDateField").hidden = $("eventType").value !== "multi";
    $("eventEndDate").required = $("eventType").value === "multi";
    $("eventDateHint").hidden = false;
    $("eventModalTitle").textContent = "開催日を編集";
    $("eventSubmit").textContent = "保存";
    modal("eventModal");
    return;
  }
  if (button.id === "addEventCircleDay") {
    const currentEvent = data.events.find((item) => item.id === activeEvent);
    if (currentEvent?.eventType === "multi") addEventDayRow(currentEvent.dayCount);
    return;
  }
  if (button.id === "addEventLocationRow") {
    addEventLocationRow();
    return;
  }
  if (button.hasAttribute("data-remove-day-row")) {
    button.closest(".event-day-row").remove();
    return;
  }
  if (button.id === "budgetButton") { modal("budgetModal"); return; }
  if (button.dataset.open) {
    if (!requireLogin()) return;
    if (button.dataset.open === "eventModal") {
      editingEvent = "";
      $("eventForm").reset();
      $("eventName").readOnly = false;
      $("eventLocation").readOnly = false;
      $("eventType").disabled = false;
      $("eventEndDateField").hidden = true;
      $("eventEndDate").required = false;
      $("eventDateHint").hidden = true;
      $("eventModalTitle").textContent = "イベント登録";
      $("eventSubmit").textContent = "登録";
    }
    if (button.dataset.open === "circleModal") {
      editingCircleRecord = "";
      $("circleForm").reset();
      resetAvatar("circle");
      $("circleModalTitle").textContent = "サークル登録";
      $("circleSubmit").textContent = "登録";
    }
    if (button.dataset.open === "productModal") {
      editingProductRecord = "";
      $("productForm").reset();
      $("productCircle").innerHTML = option("", "選択してください") +
        options(data.circles.filter((item) => !item.deletedAt), (item) => item.name);
      $("productCircle").value = activeCircle;
      $("productModalTitle").textContent = "商品登録";
      $("productSubmit").textContent = "登録";
    }
    if (button.dataset.open === "memoModal") {
      if (!loaded.has("memos")) { notify("メモを読み込み中です"); return; }
      editingMemoRecord = "";
      $("memoForm").reset();
      resetMemoImage();
      $("memoModalTitle").textContent = "メモ追加";
    }
    modal(button.dataset.open);
    return;
  }
  if (button.dataset.editCircle) {
    if (!requireLogin()) return;
    const circle = data.circles.find((item) => item.id === button.dataset.editCircle && !item.deletedAt);
    if (!circle || !canManage(circle)) return;
    editingCircleRecord = circle.id;
    $("circleForm").reset();
    resetAvatar("circle");
    $("circleName").value = circle.name;
    $("circleAuthor").value = circle.author || "";
    $("circleX").value = circle.xUrl || "";
    avatarStates.circle.data = circle.avatar || "";
    $("clearCircleAvatar").hidden = !avatarStates.circle.data;
    updateAvatarPreview("circle");
    $("circleModalTitle").textContent = "サークル情報の編集";
    $("circleSubmit").textContent = "保存";
    modal("circleModal");
    return;
  }
  if (button.dataset.editProduct) {
    if (!requireLogin()) return;
    const product = data.products.find((item) => item.id === button.dataset.editProduct && !item.deletedAt);
    if (!product || !canManage(product)) return;
    editingProductRecord = product.id;
    $("productForm").reset();
    const circles = data.circles.filter((item) => !item.deletedAt || item.id === product.circleId);
    $("productCircle").innerHTML = option("", "選択してください") + options(circles, (item) =>
      `${item.name}${item.deletedAt ? "（削除済み）" : ""}`);
    $("productCircle").value = product.circleId;
    $("productName").value = product.name;
    $("productType").value = product.type;
    $("productEdition").value = product.edition || "";
    $("productPrice").value = String(product.price);
    $("productModalTitle").textContent = "商品情報の編集";
    $("productSubmit").textContent = "保存";
    modal("productModal");
    return;
  }
  if (button.dataset.editMemo) {
    if (!requireLogin() || !loaded.has("memos")) return;
    const memo = data.memos.find((item) => item.id === button.dataset.editMemo && item.createdBy === session.userName);
    if (!memo) return;
    editingMemoRecord = memo.id;
    $("memoForm").reset();
    $("memoText").value = memo.text || "";
    resetMemoImage(memo.image || "");
    $("memoModalTitle").textContent = "メモの編集";
    modal("memoModal");
    return;
  }
  if (button.dataset.removeMemo) {
    if (!requireLogin() || !loaded.has("memos")) return;
    const memo = data.memos.find((item) => item.id === button.dataset.removeMemo && item.createdBy === session.userName);
    if (!memo || !confirm("このメモと写真を削除しますか？")) return;
    button.disabled = true;
    try { await store.remove("memos", memo.id, session.userName); notify("メモを削除しました"); }
    catch (error) { console.error(error); notify(error.message || "メモを削除できませんでした"); }
    finally { button.disabled = false; }
    return;
  }
  if (button.dataset.removeEvent) {
    if (!requireLogin()) return;
    const item = data.events.find((entry) => entry.id === button.dataset.removeEvent);
    if (!item || item.deletedAt || !canManage(item)) return;
    if (!confirm(`イベント「${item.name}」を一覧から削除しますか？サークルや購入履歴のデータは保持されます。`)) return;
    button.disabled = true;
    try {
      await store.remove("events", item.id, session.userName);
      notify("イベントを一覧から削除しました");
    } catch (error) {
      console.error(error);
      notify(error.message || "削除できませんでした。通信状況を確認してください");
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.dataset.removeCircle || button.dataset.removeProduct) {
    if (!requireLogin()) return;
    const type = button.dataset.removeCircle ? "circles" : "products";
    const id = button.dataset.removeCircle || button.dataset.removeProduct;
    const item = data[type].find((entry) => entry.id === id);
    if (!item || (!isAdmin() && item.createdBy !== session.userName) || item.deletedAt) return;
    const label = type === "circles" ? "サークル" : "同人誌";
    if (!confirm(`${label}「${item.name}」を一覧から削除しますか？イベントや購入履歴の表示は維持されます。`)) return;
    button.disabled = true;
    try {
      await store.remove(type, id, session.userName);
      notify("一覧から削除しました");
    } catch (error) {
      console.error(error);
      notify(error.message || "削除できませんでした。通信状況を確認してください");
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.dataset.removeEventCircle) {
    if (!requireLogin()) return;
    const entry = data.eventCircles.find((item) => item.id === button.dataset.removeEventCircle);
    if (!entry || entry.deletedAt || (!isAdmin() && entry.createdBy !== session.userName)) return;
    if (!confirm("このサークルをイベントから削除しますか？購入履歴は保持されます。")) return;
    button.disabled = true;
    try {
      await store.removeEventCircle(entry.id, session.userName);
      notify("イベントから削除しました");
    } catch (error) {
      console.error(error);
      notify(error.message || "削除できませんでした。通信状況を確認してください");
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.id === "addEventCircle" || button.dataset.editLocations) {
    if (!requireLogin()) return;
    editingCircle = button.dataset.editLocations || "";
    const entry = data.eventCircles.find((item) => item.id === editingCircle);
    $("eventCircleTitle").textContent = editingCircle ? "配置・優先度・お品書きを編集" : "イベントにサークルを追加";
    selectedEventCircle = entry?.circleId || "";
    $("eventCircleSelectionError").hidden = true;
    $("eventCircleChoices").classList.toggle("editing", Boolean(editingCircle));
    $("eventCircleForm").reset();
    resetMenuImage(entry?.menuImage || "");
    $("eventCirclePriority").value = entry?.priority ?? "";
    $("eventCirclePriorityHint").textContent = editingCircle
      ? "1以上の小さい数字ほど上に表示します。空欄で優先度を解除します。"
      : "1以上の小さい数字ほど上に表示します。追加済みのサークルは空欄なら既存の優先度を維持します。";
    $("eventCircleSearchField").hidden = Boolean(editingCircle);
    renderCircleSuggestions();
    renderEventCircleChoices();
    try { setupEventCircleLocations(data.events.find((item) => item.id === activeEvent), entry); }
    catch (error) { notify(error.message); return; }
    if (!editingCircle) resetAvatar("eventCircle");
    updateNewCircleFields();
    modal("eventCircleModal");
    return;
  }
  if (button.dataset.addPlan) {
    if (!requireLogin() || !plansReady) { notify("購入予定を読み込み中です"); return; }
    planCircle = button.dataset.addPlan;
    const entry = data.eventCircles.find((item) => item.id === planCircle);
    if (!entry) return;
    const currentEvent = data.events.find((item) => item.id === activeEvent);
    planDay = currentEvent?.eventType === "multi" ? activeDay : 0;
    if (currentEvent?.eventType === "multi" && !planDay) { notify("参加日を選択してください"); return; }
    $("planTitle").textContent = planDay ? `${planDay}日目の買いたい商品を追加` : "買いたい商品を追加";
    $("planForm").reset();
    $("planProduct").innerHTML = option("", "選択してください") +
      option("__new", "＋ 新規商品") +
      options(data.products.filter((item) => item.circleId === entry.circleId && !item.deletedAt).sort(compareNames), (item) =>
        `${wasPurchased(item.id) ? "【購入済み】" : ""}${editionLabel(item.edition) ? `【${editionLabel(item.edition)}】` : ""}${item.name} (${yen(item.price)})`);
    renderProductSuggestions();
    updateNewProductFields();
    modal("planModal");
    return;
  }
  if (button.dataset.planStatus) {
    if ((!offlineMode && !requireLogin()) || !isSignedIn() || !plansReady || offlineBusy) return;
    const plan = ownPlans().find((item) => item.id === button.dataset.planStatus && item.eventId === activeEvent);
    if (!plan || !["planned", "bought", "soldout"].includes(button.dataset.status)) return;
    button.disabled = true;
    try {
      if (offlineMode) {
        if (localStorage.getItem(activeUserKey) !== session.userName) throw new Error("アカウントが変更されました");
        const snapshot = await offline.locked(session.userName, () =>
          offline.changeStatus(session.userName, plan.id, button.dataset.status, plan.status));
        applyOfflineSnapshot(snapshot);
        render();
      } else {
        await store.setPlanStatus(plan.id, button.dataset.status);
      }
    }
    catch (error) {
      console.error(error);
      if (offlineMode) {
        try {
          const snapshot = await offline.readSnapshot(session.userName);
          if (snapshot) { applyOfflineSnapshot(snapshot); render(); }
        } catch (readError) {
          console.error(readError);
          showError("offline", "端末内のデータを読み直せませんでした。再読み込みしてください。", readError);
        }
      }
      notify(error.message || "更新できませんでした。通信状況を確認してください");
    }
    finally { button.disabled = false; }
  }
  if (button.dataset.removePlan) {
    if (!requireLogin() || !plansReady) return;
    const plan = ownPlans().find((item) => item.id === button.dataset.removePlan && item.eventId === activeEvent && item.status === "planned");
    if (!plan || !confirm("この商品を購入予定から外しますか？")) return;
    button.disabled = true;
    try { await store.removePlan(plan.id, session.userName); }
    catch (error) { console.error(error); notify(error.message || "削除できませんでした。通信状況を確認してください"); }
    finally { button.disabled = false; }
  }
});
document.querySelectorAll(".modal-backdrop").forEach((backdrop) => backdrop.addEventListener("click", (event) => {
  if (event.target === backdrop) modal(backdrop.id, false);
}));
let syncTouchStart = null;
$("syncSwitch").addEventListener("touchstart", (event) => {
  syncTouchStart = event.touches.length === 1
    ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
}, { passive: true });
$("syncSwitch").addEventListener("touchend", (event) => {
  if (syncTouchStart === null || event.changedTouches.length !== 1) return;
  const delta = event.changedTouches[0].clientX - syncTouchStart.x;
  const vertical = event.changedTouches[0].clientY - syncTouchStart.y;
  syncTouchStart = null;
  if (Math.abs(delta) < 24 || Math.abs(delta) <= Math.abs(vertical)) return;
  event.preventDefault();
  const input = document.querySelector("[data-offline-toggle]");
  if (!input.disabled && ((delta < 0 && !input.checked) || (delta > 0 && input.checked))) input.click();
}, { passive: false });
$("syncSwitch").addEventListener("touchcancel", () => { syncTouchStart = null; });
document.addEventListener("change", async (event) => {
  if (!event.target.matches("[data-offline-toggle]") || offlineBusy) return;
  offlineBusy = true;
  render();
  try {
    const userName = offlineMode ? session.userName : availableOfflineUser;
    if (!userName || userName === "ゲスト" || localStorage.getItem(activeUserKey) !== userName) throw new Error("ログイン中のアカウントを確認してください");
    await offline.locked(userName, async () => {
      let snapshot = await offline.readSnapshot(userName);
      if (!snapshot) throw new Error("先に「端末に保存」を押してください");
      if (!offlineMode) {
        const saved = new Date(snapshot.savedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" });
        if (!confirm(`${saved}に端末へ保存したデータを使用します。保存後のオンラインの変更は反映されません。切り替えますか？`)) return;
        localStorage.setItem(offlineUserKey, userName);
        location.reload();
        return;
      }
      let remoteStore;
      try {
        remoteStore = await import("./store.mjs?v=0.1.19");
      } catch (error) {
        throw new Error("オンライン接続を確認し、画面を再読み込みしてから再試行してください。未同期の変更は端末に残っています", { cause: error });
      }
      for (const change of Object.values(snapshot.pending)) {
        let accepted = null;
        while (true) {
          if (localStorage.getItem(activeUserKey) !== userName) throw new Error("アカウントが変更されました。同期を中止します");
          const result = await remoteStore.syncOfflinePlan(userName, change, accepted);
          if (result.applied) {
            snapshot = await offline.resolveChange(userName, change.id, change.operationId, offline.encodeData(result.plan));
            break;
          }
          const plan = data.plans.find((item) => item.id === change.id);
          const product = productById(plan?.productId);
          const label = `${circleName(plan?.circleId)} / ${product?.name || "不明な商品"}${plan?.day ? ` / ${plan.day}日目` : ""}`;
          const names = { planned: "未購入", bought: "購入済み", soldout: "完売" };
          const remote = result.missing ? "削除済み" : names[result.revision.status] || "不明";
          const answer = prompt(`${label}\n別の画面で変更されています。\n端末: ${names[change.status]} / Firestore: ${remote}\n${result.missing ? "2: Firestore側を使う" : "1: 端末側を使う / 2: Firestore側を使う"}\n中止する場合はキャンセルしてください`);
          if (answer === "2") {
            const serverPlan = await remoteStore.readOfflinePlan(userName, change.id);
            const currentRevision = serverPlan ? offline.planRevision(offline.encodeData(serverPlan)) : null;
            if (JSON.stringify(currentRevision) !== JSON.stringify(result.missing ? null : result.revision)) {
              accepted = null;
              continue;
            }
            snapshot = await offline.resolveChange(userName, change.id, change.operationId,
              serverPlan ? offline.encodeData(serverPlan) : null);
            break;
          }
          if (answer !== "1" || result.missing) throw new Error("同期を中止しました。未同期の変更は端末に残っています");
          accepted = result.revision;
        }
      }
      if (localStorage.getItem(activeUserKey) !== userName) throw new Error("アカウントが変更されました。同期を中止します");
      localStorage.removeItem(offlineUserKey);
      location.reload();
    });
  } catch (error) {
    console.error(error);
    if (offlineMode) {
      try {
        const snapshot = await offline.readSnapshot(session.userName);
        if (snapshot) applyOfflineSnapshot(snapshot);
      } catch (readError) {
        console.error(readError);
        showError("offline", "端末内のデータを読み直せませんでした。再読み込みしてください。", readError);
      }
    }
    notify(error.message || "切り替えできませんでした。通信状況を確認してください");
  } finally {
    offlineBusy = false;
    render();
  }
});
$("planProduct").addEventListener("change", updateNewProductFields);
$("circleListSearch").addEventListener("input", () => {
  renderCircleList();
  setDisabled();
});
$("eventLocationFilter").addEventListener("change", (event) => {
  activeLocation = event.target.value;
  render();
});
$("eventType").addEventListener("change", () => {
  const multi = $("eventType").value === "multi";
  $("eventEndDateField").hidden = !multi;
  $("eventEndDate").required = multi;
});
$("planNewName").addEventListener("input", updatePurchaseWarning);
$("planNewName").addEventListener("input", renderProductSuggestions);
$("eventNewCircleName").addEventListener("input", renderCircleSuggestions);
$("eventNewCircleAuthor").addEventListener("input", renderCircleSuggestions);
$("eventCircleSearch").addEventListener("input", () => {
  const search = $("eventCircleSearch").value.trim();
  const selected = data.circles.find((circle) => circle.id === selectedEventCircle && !circle.deletedAt);
  if (selected && search && !nameIncludes(selected.name, search) && !nameIncludes(selected.author, search)) {
    selectedEventCircle = "";
    updateNewCircleFields();
  }
  renderEventCircleChoices();
});
setupAvatarInput("circle");
setupAvatarInput("eventCircle");

function scheduleAutomatic(delay = 250) {
  if (offlineMode) return;
  if (automaticRunning) {
    automaticPending = true;
    return;
  }
  clearTimeout(automaticTimer);
  automaticTimer = setTimeout(processAutomaticEvents, delay);
}

async function prepareOfflineShell() {
  if (!("serviceWorker" in navigator)) throw new Error("このブラウザはオフライン起動に対応していません");
  const registration = await navigator.serviceWorker.register("./sw.js");
  const ready = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error("オフライン起動の準備に失敗しました。通信状況を確認してください")), 15000))
  ]);
  const worker = ready.active || registration.active;
  if (!worker) throw new Error("オフライン起動の準備ができませんでした");
  const valid = await new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => reject(new Error("オフライン起動の準備が完了しませんでした")), 15000);
    channel.port1.onmessage = (event) => { clearTimeout(timer); channel.port1.close(); resolve(event.data); };
    worker.postMessage("verify-cache", [channel.port2]);
  });
  if (valid !== "comike-offline-shell-v0.1.54") throw new Error("オフライン起動の準備ができません。再読み込みして再度お試しください");
}

async function processAutomaticEvents() {
  if (!store || !isSignedIn() || !plansReady ||
      !["events", "products", "eventCircles"].every((type) => loaded.has(type))) return;
  const userName = session.userName;
  const generation = personalGeneration;
  automaticRunning = true;
  automaticPending = false;
  let failed = false;
  try {
    const events = data.events.filter((event) => !event.deletedAt && event.endDate);
    for (const event of events) {
      if (generation !== personalGeneration || userName !== session.userName) break;
      const needsUndo = event.completedBy?.[userName]?.automatic || data.products.some((product) =>
        !product.deletedAt && product.editionCompletionEvent === event.id && product.editionCompletionAutomatic);
      if (!eventDatePassed(event.endDate) && needsUndo) await store.reopenEvent(event.id, userName, true);
    }
    for (const event of events.filter((item) => eventDatePassed(item.endDate)).sort((a, b) => a.endDate.localeCompare(b.endDate))) {
      if (generation !== personalGeneration || userName !== session.userName) break;
      const needsUpdate = data.plans.some((plan) => {
        const entry = data.eventCircles.find((item) => item.id === plan.eventCircleId && !item.deletedAt);
        const product = data.products.find((item) => item.id === plan.productId && !item.deletedAt);
        return plan.eventId === event.id && entry?.eventId === event.id && entry.circleId === plan.circleId &&
          product?.circleId === plan.circleId && product.edition === "new";
      });
      if (!event.completedBy?.[userName] || needsUpdate) await store.finishEvent(event.id, userName, true);
    }
    if (generation === personalGeneration) clearError("finishEvent");
  } catch (error) {
    failed = true;
    if (generation === personalGeneration) {
      showError("finishEvent", "イベントの自動終了処理に失敗しました。通信状況を確認してください。自動的に再試行します。", error);
    }
  } finally {
    automaticRunning = false;
    if (failed) scheduleAutomatic(30000);
    else if (automaticPending) scheduleAutomatic();
    render();
  }
}

function connectPlans() {
  const next = isSignedIn() && store ? session.userName : "";
  if (next === plansUser) return;
  unsubscribePlans?.();
  clearTimeout(plansRetryTimer);
  plansUser = next;
  const generation = ++plansGeneration;
  data.plans = [];
  plansReady = false;
  plansMigrationFailed = false;
  clearError("plans");
  if (!next) return;
  const start = async () => {
    plansMigrationFailed = false;
    try {
      await store.migratePlanDays(next);
      if (generation !== plansGeneration) return;
      unsubscribePlans = store.subscribePlans(next, (plans) => {
        if (generation !== plansGeneration) return;
        data.plans = plans;
        plansReady = true;
        clearError("plans");
        render();
        scheduleAutomatic();
      }, (error) => {
        if (generation !== plansGeneration) return;
        plansReady = false;
        plansMigrationFailed = true;
        showError("plans", "購入予定を取得できませんでした。", error);
        render();
      });
    } catch (error) {
      if (generation !== plansGeneration) return;
      plansReady = false;
      showError("plans", `購入予定の日付を確認できませんでした。${error.message || "通信状況を確認してください"} 自動的に再試行します。`, error);
      render();
      plansRetryTimer = setTimeout(start, 30000);
    }
  };
  start();
}

function connectPersonalData() {
  const next = isSignedIn() && store ? session.userName : "";
  if (next === personalUser) return;
  collapsedPlans.clear();
  personalUser = next;
  activeCircle = "";
  editingMemoRecord = "";
  resetMemoImage();
  resetMenuImage();
  modal("menuImageModal", false);
  $("menuImageFull").removeAttribute("src");
  const generation = ++personalGeneration;
  personalSubscriptions.splice(0).forEach((unsubscribe) => unsubscribe());
  for (const type of personalTypes) {
    data[type] = [];
    loaded.delete(type);
    clearError(type);
  }
  clearError("finishEvent");
  for (const id of ["circleModal", "productModal", "eventCircleModal", "planModal", "budgetModal", "memoModal", "offlineNoteModal"]) modal(id, false);
  if (!next) {
    personalTypes.forEach((type) => loaded.add(type));
    return;
  }
  for (const type of personalTypes) {
    personalSubscriptions.push(store.subscribe(type, next, (items) => {
      if (generation !== personalGeneration) return;
      data[type] = items;
      loaded.add(type);
      clearError(type);
      render();
      if (type === "products" || type === "eventCircles") scheduleAutomatic();
    }, (error) => {
      if (generation !== personalGeneration) return;
      data[type] = [];
      loaded.delete(type);
      showError(type, type === "memos" ? "メモを取得できませんでした。通信状況やFirestoreの設定を確認してください。" : "データを取得できませんでした。再読み込みしてください。", error);
      render();
    }));
  }
}

window.addEventListener("account-session-changed", (event) => {
  if (offlineMode) return;
  session = event.detail;
  availableOfflineUser = localStorage.getItem(activeUserKey) || "";
  connectPlans();
  connectPersonalData();
  render();
});

async function initialize() {
  availableOfflineUser = localStorage.getItem(activeUserKey) || "";
  render();
  const offlineUser = localStorage.getItem(offlineUserKey);
  if (offlineUser) {
    offlineMode = true;
    session = { ready: true, userName: offlineUser };
    try {
      if (localStorage.getItem(activeUserKey) !== offlineUser) throw new Error("保存したアカウントと現在のアカウントが異なります");
      const snapshot = await offline.readSnapshot(offlineUser);
      if (!snapshot) throw new Error("端末に保存されたデータがありません");
      applyOfflineSnapshot(snapshot);
      storeReady = true;
      plansReady = true;
      [...types, "memos"].forEach((type) => loaded.add(type));
    } catch (error) {
      showError("offline", `オフラインデータを読み込めませんでした。${error.message}`, error);
    }
    render();
    return;
  }
  try {
    const response = await fetch("/home/");
    if (!response.ok) throw new Error(`Account UI HTTP ${response.status}`);
    const parsed = new DOMParser().parseFromString(await response.text(), "text/html");
    for (const id of ["bugReportsModal", "accountDialog", "toast"]) {
      const element = parsed.getElementById(id);
      if (!element) throw new Error(`Missing shared UI: ${id}`);
      document.body.append(document.importNode(element, true));
    }
    await import("/home/account.js?v=6");
  } catch (error) {
    showError("account", "アカウント画面を読み込めませんでした。再読み込みしてください。", error);
  }
  try {
    store = await import("./store.mjs?v=0.1.19");
    storeReady = true;
    connectPlans();
    connectPersonalData();
    if (!isSignedIn()) personalTypes.forEach((type) => loaded.add(type));
    store.subscribe("events", "", (items) => {
      data.events = items;
      loaded.add("events");
      clearError("events");
      render();
      scheduleAutomatic();
    }, (error) => {
      loaded.delete("events");
      showError("events", "データを取得できませんでした。再読み込みしてください。", error);
      render();
    });
  } catch (error) {
    showError("store", "データ機能を読み込めませんでした。再読み込みしてください。", error);
  }
  render();
}

render();
initialize();
setInterval(() => scheduleAutomatic(), 60000);
