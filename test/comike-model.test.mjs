import test from "node:test";
import assert from "node:assert/strict";
import { calculateBudget, compareEventCircles, compareEventDates, compareNames, compareNewFirst, defaultEventDay, displayLocationPairs, editionLabel, eventDatePassed, eventDates, formatDayLocations, formatLocationPairs, formatOfflineNote, getLocationPairs, locationPairLabel, locationPairsFromLocations, locationsForDay, nameIncludes, parseEdition, parseLocations, parsePrice, parsePriority, plansComplete, productHistory, sameCircleIdentity, safeExternalUrl } from "../comike-log/model.mjs";

test("offline note lists active event circles with day-specific placements and purchase statuses", () => {
  const note = formatOfflineNote({
    events: [{ id: "e", name: "冬イベント", eventType: "multi", startDate: "2026-12-29", endDate: "2026-12-31" },
      { id: "deleted", name: "削除イベント", deletedAt: true }],
    circles: [{ id: "c", name: "さくら", author: "作者" }, { id: "empty", name: "あおい" }, { id: "deleted", name: "削除サークル", deletedAt: true }],
    eventCircles: [{ id: "ec", eventId: "e", circleId: "c", locationPairs: [
      { day: 1, location1: "東A", location2: "10b" }, { day: 2, location1: "", location2: "" }
    ], locations: ["1日目 東A-10b", "3日目 西1"] },
    { id: "empty", eventId: "e", circleId: "empty" },
    { id: "removed", eventId: "e", circleId: "c", deletedAt: true },
    { id: "hidden", eventId: "e", circleId: "deleted" },
    { id: "hidden-event", eventId: "deleted", circleId: "c" }],
    products: [{ id: "p", name: "新刊" }, { id: "q", name: "既刊" }],
    plans: [{ eventId: "e", eventCircleId: "ec", productId: "p", day: 1, price: 500, status: "planned" },
      { eventId: "e", eventCircleId: "ec", productId: "q", day: 2, price: 1000, status: "bought" },
      { eventId: "e", eventCircleId: "ec", productId: "q", day: 3, price: 0, status: "soldout" }]
  });
  assert.match(note, /冬イベント.*2026-12-29〜2026-12-31/);
  assert.match(note, /［1日目］[\s\S]*配置: 東A 10b\n・新刊 \/ ¥500（未購入）/);
  assert.match(note, /［2日目］[\s\S]*配置: 未登録\n・既刊 \/ ¥1,000（購入済み）/);
  assert.match(note, /［3日目］[\s\S]*配置: 西1\n・既刊 \/ ¥0（完売）/);
  assert.match(note, /［参加日未設定］/);
  assert.match(note, /あおい[\s\S]*配置: 未登録\n購入予定なし/);
  assert.doesNotMatch(note, /削除イベント|削除サークル|東A-10b/);
});

test("offline note sorts each day's circles by placement, not name or priority", () => {
  const note = formatOfflineNote({
    events: [{ id: "e", name: "イベント", eventType: "multi" }],
    circles: [{ id: "a", name: "あおい" }, { id: "b", name: "さくら" }, { id: "c", name: "ひまわり" }],
    eventCircles: [
      { id: "a", eventId: "e", circleId: "a", priority: 1, locations: ["1日目 東A 10", "2日目 東A 1"] },
      { id: "b", eventId: "e", circleId: "b", locations: ["1日目 東A 2", "2日目 東A 10", "10日目 西1"] },
      { id: "c", eventId: "e", circleId: "c", locationPairs: [{ day: 1, location1: "", location2: "" }] }
    ],
    products: [{ id: "p", name: "新刊" }, { id: "q", name: "既刊" }],
    plans: [{ eventId: "e", eventCircleId: "a", productId: "p", day: 1, status: "planned" },
      { eventId: "e", eventCircleId: "a", productId: "q", day: 2, status: "bought" },
      { eventId: "e", eventCircleId: "c", productId: "p", status: "planned" }]
  });
  const day1 = note.slice(note.indexOf("［1日目］"), note.indexOf("［2日目］"));
  const day2 = note.slice(note.indexOf("［2日目］"), note.indexOf("［10日目］"));
  assert.ok(day1.indexOf("さくら") < day1.indexOf("あおい"));
  assert.ok(day1.indexOf("あおい") < day1.indexOf("ひまわり"));
  assert.match(day1, /新刊/);
  assert.doesNotMatch(day1, /既刊/);
  assert.ok(day2.indexOf("あおい") < day2.indexOf("さくら"));
  assert.match(day2, /既刊/);
  assert.doesNotMatch(day2, /新刊/);
  assert.ok(note.indexOf("［10日目］") < note.indexOf("［参加日未設定］"));
  assert.match(note.slice(note.indexOf("［参加日未設定］")), /ひまわり[\s\S]*新刊/);
});

