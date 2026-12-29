import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeAbiParameters, parseAbi, parseAbiParameters, zeroAddress, zeroHash, type Hex } from "viem";
// @ts-expect-error Node's type-stripping runner needs the source extension.
import { createZamaPublicDecryptor, type ZamaPublicDecrypt } from "./zamaPublic.ts";
// @ts-expect-error Node's type-stripping runner needs the source extension.
import { previewSettlement, settlementHandles as handles } from "../shell/localZamaSettlement.ts";

const vaultAddress = "0xD4f69Fa58b874450994f0D0123247CdaC21cEEd4";
const options = { chainId: 97, vaultAddress, isCurrent: () => true } as const;
const abi = parseAbi(["function verifySelection(uint256, uint8, uint64[], bytes)"]);

function fixture(mask = 6, payouts: [bigint, bigint, bigint] = [0n, 20337n, 19294n]) {
  const values = [mask, ...payouts];
  return {
    clearValues: Object.fromEntries(handles.map((h, i) => [h, values[i]] as const).reverse()),
    abiEncodedClearValues: encodeAbiParameters(parseAbiParameters("uint8,uint64,uint64,uint64"), [mask, ...payouts]),
    decryptionProof: "0x1234" as Hex,
  };
}

test("one immutable request preserves public handle order, masked zero, proof and calldata", async () => {
  const calls: (readonly Hex[])[] = [];
  const decrypt = createZamaPublicDecryptor({ ...options, decrypt: async ordered => {
    calls.push(ordered);
    return fixture();
  } });
  const input = [...handles];
  const pending = decrypt(input);
  input.reverse();
  const result = await pending;
  assert.deepEqual(calls, [handles]);
  assert.deepEqual(result, fixture());
  const { calldata } = previewSettlement(result);
  assert.equal(calldata.slice(0, 10), "0x8f2d653f");
  assert.deepEqual(decodeFunctionData({ abi, data: calldata }).args, [2n, 6, [0n, 20337n, 19294n], "0x1234"]);
});

test("preserves full uint64 precision, caller key casing and variable-length proofs", async () => {
  const max = (1n << 64n) - 1n;
  const first = `0x${handles[0].slice(2).toUpperCase()}` as Hex;
  const proof: Hex = `0x${"af".repeat(489)}`;
  const decrypt = createZamaPublicDecryptor({ ...options, decrypt: async () => ({
    ...fixture(1, [max, 0n, 0n]), decryptionProof: proof,
  }) });
  const result = await decrypt([first, ...handles.slice(1)]);
  assert.equal(result.clearValues[first], 1);
  assert.equal(result.clearValues[handles[1]], max);
  assert.equal(result.decryptionProof, proof);
});

test("keeps repeated public handles in their original positions in the proof", async () => {
  const list = [handles[2], handles[1], handles[2]];
  const decrypt = createZamaPublicDecryptor({
    ...options,
    decrypt: async ordered => {
      assert.deepEqual(ordered, list);
      return {
        clearValues: { [handles[1]]: 0n, [handles[2]]: 42n },
        abiEncodedClearValues: encodeAbiParameters(parseAbiParameters("uint64,uint64,uint64"), [42n, 0n, 42n]),
        decryptionProof: "0xabcd",
      };
    },
  });
  const { clearValues } = await decrypt(list);
  assert.deepEqual(list.map(handle => clearValues[handle]), [42n, 0n, 42n]);
});

test("rejects input bids, invalid outputs, other chains and oversized requests before contacting the host", async () => {
  let calls = 0;
  const decrypt = async () => { calls++; return fixture(); };
  const read = createZamaPublicDecryptor({ ...options, decrypt });
  const prefix = handles[0].slice(0, 44);
  const invalid: Hex[][] = [
    [], ["0x01"], [zeroHash], [`${prefix}0000000000000000610500` as Hex],
    [`${prefix}ff00000000000000380500` as Hex], [`${prefix}ff00000000000000610100` as Hex],
    [`${prefix}ff00000000000000610501` as Hex], Array(33).fill(handles[1]),
  ];
  for (const list of invalid) await assert.rejects(read(list), /invalid-handle/);
  await assert.rejects(createZamaPublicDecryptor({ ...options, chainId: 56, decrypt })(handles), /invalid-vault/);
  await assert.rejects(createZamaPublicDecryptor({ ...options, vaultAddress: zeroAddress, decrypt })(handles), /invalid-vault/);
  assert.equal(calls, 0);
});

test("rejects mismatched ABI, substituted handles, unsafe clear values and malformed proofs", async () => {
  const sample = fixture();
  const missing = { ...sample.clearValues };
  delete missing[handles[1]];
  const invalid: Awaited<ReturnType<ZamaPublicDecrypt>>[] = [
    { ...sample, abiEncodedClearValues: "0x12" },
    { ...sample, abiEncodedClearValues: fixture(6, [0n, 19294n, 20337n]).abiEncodedClearValues },
    { ...sample, clearValues: missing },
    { ...sample, clearValues: { ...missing, [zeroHash]: 0n } },
    { ...sample, clearValues: { ...sample.clearValues, [zeroHash]: 0n } },
  ];
  for (const value of [false, "0", -1n, 1n << 64n, Number.MAX_SAFE_INTEGER + 1, 0.1, undefined]) {
    invalid.push({ ...sample, clearValues: { ...sample.clearValues, [handles[1]]: value } });
  }
  for (const proof of ["0x", "0x00", "0xf", "0xzz"] as const) invalid.push({ ...sample, decryptionProof: proof });
  for (const result of invalid) {
    await assert.rejects(createZamaPublicDecryptor({ ...options, decrypt: async () => result })(handles), /zama\/invalid-/);
  }
  assert.throws(() => previewSettlement(fixture(1)), /inconsistent-settlement/);
});

test("rejects concurrent and stale reads, masks provider errors and allows retry", async () => {
  let current = true;
  const pending = Promise.withResolvers<ReturnType<typeof fixture>>();
  let calls = 0;
  const read = createZamaPublicDecryptor({
    ...options,
    isCurrent: () => current,
    decrypt: async () => {
      calls++;
      if (calls === 1) return pending.promise;
      if (calls === 2) throw new Error("relayer details");
      return fixture();
    },
  });
  const first = read(handles);
  await assert.rejects(read(handles), /decryption-pending/);
  current = false;
  pending.resolve(fixture());
  await assert.rejects(first, /context-changed/);
  await assert.rejects(read(handles), /context-changed/);
  current = true;
  await assert.rejects(read(handles), { message: "zama/decryption-failed" });
  assert.deepEqual(await read(handles), fixture());
  assert.equal(calls, 3);
});
