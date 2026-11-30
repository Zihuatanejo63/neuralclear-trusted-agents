import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalStringify, toCanonicalValue } from "../src/canonical.js";

test("canonical: key insertion order does not affect output (nested)", () => {
  const a = { b: 2, a: 1, nested: { z: [1, 2], y: { q: true, p: null } } };
  const b = { nested: { y: { p: null, q: true }, z: [1, 2] }, a: 1, b: 2 };
  assert.equal(canonicalStringify(a), canonicalStringify(b));
  assert.equal(
    canonicalStringify(a),
    '{"a":1,"b":2,"nested":{"y":{"p":null,"q":true},"z":[1,2]}}',
  );
});

test("canonical: arrays preserve order", () => {
  assert.equal(canonicalStringify([3, 1, 2]), "[3,1,2]");
  assert.notEqual(canonicalStringify([1, 2]), canonicalStringify([2, 1]));
  assert.equal(
    canonicalStringify([{ b: 1, a: 2 }, { d: 3, c: 4 }]),
    '[{"a":2,"b":1},{"c":4,"d":3}]',
  );
});

test("canonical: undefined object values are dropped", () => {
  assert.equal(canonicalStringify({ a: 1, b: undefined, c: { d: undefined } }), '{"a":1,"c":{}}');
  assert.deepEqual(toCanonicalValue({ x: undefined }), {});
});

test("canonical: bigint encodes as { $bigint: <decimal> }", () => {
  assert.deepEqual(toCanonicalValue(650_000n), { $bigint: "650000" });
  assert.deepEqual(toCanonicalValue(-5n), { $bigint: "-5" });
  assert.equal(
    canonicalStringify({ amount: 770_000n, list: [1n, 0n] }),
    '{"amount":{"$bigint":"770000"},"list":[{"$bigint":"1"},{"$bigint":"0"}]}',
  );
  // Does not throw, unlike plain JSON.stringify on a bigint.
  assert.throws(() => JSON.stringify({ a: 1n }));
});

test("canonical: primitives pass through", () => {
  assert.equal(canonicalStringify("s"), '"s"');
  assert.equal(canonicalStringify(42), "42");
  assert.equal(canonicalStringify(null), "null");
  assert.equal(canonicalStringify(false), "false");
});

// OBSERVATION (suspected weakness, see PR summary): a bigint and a plain object
// shaped like its encoding canonicalise to the same string, so hashes/signatures
// cannot distinguish them. This test documents current behaviour.
test("canonical: bigint encoding collides with literal { $bigint } object (documented)", () => {
  assert.equal(canonicalStringify(5n), canonicalStringify({ $bigint: "5" }));
});

// OBSERVATION (suspected weakness, see PR summary): non-plain objects such as
// Date and Map have no own enumerable entries, so they canonicalise to {}.
// Two different dates therefore produce the same canonical string.
test("canonical: Date and Map collapse to {} (documented)", () => {
  assert.equal(canonicalStringify(new Date(0)), "{}");
  assert.equal(canonicalStringify(new Date(0)), canonicalStringify(new Date(1)));
  assert.equal(canonicalStringify(new Map([["a", 1]])), "{}");
});