test("offline note sorts single-day events by placement and leaves missing placements last", () => {
  const note = formatOfflineNote({
    events: [{ id: "e", name: "単日", eventType: "single" }],
    circles: [{ id: "a", name: "あおい" }, { id: "b", name: "さくら" }, { id: "c", name: "ひまわり" }],
    eventCircles: [{ id: "a", eventId: "e", circleId: "a", locations: ["東A 10"] },
      { id: "b", eventId: "e", circleId: "b", locations: ["東A 2"] },
      { id: "c", eventId: "e", circleId: "c" }],
    products: [], plans: []
  });
  assert.ok(note.indexOf("さくら") < note.indexOf("あおい"));
  assert.ok(note.indexOf("あおい") < note.indexOf("ひまわり"));
  assert.doesNotMatch(note, /参加日未設定/);
});

test("placement pairs are optional, display with a space, and retain legacy entries", () => {
  const pairs = formatLocationPairs([
    { location1: "東A", location2: "10b" },
    { location1: "西1", location2: "" },
    { location1: "", location2: "20a" },
    { location1: "", location2: "" }
  ], "single", 1);
  assert.deepEqual(pairs, [
    { day: 0, location1: "東A", location2: "10b" },
    { day: 0, location1: "西1", location2: "" },
    { day: 0, location1: "", location2: "20a" },
    { day: 0, location1: "", location2: "" }
  ]);
  assert.equal(locationPairLabel(pairs[0]), "東A 10b");
  assert.equal(locationPairLabel(pairs[1]), "西1");
  assert.equal(locationPairLabel(pairs[2]), "20a");
  assert.deepEqual(displayLocationPairs(pairs), ["東A 10b", "西1", "20a"]);
  const legacy = locationPairsFromLocations(["1日目 東A-10b", "2日目"]);
  assert.deepEqual(legacy, [
    { day: 1, location1: "東A-10b", location2: "" },
    { day: 2, location1: "", location2: "" }
  ]);
  assert.deepEqual(getLocationPairs([pairs[0]], ["東A-10b", "旧配置"]), [
    pairs[0], { day: 0, location1: "旧配置", location2: "" }
  ]);
  const existing = [{ day: 1, location1: "東A", location2: "10b" }];
  assert.deepEqual(getLocationPairs(existing, ["1日目 東A-10b", "2日目 西1"]), [
    existing[0], { day: 2, location1: "西1", location2: "" }
  ]);
  assert.deepEqual(displayLocationPairs(getLocationPairs(existing, ["1日目 東A-10b"])), ["1日目 東A 10b"]);
});

test("multi-day placement pairs require a valid day, but both placement fields stay optional", () => {
  assert.deepEqual(formatLocationPairs([
    { day: "2", location1: "西1", location2: "20a" },
    { day: "1", location1: "", location2: "" }
  ], "multi", 2), [
    { day: 2, location1: "西1", location2: "20a" },
    { day: 1, location1: "", location2: "" }
  ]);
  assert.throws(() => formatLocationPairs([{ day: "", location1: "", location2: "" }], "multi", 2), /参加日/);
  assert.throws(() => formatLocationPairs([{ location1: "A\nB", location2: "" }], "single", 1), /1行/);
});

test("event circles sort by priority then location, leaving unset priorities and locations last", () => {
  const circles = new Map([
    ["a", { name: "さくら", author: "あおい" }], ["b", { name: "あかね", author: "さくら" }],
    ["c", { name: "かえで", author: "" }]
  ]);
  const entries = [
    { id: "a", circleId: "a", locations: ["東A-10b", "東A-20"] },
    { id: "b", circleId: "b", locations: ["東Ａ-２b"] },
    { id: "c", circleId: "c", locations: [], priority: 1 }
  ];
  const sort = () => [...entries].sort((a, b) => compareEventCircles(a, b, circles)).map((item) => item.id);
  assert.deepEqual(sort(), ["c", "b", "a"]);
  entries[0].priority = 2;
  entries[1].priority = 2;
  assert.deepEqual(sort(), ["c", "b", "a"]);
  entries[0].priority = 1;
  assert.deepEqual(sort(), ["a", "c", "b"]);
  entries[1].priority = 0;
  assert.deepEqual(sort(), ["a", "c", "b"]);
  assert.deepEqual(entries[0].locations, ["東A-10b", "東A-20"]);
});

