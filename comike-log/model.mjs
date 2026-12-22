export const DENOMINATIONS = [10000, 5000, 1000, 500, 100, 50, 10, 5, 1];

export function yen(value) {
  return `¥${Number(value).toLocaleString("ja-JP")}`;
}

export function parsePrice(value) {
  const text = String(value).trim();
  if (!/^\d+$/.test(text)) throw new Error("金額は0以上の整数で入力してください");
  const price = Number(text);
  if (!Number.isSafeInteger(price) || price > 10000000) throw new Error("金額は1,000万円以下で入力してください");
  return price;
}

export function parseEdition(value) {
  if (!["", "new", "existing"].includes(value)) throw new Error("新刊・既刊を確認してください");
  return value;
}

export function editionLabel(value) {
  if (value === "new") return "新刊";
  if (value === "existing") return "既刊";
  return "";
}

export function compareNewFirst(first, second) {
  return Number(second?.edition === "new") - Number(first?.edition === "new");
}

export function productHistory(plans, productId) {
  return plans.filter((plan) => plan.productId === productId &&
    ["planned", "bought", "soldout"].includes(plan.status))
    .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
}

const nameCollator = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

export function compareNames(first, second) {
  return nameCollator.compare(first.name, second.name);
}

export function nameIncludes(name, search) {
  const normalize = (value) => String(value ?? "").normalize("NFKC").toLowerCase().trim()
    .replace(/[ァ-ヶ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0x60));
  const term = normalize(search);
  return Boolean(term) && normalize(name).includes(term);
}

export function parseLocations(text) {
  return [...new Set(String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
}

export function formatDayLocations(rows, dayCount) {
  if (!Number.isInteger(dayCount) || dayCount < 2 || dayCount > 10 || !rows.length) {
    throw new Error("参加日を選択してください");
  }
  return [...new Set(rows.map(({ day, location }) => {
    const number = Number(day);
    if (!Number.isInteger(number) || number < 1 || number > dayCount) throw new Error("開催日数内の参加日を選択してください");
    const value = String(location).trim();
    if (/[\r\n]/.test(value)) throw new Error("配置は1行で入力してください");
    return `${number}日目${value ? ` ${value}` : ""}`;
  }))];
}

export function locationsForDay(locations, day) {
  return (locations || []).filter((location) => {
    const match = String(location).normalize("NFKC").match(/^\s*(\d{1,2})日目(?:\s|$)/);
    return match && Number(match[1]) === day;
  });
}

function normalizeCircleLabel(value) {
  return String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function sameCircleIdentity(first, second) {
  return normalizeCircleLabel(first.name) === normalizeCircleLabel(second.name) &&
    normalizeCircleLabel(first.author) === normalizeCircleLabel(second.author);
}

export function calculateBudget(plans) {
  const circles = new Map();
  let total = 0;
  let remaining = 0;
  for (const plan of plans) {
    const price = parsePrice(plan.price);
    total += price;
    if (plan.status !== "bought") remaining += price;
    circles.set(plan.eventCircleId, (circles.get(plan.eventCircleId) || 0) + price);
  }
  const denominations = Object.fromEntries(DENOMINATIONS.map((value) => [value, 0]));
  for (const amount of circles.values()) {
    let rest = amount;
    for (const value of DENOMINATIONS) {
      denominations[value] += Math.floor(rest / value);
      rest %= value;
    }
  }
  return { total, remaining, denominations };
}

export function safeExternalUrl(value) {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
