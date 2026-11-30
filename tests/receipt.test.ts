import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ReceiptSigner,
  receiptHash,
  verifyReceipt,
  type ReceiptPayload,
  type SignedReceipt,
} from "../src/receipt.js";

function payload(): ReceiptPayload {
  return {
    receiptId: "rcpt-test-001",
    batchId: "batch-test-001",
    payer: "payer-account",
    payee: "payee-account",
    grossMicroCcd: 770_000n,
    netMicroCcd: 650_000n,
    obligationsCount: 12,
    auditHeadHash: "a".repeat(64),
    txHash: null,
    explorerUrl: null,
    issuedAt: "2026-01-01T00:00:00.000Z",
  };
}

const mutations: Record<keyof ReceiptPayload, (p: ReceiptPayload) => void> = {
  receiptId: (p) => (p.receiptId = "rcpt-test-002"),
  batchId: (p) => (p.batchId = "batch-test-002"),
  payer: (p) => (p.payer = "someone-else"),
  payee: (p) => (p.payee = "someone-else"),
  grossMicroCcd: (p) => (p.grossMicroCcd = 770_001n),
  netMicroCcd: (p) => (p.netMicroCcd = 649_999n),
  obligationsCount: (p) => (p.obligationsCount = 11),
  auditHeadHash: (p) => (p.auditHeadHash = "b".repeat(64)),
  txHash: (p) => (p.txHash = "c".repeat(64)),
  explorerUrl: (p) => (p.explorerUrl = "https://example.invalid/tx"),
  issuedAt: (p) => (p.issuedAt = "2026-01-01T00:00:01.000Z"),
};

function cloneReceipt(r: SignedReceipt): SignedReceipt {
  return { ...r, payload: { ...r.payload } };
}

test("receipt: signed receipt verifies", () => {
  const signer = ReceiptSigner.generate();
  const receipt = signer.sign(payload());
  assert.match(receipt.signerPublicKeyHex, /^[0-9a-f]{64}$/);
  assert.equal(receipt.signerPublicKeyHex, signer.publicKeyHex);
  assert.equal(verifyReceipt(receipt), true);
});

test("receipt: verification is independent of payload key order", () => {
  const receipt = ReceiptSigner.generate().sign(payload());
  const reordered = Object.fromEntries(
    Object.entries(receipt.payload).reverse(),
  ) as unknown as ReceiptPayload;
  assert.equal(verifyReceipt({ ...receipt, payload: reordered }), true);
});

test("receipt: mutating any payload field after signing fails verification", () => {
  const receipt = ReceiptSigner.generate().sign(payload());
  for (const [field, mutate] of Object.entries(mutations)) {
    const tampered = cloneReceipt(receipt);
    mutate(tampered.payload);
    assert.equal(verifyReceipt(tampered), false, `field ${field}`);
  }
  assert.equal(verifyReceipt(receipt), true);
});

test("receipt: wrong key, corrupted signature or malformed key fails verification", () => {
  const receipt = ReceiptSigner.generate().sign(payload());
  const other = ReceiptSigner.generate();
  assert.equal(verifyReceipt({ ...receipt, signerPublicKeyHex: other.publicKeyHex }), false);

  const sig = Buffer.from(receipt.signatureBase64, "base64");
  sig[0] ^= 0x01;
  assert.equal(verifyReceipt({ ...receipt, signatureBase64: sig.toString("base64") }), false);

  assert.equal(verifyReceipt({ ...receipt, signerPublicKeyHex: "abcd" }), false);
  assert.equal(verifyReceipt({ ...receipt, signerPublicKeyHex: "zz".repeat(32) }), false);
});

test("receipt: receiptHash is stable and changes with the payload", () => {
  const receipt = ReceiptSigner.generate().sign(payload());
  const h = receiptHash(receipt);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.equal(receiptHash(receipt), h);
  assert.equal(receiptHash(cloneReceipt(receipt)), h);

  for (const [field, mutate] of Object.entries(mutations)) {
    const changed = cloneReceipt(receipt);
    mutate(changed.payload);
    assert.notEqual(receiptHash(changed), h, `field ${field}`);
  }
});

test("receipt: two signers produce different public keys (throwaway keys)", () => {
  assert.notEqual(ReceiptSigner.generate().publicKeyHex, ReceiptSigner.generate().publicKeyHex);
});
