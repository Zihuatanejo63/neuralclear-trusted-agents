import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { AuditChain } from "../src/audit-chain.js";
import { canonicalStringify } from "../src/canonical.js";

const ZERO_HASH = "0".repeat(64);

/** Makes new Date().toISOString() return a deterministic increasing sequence. */
function fixClock(t: TestContext): void {
  let tick = 0;
  t.mock.method(Date.prototype, "toISOString", () => {
    const iso = `2026-01-01T00:00:${String(tick).padStart(2, "0")}.000Z`;
    tick++;
    return iso;
  });
}

function buildChain(): AuditChain {
  const chain = new AuditChain();
  chain.append("escrow.deposit", { amountMicroCcd: 1_000_000n, from: "buyer" });
  chain.append("delivery", { id: "obl-1", amountMicroCcd: 50_000n });
  chain.append("delivery", { id: "obl-2", amountMicroCcd: 120_000n, nested: { b: 1, a: 2 } });
  chain.append("settlement.net", { netMicroCcd: 650_000n });
  return chain;
}

test("audit-chain: genesis is seq 0 with zero prevHash; entries link to predecessor", () => {
  const chain = buildChain();
  const entries = chain.entries();
  assert.equal(entries.length, 5);
  assert.equal(entries[0].seq, 0);
  assert.equal(entries[0].prevHash, ZERO_HASH);
  for (let i = 1; i < entries.length; i++) {
    assert.equal(entries[i].seq, i);
    assert.equal(entries[i].prevHash, entries[i - 1].hash);
  }
  assert.equal(chain.headHash(), entries[entries.length - 1].hash);
  for (const e of entries) assert.match(e.hash, /^[0-9a-f]{64}$/);
});

test("audit-chain: entry hash matches documented formula", () => {
  const chain = buildChain();
  for (const e of chain.entries()) {
    const expected = createHash("sha256")
      .update(e.prevHash)
      .update(canonicalStringify({ seq: e.seq, kind: e.kind, at: e.at, data: e.data }))
      .digest("hex");
    assert.equal(e.hash, expected);
  }
});

test("audit-chain: verify() passes for an untouched chain", () => {
  assert.equal(new AuditChain().verify(), true);
  assert.equal(buildChain().verify(), true);
});

test("audit-chain: tampering with any entry's data is detected", () => {
  const n = buildChain().entries().length;
  for (let i = 0; i < n; i++) {
    const chain = buildChain();
    const entry = chain.entries()[i] as { data: Record<string, unknown> };
    entry.data.tampered = true;
    assert.equal(chain.verify(), false, `tamper at seq ${i}`);
  }
  const chain = buildChain();
  (chain.entries()[2].data as Record<string, unknown>).amountMicroCcd = 50_001n;
  assert.equal(chain.verify(), false);
});

test("audit-chain: tampering with kind, at, seq, prevHash or hash is detected", () => {
  const mutations: Array<(e: Record<string, unknown>) => void> = [
    (e) => (e.kind = "escrow.refund"),
    (e) => (e.at = "1999-01-01T00:00:00.000Z"),
    (e) => (e.seq = 99),
    (e) => (e.prevHash = ZERO_HASH),
    (e) => (e.hash = "f".repeat(64)),
  ];
  for (const [idx, mutate] of mutations.entries()) {
    const chain = buildChain();
    mutate(chain.entries()[2] as unknown as Record<string, unknown>);
    assert.equal(chain.verify(), false, `mutation ${idx}`);
  }
});

test("audit-chain: same content + same timestamps -> identical hashes", (t) => {
  fixClock(t);
  const first = buildChain().entries().map((e) => ({ at: e.at, hash: e.hash }));
  t.mock.restoreAll();
  fixClock(t);
  const second = buildChain().entries().map((e) => ({ at: e.at, hash: e.hash }));
  assert.equal(first[0].at, "2026-01-01T00:00:00.000Z");
  assert.deepEqual(second, first);
});

test("audit-chain: different timestamps -> different hashes", (t) => {
  fixClock(t);
  const first = buildChain().headHash();
  t.mock.restoreAll();
  t.mock.method(Date.prototype, "toISOString", () => "2030-06-01T00:00:00.000Z");
  const second = buildChain().headHash();
  assert.notEqual(second, first);
});

// OBSERVATION (suspected bug, see PR summary): append() stores the caller's
// data object by reference, so mutating that object after appending silently
// invalidates the chain. Documents current behaviour; not fixed here.
test("audit-chain: append() keeps caller's data by reference (documented)", () => {
  const chain = new AuditChain();
  const data: Record<string, unknown> = { amountMicroCcd: 10n };
  chain.append("delivery", data);
  assert.equal(chain.verify(), true);
  data.amountMicroCcd = 11n;
  assert.equal(chain.verify(), false);
});
