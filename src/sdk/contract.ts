import { size, stringToHex, type Hex } from "viem";

export type { ContractEventRequest, ContractReadRequest, ContractWriteRequest, SimulateResult, TxReceipt } from "./types";

/** Encode a TAPEX public farm code for bytes8 and uint256 arguments. */
export function encodeVaultAssemblyFarmCode(publicCode: string): { code: Hex; id: bigint } {
  const code = stringToHex(publicCode);
  if (size(code) !== 8) throw new Error("vault-assembly/invalid-farm-code");
  return { code, id: BigInt(code) };
}
