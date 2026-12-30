import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "node:util";
import type { Address, Hex } from "viem";
// @ts-expect-error Node's type-stripping runner requires the source extension.
import { createZamaEncryptor } from "./zamaEncryption.ts";

const sender: Address = "0x1111111111111111111111111111111111111111";
const vaultAddress: Address = "0x2222222222222222222222222222222222222222";
const maxUint64 = (1n << 64n) - 1n;
const handle: Hex = `0x${"ab".repeat(32)}`;
const inputProof: Hex = "0x01fe";
const result = { encryptedValues: [handle], inputProof };
const options: Parameters<typeof createZamaEncryptor>[0] = {
  chainId: 97,
  vaultAddress,
  getSender: async () => sender,
  isCurrent: () => true,
  encrypt: async () => result,
};

test("encrypts both uint64 boundaries for the current sender and Vault", async () => {
  const inputs: unknown[] = [];
  const encrypt = createZamaEncryptor({
    ...options,
    encrypt: async (input) => {
      inputs.push(input);
      return result;
    },
  });
  const values = [0n, maxUint64];
  for (const value of values) assert.deepEqual(await encrypt(value), { handle, inputProof });
  assert.deepEqual(inputs, values.map((value) => ({ sender, vaultAddress, value })));
});

test("rejects invalid inputs before calling the encryption provider", async () => {
  let calls = 0;
  const guarded = {
    ...options,
    encrypt: async () => {
      calls += 1;
      return result;
    },
  };
  const encrypt = createZamaEncryptor(guarded);
  for (const value of [-1n, maxUint64 + 1n, 1 as unknown as bigint]) {
    await assert.rejects(encrypt(value));
  }
  for (const chainId of [56, 1]) await assert.rejects(createZamaEncryptor({ ...guarded, chainId })(1n));
  for (const address of ["0x1234", `0x${"0".repeat(40)}`] as const) {
    await assert.rejects(createZamaEncryptor({ ...guarded, vaultAddress: address })(1n));
    await assert.rejects(createZamaEncryptor({ ...guarded, getSender: async () => address })(1n));
  }
  await assert.rejects(createZamaEncryptor({ ...guarded, isCurrent: () => false })(1n));
  assert.equal(calls, 0);
});

test("discards a result if the Vault context or wallet changes during encryption", async () => {
  for (const change of ["context", "wallet"]) {
    let current = true;
    let account = sender;
    const encrypt = createZamaEncryptor({
      ...options,
      isCurrent: () => current,
      getSender: async () => account,
      encrypt: async () => {
        if (change === "context") current = false;
        else account = "0x3333333333333333333333333333333333333333";
        return result;
      },
    });
    await assert.rejects(encrypt(1n));
  }
});

test("requires a single nonzero bytes32 handle and a nonzero whole-byte proof", async () => {
  const invalidResults: (typeof result)[] = [
    { encryptedValues: [], inputProof },
    { encryptedValues: [handle, handle], inputProof },
    { encryptedValues: ["0x01"], inputProof },
    { encryptedValues: [`${handle}ff`], inputProof },
    { encryptedValues: [`0x${"00".repeat(32)}`], inputProof },
    { encryptedValues: [`0x${"xx".repeat(32)}`], inputProof },
  ];
  for (const proof of ["0x", "0x0000", "0x123", "0xzz"] as const) {
    invalidResults.push({ encryptedValues: [handle], inputProof: proof });
  }
  for (const invalid of invalidResults) {
    const encrypt = createZamaEncryptor({ ...options, encrypt: async () => invalid });
    await assert.rejects(encrypt(1n));
  }
});

test("blocks concurrent encryption requests, redacts provider errors and permits a retry", async () => {
  const pending = Promise.withResolvers<typeof result>();
  let calls = 0;
  const encrypt = createZamaEncryptor({
    ...options,
    encrypt: async () => {
      calls += 1;
      return calls === 1 ? pending.promise : result;
    },
  });
  const first = encrypt(1n);
  await assert.rejects(encrypt(1n));
  assert.equal(calls, 1);
  pending.reject(new Error("sensitive input value"));
  await assert.rejects(first, (error) => {
    assert.doesNotMatch(inspect(error), /sensitive input value/);
    return true;
  });
  assert.deepEqual(await encrypt(2n), { handle, inputProof });
  assert.equal(calls, 2);
});
