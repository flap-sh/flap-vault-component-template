import type { Address, VaultManifest, VaultRuntimeContext } from "./types";

const LOCAL_VAULT_ACTION_KINDS = ["shield", "exit", "draw", "settle", "claim", "redraw"] as const;
const LOCAL_VAULT_ACTION_STATUSES = [
  "success", "submitted", "pending", "unknown", "cancelled", "busy", "stale", "invalid", "reverted",
] as const;

export type LocalVaultActionKind = typeof LOCAL_VAULT_ACTION_KINDS[number];
export type LocalVaultActionStatus = typeof LOCAL_VAULT_ACTION_STATUSES[number];

export interface LocalVaultActionResult {
  kind: LocalVaultActionKind;
  status: LocalVaultActionStatus;
}

export type LocalVaultActionExecutor = (kind: LocalVaultActionKind) => Promise<LocalVaultActionResult>;

/** An authorization created by the host after reviewing the artifact and deployed contracts. */
export interface LocalVaultActionApproval {
  artifactId: string;
  chainId: number;
  factoryAddress: Address;
  tokenAddress: Address;
  vaultAddress: Address;
  kinds: readonly LocalVaultActionKind[];
}

function matchesAddress(approved: unknown, actual: unknown) {
  return typeof approved === "string" && typeof actual === "string"
    && /^0x[0-9a-fA-F]{40}$/.test(approved)
    && approved.toLowerCase() !== "0x0000000000000000000000000000000000000000"
    && approved.toLowerCase() === actual.toLowerCase();
}

export function resolveLocalVaultActionKinds(
  manifest: Pick<VaultManifest, "artifactId" | "mode" | "localVaultActions">,
  context: Pick<VaultRuntimeContext, "chainId" | "factoryAddress" | "tokenAddress" | "vaultAddress">,
  approval?: LocalVaultActionApproval,
): LocalVaultActionKind[] {
  const declared = manifest.localVaultActions;
  if (!approval || manifest.mode !== undefined || !manifest.artifactId
    || !Array.isArray(declared) || !declared.every((kind) => LOCAL_VAULT_ACTION_KINDS.includes(kind))
    || !Array.isArray(approval.kinds) || !approval.kinds.every((kind) => LOCAL_VAULT_ACTION_KINDS.includes(kind))
    || approval.artifactId !== manifest.artifactId
    || !Number.isSafeInteger(approval.chainId) || approval.chainId <= 0 || approval.chainId !== context.chainId
    || !matchesAddress(approval.factoryAddress, context.factoryAddress)
    || !matchesAddress(approval.tokenAddress, context.tokenAddress)
    || !matchesAddress(approval.vaultAddress, context.vaultAddress)) return [];

  return LOCAL_VAULT_ACTION_KINDS.filter((kind) => declared.includes(kind) && approval.kinds.includes(kind));
}

/** Keep transaction identifiers, amounts, and diagnostics in the trusted host. */
export function createLocalVaultActionExecutor(
  execute: LocalVaultActionExecutor | undefined,
  approvedKinds: readonly LocalVaultActionKind[],
  isCurrent: () => boolean = () => true,
): LocalVaultActionExecutor | undefined {
  if (!execute || !approvedKinds.length) return undefined;

  const allowed = new Set(approvedKinds);
  let pending = false;
  return async (kind, ...extra: unknown[]) => {
    if (extra.length !== 0 || !LOCAL_VAULT_ACTION_KINDS.includes(kind)) {
      throw new Error("local-vault-action/invalid-kind");
    }
    if (!isCurrent()) return { kind, status: "stale" };
    if (!allowed.has(kind)) return { kind, status: "invalid" };
    if (pending) return { kind, status: "busy" };

    pending = true;
    try {
      const result = await execute(kind);
      if (result && typeof result === "object" && !Array.isArray(result)) {
        const { kind: resultKind, status } = result;
        if (isCurrent() && resultKind === kind && LOCAL_VAULT_ACTION_STATUSES.includes(status)) {
          return { kind, status };
        }
      }
    } catch {
      // A host failure can occur after broadcast. Do not expose its error or signal a safe retry.
    } finally {
      pending = false;
    }
    return { kind, status: "unknown" };
  };
}
