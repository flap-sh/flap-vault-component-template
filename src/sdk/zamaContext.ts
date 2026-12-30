import { isAddress, zeroAddress, type Address } from "viem";

// The bundled Zama transport supports BSC Testnet.
export const zamaChainId = 97;

export function isZamaVault(chainId: number, address: Address) {
  return chainId === zamaChainId && isAddress(address) && address !== zeroAddress;
}
