import type { Hex } from "viem";

const LOCAL_VAULT_ACTION_KINDS = ["shield", "exit", "draw", "settle", "claim"] as const;

export type LocalVaultActionKind = typeof LOCAL_VAULT_ACTION_KINDS[number];

export interface LocalVaultActionResult {
  kind: LocalVaultActionKind;
  transactionHash: Hex;
  amountWei: string;
  blockNumber: string;
  status: "success";
}

export type LocalVaultActionExecutor = (kind: LocalVaultActionKind) => Promise<LocalVaultActionResult>;

const UINT256_LIMIT = 1n << 256n;

function isUint256Decimal(value: unknown): value is string {
  return typeof value === "string"
    && /^(0|[1-9][0-9]{0,77})$/.test(value)
    && value.trim() === value
    && BigInt(value) < UINT256_LIMIT;
}

function isTransactionHash(value: unknown): value is Hex {
  return typeof value === "string" && value.length === 66 && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function readLocalVaultActionResult(value: unknown, expectedKind: LocalVaultActionKind): LocalVaultActionResult | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, transactionHash, amountWei, blockNumber, status } = value as Partial<LocalVaultActionResult>;
  if (kind !== expectedKind
    || status !== "success"
    || !isTransactionHash(transactionHash)
    || !isUint256Decimal(amountWei)
    || (amountWei === "0" && kind !== "draw")
    || !isUint256Decimal(blockNumber)) {
    return null;
  }
  return { kind, transactionHash, amountWei, blockNumber, status };
}

/** Gives components a host action that exposes only the public transaction receipt. */
export function createLocalVaultActionExecutor(execute: LocalVaultActionExecutor | undefined): LocalVaultActionExecutor | undefined {
  if (!execute) return undefined;
  return async (kind, ...extra: unknown[]) => {
    if (extra.length !== 0 || !LOCAL_VAULT_ACTION_KINDS.includes(kind)) {
      throw new Error("local-vault-action/invalid-kind");
    }

    let publicResult: LocalVaultActionResult | null;
    try {
      publicResult = readLocalVaultActionResult(await execute(kind), kind);
    } catch {
      throw new Error("local-vault-action/execution-failed");
    }
    if (!publicResult) throw new Error("local-vault-action/invalid-result");
    return publicResult;
  };
}
