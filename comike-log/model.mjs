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

export function compareEventDates(first, second) {
  const date = (event) => {
    const value = event.startDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return "";
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : "";
  };
  const a = date(first), b = date(second);
  if (!a || !b) return Number(Boolean(b)) - Number(Boolean(a));
  return b.localeCompare(a);
}

export function plansComplete(plans) {
  return plans.length > 0 && plans.every((plan) => ["bought", "soldout"].includes(plan.status));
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

export function parsePriority(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) {
    throw new Error("優先度は1以上の整数で入力してください");
  }
  return number;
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

export function formatLocationPairs(rows, eventType, dayCount) {
  if (!["single", "multi"].includes(eventType) || !Array.isArray(rows) || !rows.length) {
    throw new Error("配置を確認してください");
  }
  const seen = new Set();
  return rows.map(({ day, location1, location2 }) => {
    const number = eventType === "multi" ? Number(day) : 0;
    if (eventType === "multi" && (!Number.isInteger(dayCount) || dayCount < 2 || dayCount > 10 ||
        !Number.isInteger(number) || number < 1 || number > dayCount)) {
      throw new Error("開催日数内の参加日を選択してください");
    }
    const first = String(location1 ?? "").trim();
    const second = String(location2 ?? "").trim();
    if (first.length > 200 || second.length > 200 || /[\r\n]/.test(first) || /[\r\n]/.test(second)) {
      throw new Error("配置はそれぞれ200文字以内の1行で入力してください");
    }
    const item = { day: number, location1: first, location2: second };
    const key = JSON.stringify(item);
    if (seen.has(key)) return null;
    seen.add(key);
    return item;
  }).filter(Boolean);
}

export function locationPairLabel(pair) {
  const first = String(pair?.location1 ?? "").trim();
  const second = String(pair?.location2 ?? "").trim();
  return first && second ? `${first} ${second}` : first || second;
}

export function locationPairsFromLocations(locations = []) {
  return (Array.isArray(locations) ? locations : []).flatMap((value) =>
    String(value ?? "").split(/\r?\n/).map((text) => text.trim()).filter(Boolean).map((text) => {
      const match = text.match(/^(\d{1,2})日目(?:\s+(.*))?$/);
      return {
        day: match ? Number(match[1]) : 0,
        location1: match ? (match[2] || "").trim() : text,
        location2: ""
      };
    }));
}

export function getLocationPairs(locationPairs, locations = []) {
  const saved = Array.isArray(locationPairs) ? locationPairs.filter((pair) =>
    pair && Number.isInteger(pair.day) && pair.day >= 0 && pair.day <= 10 &&
    typeof pair.location1 === "string" && typeof pair.location2 === "string").map((pair) => ({
    day: pair.day, location1: pair.location1.trim(), location2: pair.location2.trim()
  })) : [];
  const represented = new Set(displayLocationPairs(saved));
  for (const pair of saved) {
    if (pair.location1 && pair.location2) {
      const label = `${pair.location1}-${pair.location2}`;
      represented.add(pair.day ? `${pair.day}日目 ${label}` : label);
    }
  }
  const unrepresented = (Array.isArray(locations) ? locations : []).flatMap((value) =>
    String(value ?? "").split(/\r?\n/).map((text) => text.trim()).filter((text) => text && !represented.has(text)));
  return [...saved, ...locationPairsFromLocations(unrepresented)];
}

export function displayLocationPairs(pairs) {
  return [...new Set(pairs.map((pair) => {
    const label = locationPairLabel(pair);
    return pair.day ? `${pair.day}日目${label ? ` ${label}` : ""}` : label;
  }).filter(Boolean))];
}

export function firstParticipationDay(entry) {
  const days = getLocationPairs(entry.locationPairs, entry.locations)
    .map((pair) => pair.day).filter((day) => Number.isInteger(day) && day > 0);
  return days.length ? Math.min(...days) : null;
}

export function locationsForDay(locations, day) {
  return (locations || []).filter((location) => {
    const match = String(location).normalize("NFKC").match(/^\s*(\d{1,2})日目(?:\s|$)/);
    return match && Number(match[1]) === day;
  });
}

export function eventOfflineData(data, eventId) {
  const event = data.events.find((item) => item.id === eventId && !item.deletedAt);
  if (!event) throw new Error("イベントが見つかりません。端末のデータは更新していません");
  const eventCircles = data.eventCircles.filter((item) => item.eventId === eventId);
  const plans = data.plans.filter((item) => item.eventId === eventId);
  const circleIds = new Set([...eventCircles.map((item) => item.circleId), ...plans.map((item) => item.circleId)]);
  const productIds = new Set(plans.map((item) => item.productId));
  return {
    events: [event],
    circles: data.circles.filter((item) => circleIds.has(item.id)),
    products: data.products.filter((item) => productIds.has(item.id)),
    eventCircles, plans, memos: []
  };
}

export function formatOfflineNote(data) {
  const circles = new Map(data.circles.filter((circle) => !circle.deletedAt).map((circle) => [circle.id, circle]));
  const products = new Map(data.products.map((product) => [product.id, product]));
  const statuses = { planned: "未購入", bought: "購入済み", soldout: "完売" };
  const sections = [];
  for (const event of data.events.filter((item) => !item.deletedAt).sort(compareEventDates)) {
    const entries = data.eventCircles.filter((entry) => !entry.deletedAt && entry.eventId === event.id && circles.has(entry.circleId));
    const dates = event.startDate ? `（${event.startDate}${event.endDate && event.endDate !== event.startDate ? `〜${event.endDate}` : ""}）` : "";
    const lines = [`【${event.name}】${dates}`];
    if (!entries.length) {
      sections.push(`${lines[0]}\n登録されたサークルはありません。`);
      continue;
    }
    const multiDay = event.eventType === "multi";
    const groups = new Map();
    for (const entry of entries) {
      const circle = circles.get(entry.circleId);
      const pairs = getLocationPairs(entry.locationPairs, entry.locations);
      const plans = data.plans.filter((plan) => plan.eventId === event.id && plan.eventCircleId === entry.id && Object.hasOwn(statuses, plan.status));
      const planDay = (plan) => Number.isInteger(plan.day) && plan.day > 0 && plan.day <= 10 ? plan.day : 0;
      const days = multiDay ? new Set([...pairs.map((pair) => pair.day), ...plans.map(planDay)]) : new Set([0]);
      if (!days.size) days.add(0);
      for (const day of days) {
        const dayPairs = multiDay ? pairs.filter((pair) => pair.day === day) : pairs;
        const locations = [...new Set(multiDay ? dayPairs.map(locationPairLabel).filter(Boolean) : displayLocationPairs(dayPairs))]
          .sort((a, b) => nameCollator.compare(a.normalize("NFKC"), b.normalize("NFKC")));
        const dayPlans = multiDay ? plans.filter((plan) => planDay(plan) === day) : plans;
        if (!groups.has(day)) groups.set(day, []);
        groups.get(day).push({ entry, circle, locations, plans: dayPlans });
      }
    }
    const days = [...groups.keys()].sort((a, b) => multiDay ? (a || Infinity) - (b || Infinity) : 0);
    for (const day of days) {
      if (multiDay) lines.push(`\n［${day ? `${day}日目` : "参加日未設定"}］`);
      const rows = groups.get(day).sort((a, b) => {
        const first = (a.locations[0] || "").normalize("NFKC");
        const second = (b.locations[0] || "").normalize("NFKC");
        return Number(!first) - Number(!second) || nameCollator.compare(first, second) ||
          compareNames(a.circle, b.circle) || nameCollator.compare(a.circle.author || "", b.circle.author || "") ||
          nameCollator.compare(a.entry.id, b.entry.id);
      });
      for (const { circle, locations, plans } of rows) {
        lines.push(`\n■ ${circle.name}${circle.author ? `（${circle.author}）` : ""}`);
        lines.push(`配置: ${locations.join(" / ") || "未登録"}`);
        if (!plans.length) lines.push("購入予定なし");
        for (const plan of plans) {
          const product = products.get(plan.productId);
          const price = Number.isSafeInteger(plan.price) && plan.price >= 0 ? ` / ${yen(plan.price)}` : "";
          lines.push(`・${product?.name || "不明な商品"}${price}（${statuses[plan.status]}）`);
        }
      }
    }
    sections.push(lines.join("\n"));
  }
  return sections.length ? `コミケ帳 購入リスト\n\n${sections.join("\n\n")}` : "コミケ帳 購入リスト\n\n登録されたイベントのサークルはありません。";
}

export function compareEventCircles(first, second, circles, day = 0) {
  const firstCircle = circles.get(first.circleId) || {};
  const secondCircle = circles.get(second.circleId) || {};
  const location = (entry) => {
    const values = day ? locationsForDay(entry.locations, day) : (entry.locations || []);
    return values.map((value) => {
      const text = String(value).normalize("NFKC");
      return (day ? text.replace(/^\s*\d{1,2}日目(?:\s+|$)/, "") : text).trim();
    })
      .filter(Boolean).sort(nameCollator.compare)[0] || "";
  };
  const compare = (a, b) => {
    const left = String(a || "").trim(), right = String(b || "").trim();
    return Number(!left) - Number(!right) || nameCollator.compare(left, right);
  };
  const priority = (entry) => Number.isSafeInteger(entry.priority) && entry.priority > 0 ? entry.priority : Infinity;
  const a = priority(first), b = priority(second);
  return (a === b ? 0 : a < b ? -1 : 1) || compare(location(first), location(second)) || compare(firstCircle.name, secondCircle.name) ||
    compare(firstCircle.author, secondCircle.author) || nameCollator.compare(first.id, second.id);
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

export function eventDates(startDate, endDate, type) {
  const parse = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("開催日を入力してください");
    const time = Date.parse(`${value}T00:00:00Z`);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error("開催日を確認してください");
    return time;
  };
  const start = parse(startDate);
  const end = parse(endDate);
  const dayCount = (end - start) / 86400000 + 1;
  if (!["single", "multi"].includes(type) || dayCount < (type === "multi" ? 2 : 1) ||
      dayCount > (type === "multi" ? 10 : 1)) throw new Error("開催日は単日または連続する2〜10日で指定してください");
  return { startDate, endDate, dayCount, eventType: type };
}

function japanDate(now) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function defaultEventDay(event, now = new Date()) {
  const parse = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return NaN;
    const time = Date.parse(`${value}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
  };
  const start = parse(event.startDate);
  const end = parse(event.endDate);
  const today = parse(japanDate(now));
  const day = (today - start) / 86400000 + 1;
  return Number.isInteger(day) && day >= 1 && day <= event.dayCount && today <= end ? day : 1;
}

export function eventDatePassed(endDate, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate || "")) return false;
  const time = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== endDate) return false;
  return endDate < japanDate(now);
}
