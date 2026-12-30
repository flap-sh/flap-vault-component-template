import { hexToBytes, isAddress, isHex, sliceHex, type Address, type Hex } from "viem";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { isZamaVault } from "./zamaContext.ts";

export interface ZamaPublicValues {
  /** Keyed by the original handles. Use the request order when building a contract call. */
  clearValues: Record<Hex, bigint | number | boolean | Hex>;
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
}

// Validate the browser SDK's wider ClearValue union before exposing it to a component.
export type ZamaPublicDecrypt = (handles: readonly Hex[]) => Promise<{
  clearValues: Readonly<Record<Hex, unknown>>;
  abiEncodedClearValues: Hex;
  decryptionProof: Hex;
}>;

// FHEVM v0 handles encode the computation index, chain, type and version in the
// last 11 bytes. Only computed outputs (index ff) may enter public decryption.
// Zama still checks the on-chain public decryption ACL and the KMS signatures.
// FHE type IDs 0..8. Boolean takes two bits, type 1 is retired, type 7 is an address.
const widths = [2, 0, 8, 16, 32, 64, 128, 160, 256] as const;
const maxBits = 2048;

function readHandles(input: readonly Hex[], chainId: number) {
  if (!Array.isArray(input) || !input.length || input.length > maxBits / 2) throw new Error("zama/invalid-handles");
  let bits = 0;
  const handles: Hex[] = [];
  const types: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const handle = input[i];
    if (!isHex(handle) || handle.length !== 66) throw new Error("zama/invalid-handle");
    const bytes = hexToBytes(handle);
    const type = bytes[30];
    if (bytes[21] !== 0xff || new DataView(bytes.buffer).getBigUint64(22) !== BigInt(chainId)
      || !widths[type] || bytes[31] !== 0) {
      throw new Error("zama/invalid-handle");
    }
    bits += widths[type];
    if (bits > maxBits) throw new Error("zama/invalid-handles");
    handles.push(handle);
    types.push(type);
  }
  return { handles: Object.freeze(handles), types };
}

function isClearValue(value: unknown, type: number): value is ZamaPublicValues["clearValues"][Hex] {
  if (type === 0) return typeof value === "boolean";
  if (type === 7) return typeof value === "string" && isAddress(value);
  return typeof value === "bigint" || (typeof value === "number" && Number.isSafeInteger(value));
}

function checkResult({ handles, types }: ReturnType<typeof readHandles>, result: Awaited<ReturnType<ZamaPublicDecrypt>>): ZamaPublicValues {
  const { clearValues, abiEncodedClearValues, decryptionProof } = result;
  if (!isHex(decryptionProof) || decryptionProof.length % 2 !== 0 || /^0x0*$/.test(decryptionProof)) {
    throw new Error("zama/invalid-decryption-proof");
  }
  if (!isHex(abiEncodedClearValues) || abiEncodedClearValues.length !== 2 + 64 * handles.length) {
    throw new Error("zama/invalid-encoding");
  }

  const entries = Object.entries(clearValues);
  const values = new Map(entries.map(([key, value]) => [key.toLowerCase(), value]));
  if (entries.length !== new Set(handles.map(h => h.toLowerCase())).size) throw new Error("zama/invalid-values");
  const checked: ZamaPublicValues["clearValues"] = {};
  for (const [i, handle] of handles.entries()) {
    const value = values.get(handle.toLowerCase());
    const type = types[i];
    const word = BigInt(sliceHex(abiEncodedClearValues, i * 32, (i + 1) * 32));
    if (!isClearValue(value, type) || word !== BigInt(value) || word >= 1n << BigInt(widths[type])) {
      throw new Error("zama/invalid-values");
    }
    checked[handle] = value;
  }
  return { clearValues: checked, abiEncodedClearValues, decryptionProof };
}

export function createZamaPublicDecryptor({ chainId, vaultAddress, isCurrent, decrypt }: {
  chainId: number;
  vaultAddress: Address;
  isCurrent: () => boolean;
  decrypt: ZamaPublicDecrypt;
}) {
  let pending = false;
  return async (input: readonly Hex[]): Promise<ZamaPublicValues> => {
    if (pending) throw new Error("zama/decryption-pending");
    if (!isZamaVault(chainId, vaultAddress)) throw new Error("zama/invalid-vault");
    if (!isCurrent()) throw new Error("zama/context-changed");
    const request = readHandles(input, chainId);
    pending = true;
    try {
      let result;
      try {
        // The proof covers the entire ordered sequence, including repeated handles.
        result = await decrypt(request.handles);
      } catch {
        throw new Error("zama/decryption-failed");
      }
      if (!isCurrent()) throw new Error("zama/context-changed");
      return checkResult(request, result);
    } finally {
      pending = false;
    }
  };
}
