import { encodeFunctionData, parseAbi, type Hex } from "viem";

// Public AuctionSelectionComputed outputs for the demo Vault's closed round 2.
// The first handle is the winning mask, followed by the three payouts in slot order.
export const settlementHandles = [
  "0x8adfa45f915637c5366b987bdf548eca46b0151ec7ff00000000000000610200",
  "0xbbded469e0c8b0eeb79aee431f9107d802e2abdf31ff00000000000000610500",
  "0x37ea65bad25f2ca4b6d44ce1718bbb4cf0a776d121ff00000000000000610500",
  "0xa8426d8d9607be8475153fb6d84f19b04668f17816ff00000000000000610500",
] as const;

const settlementAbi = parseAbi([
  "function verifySelection(uint256 roundId, uint8 clearMask, uint64[] clearPayouts, bytes decryptionProof)",
]);

function unsignedValue(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "bigint" && value >= 0n && value < 1n << 64n) return value;
  throw new Error("zama/invalid-public-integer");
}

export function previewSettlement(result: {
  clearValues: Record<Hex, unknown>;
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
}) {
  const { clearValues, abiEncodedClearValues, decryptionProof } = result;
  const [mask, ...payouts] = settlementHandles.map((handle) => unsignedValue(clearValues[handle]));
  // Losing slots keep their zero payout so the indices still match the mask.
  if (mask > 7n || payouts.some((amount, slot) => (amount > 0n) !== Boolean(Number(mask) & (1 << slot)))) {
    throw new Error("zama/inconsistent-settlement");
  }
  const calldata = encodeFunctionData({
    abi: settlementAbi,
    functionName: "verifySelection",
    args: [2n, Number(mask), payouts, decryptionProof],
  });
  return { mask, payouts, decryptionProof, abiEncodedClearValues, calldata };
}