test("priority is optional and must be a positive safe integer", () => {
  assert.equal(parsePriority(""), null);
  assert.equal(parsePriority(null), null);
  assert.equal(parsePriority(" 10 "), 10);
  for (const value of ["0", "-1", "1.5", "1e2", "9007199254740992", "abc"]) {
    assert.throws(() => parsePriority(value), /1以上の整数/);
  }
});

test("multi-day location sorting uses the selected day and handles unset locations", () => {
  const circles = new Map([["a", { name: "あ" }], ["b", { name: "い" }], ["c", { name: "う" }]]);
  const entries = [
    { id: "a", circleId: "a", locations: ["1日目 東A-20", "2日目 東A-1"] },
    { id: "b", circleId: "b", locations: ["1日目 東A-2", "2日目 東A-10"] },
    { id: "c", circleId: "c", locations: ["1日目", "2日目 東A-3"] }
  ];
  const sort = (day) => [...entries].sort((a, b) => compareEventCircles(a, b, circles, day)).map((item) => item.id);
  assert.deepEqual(sort(1), ["b", "a", "c"]);
  assert.deepEqual(sort(2), ["a", "c", "b"]);
  entries[1].priority = 1;
  assert.deepEqual(sort(2), ["b", "a", "c"]);
});

test("events sort by newest start date, with undated and invalid events last", () => {
  const events = [{ id: "none" }, { id: "old", startDate: "2025-01-01" },
    { id: "invalid", startDate: "2025-02-29" }, { id: "new", startDate: "2026-01-01" },
    { id: "same", startDate: "2026-01-01" }];
  assert.deepEqual(events.sort(compareEventDates).map((event) => event.id), ["new", "same", "old", "none", "invalid"]);
});

test("circle completion requires at least one plan and every plan bought or sold out", () => {
  assert.equal(plansComplete([]), false);
  assert.equal(plansComplete([{ status: "bought" }, { status: "soldout" }]), true);
  assert.equal(plansComplete([{ status: "bought" }, { status: "planned" }]), false);
  assert.equal(plansComplete([{ status: "bought" }, {}]), false);
});

test("event dates use consecutive calendar days and expire at midnight in Japan", () => {
  assert.deepEqual(eventDates("2025-12-31", "2026-01-02", "multi"),
    { startDate: "2025-12-31", endDate: "2026-01-02", eventType: "multi", dayCount: 3 });
  assert.equal(eventDates("2024-02-29", "2024-02-29", "single").dayCount, 1);
  for (const [start, end, type] of [
    ["2025-02-29", "2025-02-29", "single"], ["2025-01-02", "2025-01-01", "multi"],
    ["2025-01-01", "2025-01-01", "multi"], ["2025-01-01", "2025-01-11", "multi"]
  ]) assert.throws(() => eventDates(start, end, type));
  assert.equal(eventDatePassed("2025-12-31", new Date("2025-12-31T14:59:59Z")), false);
  assert.equal(eventDatePassed("2025-12-31", new Date("2025-12-31T15:00:00Z")), true);
  assert.equal(eventDatePassed("", new Date()), false);
  assert.equal(eventDatePassed("2025-02-29", new Date("2026-01-01T00:00:00Z")), false);
});

test("the default event day follows the Japanese calendar and falls back to day one", () => {
  const event = { startDate: "2025-12-29", endDate: "2025-12-31", dayCount: 3 };
  for (const [timestamp, expected] of [
    ["2025-12-28T14:59:59Z", 1],
    ["2025-12-28T15:00:00Z", 1],
    ["2025-12-29T14:59:59Z", 1],
    ["2025-12-29T15:00:00Z", 2],
    ["2025-12-30T15:00:00Z", 3],
    ["2025-12-31T15:00:00Z", 1]
  ]) assert.equal(defaultEventDay(event, new Date(timestamp)), expected);
  assert.equal(defaultEventDay({ startDate: "2025-12-31", endDate: "2026-01-02", dayCount: 3 }, new Date("2026-01-01T00:00:00Z")), 2);
  assert.equal(defaultEventDay({ ...event, endDate: "2025-02-29" }, new Date("2025-12-30T00:00:00Z")), 1);
  assert.equal(defaultEventDay({ ...event, dayCount: 1 }, new Date("2025-12-30T00:00:00Z")), 1);
  assert.equal(defaultEventDay({}, new Date("2025-12-30T00:00:00Z")), 1);
});

