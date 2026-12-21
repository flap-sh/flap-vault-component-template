import type { Address, TokenMarketPhase, VaultRuntimeContextOverrides } from "@/src/sdk";

export type PreviewSearchParams = Pick<URLSearchParams, "get">;

export function readAddressParam(searchParams: PreviewSearchParams, ...keys: string[]) {
  for (const key of keys) {
    const value = searchParams.get(key);
    if (value?.match(/^0x[a-fA-F0-9]{40}$/)) return value as Address;
  }
  return undefined;
}

export function readStringParam(searchParams: PreviewSearchParams, ...keys: string[]) {
  for (const key of keys) {
    const value = searchParams.get(key);
    if (value) return value;
  }
  return undefined;
}

export function readNumberParam(searchParams: PreviewSearchParams, ...keys: string[]) {
  const value = readStringParam(searchParams, ...keys);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function readBooleanParam(searchParams: PreviewSearchParams, ...keys: string[]) {
  const value = readStringParam(searchParams, ...keys);
  if (value === undefined) return undefined;
  if (value === "1" || value.toLowerCase() === "true") return true;
  if (value === "0" || value.toLowerCase() === "false") return false;
  return undefined;
}

export function readMarketPhaseParam(searchParams: PreviewSearchParams): TokenMarketPhase | undefined {
  const value = readStringParam(searchParams, "marketPhase", "phase");
  return value === "internal-market" || value === "dex-listed" || value === "unknown" ? value : undefined;
}

export function readPreviewWalletParam(searchParams: PreviewSearchParams): VaultRuntimeContextOverrides["previewWallet"] | undefined {
  const mode = readStringParam(searchParams, "previewWallet", "walletState");
  if (mode !== "wrong-network" && mode !== "connected") return undefined;
  return {
    address: readAddressParam(searchParams, "previewWalletAddress", "walletAddress"),
    chainId: readNumberParam(searchParams, "previewWalletChainId", "walletChainId") ?? (mode === "wrong-network" ? 1 : undefined),
    isConnected: true,
    canSwitchChain: mode !== "wrong-network",
  };
}
