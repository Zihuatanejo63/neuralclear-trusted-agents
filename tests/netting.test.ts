import { test } from "node:test";
import assert from "node:assert/strict";
import { netObligations } from "../src/netting.js";
import type { Obligation } from "../src/types.js";

let counter = 0;
function obl(payer: string, payee: string, amountMicroCcd: bigint): Obligation {
  counter++;
  return {
    id: `obl-${counter}`,
    orderId: "order-test",
    payer,
    payee,
    amountMicroCcd,
    service: "test-service",
    deliveredAt: "2026-01-01T00:00:00.000Z",
  };
}

/** Deterministic Fisher-Yates shuffle with a fixed-seed LCG. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

test("netting: empty input -> zero gross, zero net, no transfers", () => {
  const r = netObligations([]);
  assert.equal(r.grossMicroCcd, 0n);
  assert.equal(r.netMicroCcd, 0n);
  assert.deepEqual(r.transfers, []);
  assert.equal(r.positions.size, 0);
});

test("netting: single obligation -> one transfer of the same amount", () => {
  const r = netObligations([obl("A", "B", 123_456n)]);
  assert.equal(r.grossMicroCcd, 123_456n);
  assert.equal(r.netMicroCcd, 123_456n);
  assert.deepEqual(r.transfers, [{ from: "A", to: "B", amountMicroCcd: 123_456n }]);
});

test("netting: demo batch -> gross 0.77 CCD, one transfer B->S of 0.65 CCD", () => {
  const B = "buyer";
  const S = "seller";
  const batch: Obligation[] = [
    ...Array.from({ length: 7 }, () => obl(B, S, 50_000n)),
    ...Array.from({ length: 3 }, () => obl(B, S, 120_000n)),
    ...Array.from({ length: 2 }, () => obl(S, B, 30_000n)),
  ];
  assert.equal(batch.length, 12);
  const r = netObligations(batch);
  assert.equal(r.grossMicroCcd, 770_000n);
  assert.equal(r.netMicroCcd, 650_000n);
  assert.deepEqual(r.transfers, [{ from: B, to: S, amountMicroCcd: 650_000n }]);
  assert.equal(r.positions.get(B), -650_000n);
  assert.equal(r.positions.get(S), 650_000n);
});

test("netting: circular A->B->C->A with equal amounts nets to zero transfers", () => {
  const r = netObligations([obl("A", "B", 10_000n), obl("B", "C", 10_000n), obl("C", "A", 10_000n)]);
  assert.equal(r.grossMicroCcd, 30_000n);
  assert.equal(r.netMicroCcd, 0n);
  assert.deepEqual(r.transfers, []);
  for (const pos of r.positions.values()) assert.equal(pos, 0n);
});

test("netting: multi-party batch conserves positions and is order-independent", () => {
  const batch: Obligation[] = [
    obl("alice", "bob", 400_000n),
    obl("bob", "carol", 150_000n),
    obl("carol", "dave", 90_000n),
    obl("dave", "alice", 60_000n),
    obl("erin", "bob", 75_000n),
    obl("alice", "carol", 30_000n),
    obl("bob", "erin", 20_000n),
    obl("dave", "erin", 5_000n),
    obl("carol", "alice", 10_000n),
  ];

  // Independently computed expected net positions (received - owed).
  const expected = new Map<string, bigint>();
  for (const o of batch) {
    expected.set(o.payer, (expected.get(o.payer) ?? 0n) - o.amountMicroCcd);
    expected.set(o.payee, (expected.get(o.payee) ?? 0n) + o.amountMicroCcd);
  }
  assert.ok(expected.size >= 4);

  const r = netObligations(batch);
  assert.equal(r.grossMicroCcd, batch.reduce((s, o) => s + o.amountMicroCcd, 0n));
  assert.deepEqual(r.positions, expected);

  assert.ok(r.transfers.length > 1, "multi-party case produces several transfers");
  const sumTransfers = r.transfers.reduce((s, t) => s + t.amountMicroCcd, 0n);
  assert.equal(sumTransfers, r.netMicroCcd);
  const totalOwed = [...expected.values()].filter((p) => p < 0n).reduce((s, p) => s - p, 0n);
  assert.equal(r.netMicroCcd, totalOwed);

  const paid = new Map<string, bigint>();
  const received = new Map<string, bigint>();
  for (const t of r.transfers) {
    assert.ok(t.amountMicroCcd > 0n);
    assert.notEqual(t.from, t.to);
    paid.set(t.from, (paid.get(t.from) ?? 0n) + t.amountMicroCcd);
    received.set(t.to, (received.get(t.to) ?? 0n) + t.amountMicroCcd);
  }
  for (const [account, pos] of expected) {
    if (pos < 0n) {
      assert.equal(paid.get(account), -pos, `debtor ${account} pays its net position`);
      assert.equal(received.get(account), undefined, `debtor ${account} receives nothing`);
    } else if (pos > 0n) {
      assert.equal(received.get(account), pos, `creditor ${account} receives its net position`);
      assert.equal(paid.get(account), undefined, `creditor ${account} pays nothing`);
    } else {
      assert.equal(paid.get(account), undefined);
      assert.equal(received.get(account), undefined);
    }
  }

  // Determinism and order-independence.
  assert.deepEqual(netObligations(batch).transfers, r.transfers);
  for (const seed of [1, 7, 42, 2026]) {
    const shuffledResult = netObligations(shuffled(batch, seed));
    assert.deepEqual(shuffledResult.transfers, r.transfers, `seed ${seed}`);
    assert.equal(shuffledResult.netMicroCcd, r.netMicroCcd);
    assert.equal(shuffledResult.grossMicroCcd, r.grossMicroCcd);
  }
});

test("netting: throws on non-positive amount", () => {
  assert.throws(() => netObligations([obl("A", "B", 0n)]), /non-positive amount/);
  assert.throws(() => netObligations([obl("A", "B", -1n)]), /non-positive amount/);
});

test("netting: throws on payer === payee", () => {
  assert.throws(() => netObligations([obl("A", "A", 10n)]), /payer === payee/);
});
