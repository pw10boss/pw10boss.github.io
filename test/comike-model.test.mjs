import test from "node:test";
import assert from "node:assert/strict";
import { calculateBudget, parseLocations, parsePrice, safeExternalUrl } from "../comike-log/model.mjs";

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
