const statuses = [
  { value: "new", label: "未確認" },
  { value: "in_progress", label: "対応中" },
  { value: "resolved", label: "解決済み" }
];
const appNames = { home: "HOME", ramen: "ラーメン帳", comike: "コミケ帳" };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function reportApp(report) {
  return report.appId || "ramen";
}

export function filterReports(reports, appId) {
  return reports.filter((report) => !appId || reportApp(report) === appId)
    .sort((a, b) => (b.reportedAt || 0) - (a.reportedAt || 0));
}

export function initReport({ appId, appVersion, getUser, isGuest, isAdmin, create, setStatus, open, close, notify, sync }) {
  const $ = (id) => document.getElementById(id);
  let reports = [];

  function render() {
    const filter = $("bugReportAppFilter");
    const selected = filter.value;
    const ids = [...new Set(["home", "ramen", "comike", ...reports.map(reportApp)])];
    filter.innerHTML = '<option value="">すべてのアプリ</option>' +
      ids.map((id) => `<option value="${escape(id)}">${escape(appNames[id] || id)}</option>`).join("");
    filter.value = ids.includes(selected) ? selected : "";
    const visible = filterReports(reports, filter.value);
    $("bugReportCount").textContent = `(${visible.length})`;
    const list = $("bugReportList");
    if (!visible.length) {
      list.innerHTML = '<p class="bug-report-empty">該当する報告はありません。</p>';
      return;
    }
    list.innerHTML = visible.map((report) => {
      const current = statuses.find((status) => status.value === report.status) || statuses[0];
      const control = isAdmin()
        ? `<label class="bug-report-status-label">対応状況
            <select class="bug-report-status" data-status="${current.value}" data-report-status="${escape(report.id)}" aria-label="${escape(report.title)}の対応状況">
              ${statuses.map((status) => `<option value="${status.value}" ${status.value === current.value ? "selected" : ""}>${status.label}</option>`).join("")}
            </select></label>`
        : `<span class="bug-report-status-badge" data-status="${current.value}">${current.label}</span>`;
      const date = report.reportedAt ? new Date(report.reportedAt).toLocaleString("ja-JP", {
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
      }) : "日時不明";
      return `<article class="bug-report-card">
        <div class="bug-report-card-head"><h4>${escape(report.title)}</h4>${control}</div>
        <div class="bug-report-meta"><span>${escape(appNames[reportApp(report)] || reportApp(report))}</span>
          <span>報告者: ${escape(report.reporter || "ゲスト")}</span>
          <span>${escape(report.appVersion || "バージョン不明")}</span><time>${escape(date)}</time></div>
        <p class="bug-report-description">${escape(report.description)}</p>
        ${report.reproductionSteps ? `<div class="bug-report-extra"><strong>再現手順</strong><p>${escape(report.reproductionSteps)}</p></div>` : ""}
        ${report.expectedBehavior ? `<div class="bug-report-extra"><strong>期待した動作</strong><p>${escape(report.expectedBehavior)}</p></div>` : ""}
      </article>`;
    }).join("");
    list.querySelectorAll("[data-report-status]").forEach((select) => {
      select.addEventListener("change", async () => {
        if (!isAdmin() || !statuses.some((status) => status.value === select.value)) return;
        select.disabled = true;
        sync("同期中...", true);
        try {
          await setStatus(select.dataset.reportStatus, select.value);
          sync("Firestore同期済み", false);
          notify("対応状況を更新しました");
        } catch (error) {
          console.error(error);
          sync("同期エラー", false);
          notify("対応状況を更新できませんでした");
          render();
        } finally {
          select.disabled = false;
        }
      });
    });
  }

  function selectTab(name) {
    const form = name === "form";
    for (const [id, active] of [["bugReportFormTab", form], ["bugReportListTab", !form]]) {
      const tab = $(id);
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    }
    $("bugReportFormPanel").hidden = !form;
    $("bugReportListPanel").hidden = form;
    if (!form) render();
  }

  $("bugReportAppFilter").addEventListener("change", render);
  $("bugReportTabs").addEventListener("click", (event) => {
    const tab = event.target.closest("[data-report-tab]");
    if (tab) selectTab(tab.dataset.reportTab);
  });
  $("bugReportTabs").addEventListener("keydown", (event) => {
    const tab = event.target.closest("[data-report-tab]");
    if (!tab) return;
    const tabs = [...$("bugReportTabs").querySelectorAll("[data-report-tab]")];
    let index = tabs.indexOf(tab);
    if (event.key === "ArrowRight") index = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") index = (index + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = tabs.length - 1;
    else return;
    event.preventDefault();
    tabs[index].focus();
    selectTab(tabs[index].dataset.reportTab);
  });
  $("bugReportForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (isGuest()) return;
    const title = $("bugReportTitle").value.trim();
    const description = $("bugReportDescription").value.trim();
    if (!title || !description) {
      notify("タイトルと内容を入力してください");
      return;
    }
    const button = $("submitBugReportBtn");
    button.disabled = true;
    sync("同期中...", true);
    try {
      await create({
        title, description, reproductionSteps: $("bugReportSteps").value.trim(),
        expectedBehavior: $("bugReportExpected").value.trim(), reporter: getUser(),
        appVersion, appId
      });
      $("bugReportForm").reset();
      sync("Firestore同期済み", false);
      notify("Reportを送信しました");
    } catch (error) {
      console.error(error);
      sync("同期エラー", false);
      notify("Reportを送信できませんでした");
    } finally {
      button.disabled = false;
    }
  });

  return {
    open() {
      if (isGuest()) {
        notify("ログインするとReportを利用できます");
        return;
      }
      selectTab("form");
      open();
    },
    setReports(next) { reports = next; render(); },
    refreshSession() {
      if (isGuest()) close();
      else render();
    }
  };
}
