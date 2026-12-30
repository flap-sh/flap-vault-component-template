import assert from "node:assert/strict";
import test from "node:test";
import { decodeFunctionData, encodeAbiParameters, parseAbi, parseAbiParameters } from "viem";
// @ts-expect-error Node's type-stripping runner needs the source extension.
import { previewSettlement, settlementHandles } from "./settlement.ts";

test("builds unsigned round 2 calldata in slot order and rejects inconsistent payouts", () => {
  const values = [6, 0n, 20337n, 19294n] as const;
  const result = {
    clearValues: Object.fromEntries(settlementHandles.map((handle, i) => [handle, values[i]]).reverse()),
    abiEncodedClearValues: encodeAbiParameters(parseAbiParameters("uint8,uint64,uint64,uint64"), values),
    decryptionProof: "0x1234" as const,
  };
  const { calldata } = previewSettlement(result);
  const abi = parseAbi(["function verifySelection(uint256, uint8, uint64[], bytes)"]);
  assert.equal(calldata.slice(0, 10), "0x8f2d653f");
  assert.deepEqual(decodeFunctionData({ abi, data: calldata }).args, [2n, 6, [0n, 20337n, 19294n], "0x1234"]);
  const clearValues = { ...result.clearValues, [settlementHandles[0]]: 1 };
  assert.throws(() => previewSettlement({ ...result, clearValues }), /inconsistent-settlement/);
});
