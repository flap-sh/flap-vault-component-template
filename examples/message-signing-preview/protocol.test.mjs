import assert from "node:assert/strict";
import { test } from "node:test";
import { isSignature, message, messageHex, readResult, testChain } from "./protocol.mjs";

test("fixed test-domain message uses UTF-8 bytes and chain 97", () => {
  assert.equal(Buffer.from(messageHex().slice(2), "hex").toString("utf8"), message);
  assert.equal(Number(testChain), 97);
  assert.match(message, /TEST ONLY/);
});

test("only returns allowed result fields for the matching request", () => {
  const data = { request: "a", status: "ready", fingerprint: "a".repeat(64), signature: "secret" };
  assert.equal(readResult(data, "b"), undefined);
  assert.equal(readResult({ ...data, fingerprint: "invalid" }, "a"), undefined);
  assert.deepEqual(readResult(data, "a"), { status: "ready", fingerprint: data.fingerprint });
  assert.deepEqual(readResult({ request: "a", status: "wrong-chain" }, "a"), { status: "wrong-chain" });
  assert.equal(readResult({ request: "a", status: "unknown" }, "a"), undefined);
  assert.equal(isSignature("0x" + "a".repeat(130)), true);
  assert.equal(isSignature("0x00"), false);
});
