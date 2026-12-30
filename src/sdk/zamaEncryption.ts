import { isAddress, zeroAddress, type Address, type Hex } from "viem";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { isZamaVault } from "./zamaContext.ts";

export interface ZamaInput {
  sender: Address;
  vaultAddress: Address;
  value: bigint;
}

export type ZamaEncrypt = (input: ZamaInput) => Promise<{ encryptedValues: readonly Hex[]; inputProof: Hex }>;

interface ZamaEncryptionOptions {
  chainId: number;
  vaultAddress: Address;
  getSender: () => Promise<Address>;
  isCurrent: () => boolean;
  encrypt: ZamaEncrypt;
}

export function createZamaEncryptor({ chainId, vaultAddress, getSender, isCurrent, encrypt }: ZamaEncryptionOptions) {
  let pending = false;
  return async (value: bigint) => {
    if (pending) throw new Error("zama/encryption-pending");
    if (!isZamaVault(chainId, vaultAddress)) throw new Error("zama/invalid-vault");
    if (typeof value !== "bigint" || value < 0n || value >= 1n << 64n) throw new Error("zama/invalid-uint64");
    pending = true;
    try {
      const sender = await getSender();
      if (!isCurrent() || !isAddress(sender) || sender === zeroAddress) throw new Error("zama/invalid-sender");

      // Third-party errors may include request parameters. Keep them out of the UI and logs.
      let result;
      try {
        result = await encrypt({ sender, vaultAddress, value });
      } catch {
        throw new Error("zama/encryption-failed");
      }
      const currentSender = await getSender();
      if (!isCurrent() || currentSender.toLowerCase() !== sender.toLowerCase()) throw new Error("zama/context-changed");

      const { encryptedValues, inputProof } = result;
      const [handle] = encryptedValues;
      if (encryptedValues.length !== 1 || !/^0x[0-9a-f]{64}$/i.test(handle) || /^0x0+$/.test(handle)) {
        throw new Error("zama/invalid-handle");
      }
      if (!/^0x(?:[0-9a-f]{2})+$/i.test(inputProof) || /^0x0+$/.test(inputProof)) {
        throw new Error("zama/invalid-proof");
      }
      return { handle, inputProof };
    } finally {
      pending = false;
    }
  };
}