test("product history includes each purchase state in event addition order", () => {
  const plans = [
    { eventId: "later", productId: "p", status: "planned", createdAt: { toMillis: () => 30 } },
    { eventId: "other", productId: "other", status: "bought" },
    { eventId: "first", productId: "p", status: "bought", createdAt: { toMillis: () => 10 } },
    { eventId: "middle", productId: "p", status: "soldout", createdAt: { toMillis: () => 20 } },
    { eventId: "invalid", productId: "p", status: "unknown" }
  ];
  assert.deepEqual(productHistory(plans, "p").map((plan) => plan.eventId), ["first", "middle", "later"]);
  assert.equal(plans[0].eventId, "later");
});

test("selection names sort in Japanese order and match normalized input", () => {
  const names = ["さくら", "あおい", "かぜ"].map((name) => ({ name })).sort(compareNames);
  assert.deepEqual(names.map((item) => item.name), ["あおい", "かぜ", "さくら"]);
  assert.equal(nameIncludes("サークルＡ", "さーくるa"), true);
  assert.equal(nameIncludes("あおい", ""), false);
  assert.equal(nameIncludes("あおい", "さくら"), false);
});

test("sums exact change per circle, not after combining the totals", () => {
  const result = calculateBudget([
    { eventCircleId: "a", price: 600, status: "bought" },
    { eventCircleId: "b", price: 1000, status: "soldout" }
  ]);
  assert.equal(result.total, 1600);
  assert.equal(result.remaining, 1000);
  assert.equal(result.denominations[1000], 1);
  assert.equal(result.denominations[500], 1);
  assert.equal(result.denominations[100], 1);
  const separate = calculateBudget([
    { eventCircleId: "a", price: 600 }, { eventCircleId: "b", price: 600 }
  ]);
  assert.equal(separate.denominations[500], 2);
  assert.equal(separate.denominations[100], 2);
  assert.equal(separate.denominations[1000], 0);
});

test("validates money, locations, and external links", () => {
  assert.equal(parsePrice("0"), 0);
  assert.throws(() => parsePrice("-1"));
  assert.throws(() => parsePrice("1.5"));
  assert.throws(() => parsePrice(""));
  assert.deepEqual(parseLocations("1日目 東A-10b\n2日目 西1\n1日目 東A-10b"), ["1日目 東A-10b", "2日目 西1"]);
  assert.equal(safeExternalUrl("javascript:alert(1)"), "");
});

test("circle names can repeat when their authors differ", () => {
  const circle = { name: "星空サークル", author: "作者A" };
  assert.equal(sameCircleIdentity(circle, { name: "星空サークル", author: "作者B" }), false);
  assert.equal(sameCircleIdentity(circle, { name: " 星空サークル ", author: "作者A" }), true);
  assert.equal(sameCircleIdentity({ name: "Circle", author: "Writer" }, { name: "circle", author: "writer" }), true);
});

test("product edition accepts new, existing and unspecified, including legacy products", () => {
  assert.equal(editionLabel(parseEdition("new")), "新刊");
  assert.equal(editionLabel(parseEdition("existing")), "既刊");
  assert.equal(editionLabel(parseEdition("")), "");
  assert.equal(editionLabel(undefined), "");
  assert.throws(() => parseEdition("invalid"), /新刊・既刊/);
});

test("new releases appear first without reordering other products", () => {
  const products = [
    { id: "existing", edition: "existing" }, { id: "unknown" },
    { id: "new1", edition: "new" }, { id: "new2", edition: "new" }
  ];
  assert.deepEqual([...products].sort(compareNewFirst).map((product) => product.id),
    ["new1", "new2", "existing", "unknown"]);
  assert.equal(compareNewFirst(undefined, products[2]), 1);
});

test("multi-day participation validates and filters days without confusing day 1 and day 10", () => {
  const locations = formatDayLocations([
    { day: "1", location: " 東A-10b " },
    { day: "10", location: "西B-20a" },
    { day: "1", location: "東A-10b" },
    { day: "2", location: "" }
  ], 10);
  assert.deepEqual(locations, ["1日目 東A-10b", "10日目 西B-20a", "2日目"]);
  assert.deepEqual(locationsForDay(locations, 1), ["1日目 東A-10b"]);
  assert.deepEqual(locationsForDay(locations, 10), ["10日目 西B-20a"]);
  assert.deepEqual(locationsForDay(locations, 3), []);
  assert.throws(() => formatDayLocations([], 2), /参加日/);
  assert.throws(() => formatDayLocations([{ day: "", location: "東A-10b" }], 2), /開催日数/);
  assert.throws(() => formatDayLocations([{ day: "3", location: "" }], 2), /開催日数/);
  assert.throws(() => formatDayLocations([{ day: "1", location: "" }], 11), /参加日/);
  assert.throws(() => formatDayLocations([{ day: "1", location: "東\n西" }], 2), /1行/);
});
