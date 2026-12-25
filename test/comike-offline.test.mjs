import test from "node:test";
import assert from "node:assert/strict";
import { decodeData, encodeData } from "../comike-log/offline.mjs";

test("offline snapshots preserve timestamp precision and restore display ordering", () => {
  const timestamp = { seconds: 123, nanoseconds: 123456789, toMillis() { return 123123.456789; } };
  const encoded = encodeData({ plans: [{ updatedAt: timestamp, createdAt: timestamp }] });
  assert.deepEqual(encoded.plans[0].updatedAt, { __comikeTimestamp: { seconds: 123, nanoseconds: 123456789 } });
  const decoded = decodeData(structuredClone(encoded));
  assert.equal(decoded.plans[0].createdAt.toMillis(), timestamp.toMillis());
});
