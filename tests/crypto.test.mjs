import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import { decryptData, encryptData, generateEncryptionKey } from "../src/crypto/aes-gcm.js";

const decodeBase64Url = (value) =>
  Buffer.from(value.replaceAll("-", "+").replaceAll("_", "/"), "base64");

test("generates an AES-128 key using the Excalidraw JWK encoding", async () => {
  const key = await generateEncryptionKey();
  const decoded = decodeBase64Url(key);

  assert.equal(decoded.byteLength, 16);
  assert.match(key, /^[A-Za-z0-9_-]{22}$/);
});

test("matches the AES-128-GCM zero-length NIST test vector", async () => {
  const key = Buffer.alloc(16).toString("base64url");
  const originalGetRandomValues = webcrypto.getRandomValues;
  webcrypto.getRandomValues = (bytes) => bytes.fill(0);
  let encryptedBuffer;
  try {
    ({ encryptedBuffer } = await encryptData(key, new Uint8Array()));
  } finally {
    webcrypto.getRandomValues = originalGetRandomValues;
  }

  assert.equal(
    Buffer.from(encryptedBuffer).toString("hex"),
    "58e2fccefa7e3061367f1d57a4e7455a",
  );
});

test("does not allow callers to choose or reuse an AES-GCM IV", async () => {
  const key = await generateEncryptionKey();
  const generatedIV = new Uint8Array(12).fill(3);
  const suppliedIV = new Uint8Array(12).fill(7);
  const originalGetRandomValues = webcrypto.getRandomValues;
  webcrypto.getRandomValues = (bytes) => { bytes.set(generatedIV); return bytes; };
  let result;
  try {
    result = await encryptData(key, "nonce policy", suppliedIV);
  } finally {
    webcrypto.getRandomValues = originalGetRandomValues;
  }

  assert.deepEqual(result.iv, generatedIV);
});

test("uses the same ciphertext and tag layout as Web Crypto AES-GCM", async () => {
  const keyBytes = Uint8Array.from({ length: 16 }, (_, index) => index);
  const key = Buffer.from(keyBytes).toString("base64url");
  const iv = Uint8Array.from({ length: 12 }, (_, index) => index + 32);
  const plaintext = new TextEncoder().encode("Excalidraw encrypted room payload");
  const cryptoKey = await webcrypto.subtle.importKey(
    "jwk",
    {
      alg: "A128GCM",
      ext: true,
      k: key,
      key_ops: ["encrypt", "decrypt"],
      kty: "oct",
    },
    { name: "AES-GCM", length: 128 },
    false,
    ["encrypt"],
  );
  const expected = await webcrypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    plaintext,
  );
  const originalGetRandomValues = webcrypto.getRandomValues;
  webcrypto.getRandomValues = (bytes) => { bytes.set(iv); return bytes; };
  let actual;
  try {
    actual = await encryptData(key, plaintext);
  } finally {
    webcrypto.getRandomValues = originalGetRandomValues;
  }

  assert.deepEqual(Buffer.from(actual.encryptedBuffer), Buffer.from(expected));
  assert.deepEqual(actual.iv, iv);
});

test("round-trips strings and byte arrays", async () => {
  const key = await generateEncryptionKey();
  const stringValue = await encryptData(key, "local Excalidraw payload");
  const decryptedString = await decryptData(
    stringValue.iv,
    stringValue.encryptedBuffer,
    key,
  );
  assert.equal(new TextDecoder().decode(decryptedString), "local Excalidraw payload");

  const bytes = Uint8Array.from([0, 1, 2, 127, 128, 255]);
  const encryptedBytes = await encryptData(key, bytes);
  const decryptedBytes = await decryptData(
    encryptedBytes.iv,
    encryptedBytes.encryptedBuffer,
    key,
  );
  assert.deepEqual(new Uint8Array(decryptedBytes), bytes);
});

test("rejects ciphertext whose authentication tag was changed", async () => {
  const key = await generateEncryptionKey();
  const { iv, encryptedBuffer } = await encryptData(key, "authenticated content");
  const tampered = new Uint8Array(encryptedBuffer.slice(0));
  tampered[tampered.length - 1] ^= 1;

  await assert.rejects(decryptData(iv, tampered, key));
});
