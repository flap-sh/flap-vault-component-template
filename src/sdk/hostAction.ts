import type { Address, VaultManifest, VaultRuntimeContext } from "./types";
import { isHostActionId, isHostActionList } from "./hostActionPolicy.mjs";

const HOST_ACTION_STATUSES = [
  "success", "submitted", "pending", "unknown", "cancelled", "busy", "stale", "invalid", "reverted",
] as const;

export type HostActionId = `${string}.${string}`;
export type HostActionStatus = typeof HOST_ACTION_STATUSES[number];

export interface HostActionResult {
  id: HostActionId;
  status: HostActionStatus;
}

export type HostActionExecutor = (id: HostActionId) => Promise<HostActionResult>;

/** An authorization created by the host after reviewing the artifact and deployed contracts. */
export interface HostActionApproval {
  artifactId: string;
  chainId: number;
  factoryAddress?: Address;
  tokenAddress: Address;
  vaultAddress: Address;
  actionIds: readonly HostActionId[];
}

function matchesAddress(approved: unknown, actual: unknown) {
  return typeof approved === "string" && typeof actual === "string"
    && /^0x[0-9a-fA-F]{40}$/.test(approved)
    && approved.toLowerCase() !== "0x0000000000000000000000000000000000000000"
    && approved.toLowerCase() === actual.toLowerCase();
}

export function resolveHostActionIds(
  manifest: Pick<VaultManifest, "artifactId" | "mode" | "hostActions">,
  context: Pick<VaultRuntimeContext, "chainId" | "tokenAddress" | "vaultAddress"> & { factoryAddress?: Address },
  approval?: HostActionApproval,
): HostActionId[] {
  const declared = manifest.hostActions;
  if (!approval || manifest.mode !== undefined || !manifest.artifactId
    || !isHostActionList(declared) || !isHostActionList(approval.actionIds)
    || approval.artifactId !== manifest.artifactId
    || !Number.isSafeInteger(approval.chainId) || approval.chainId <= 0 || approval.chainId !== context.chainId
    || !matchesAddress(approval.tokenAddress, context.tokenAddress)
    || !matchesAddress(approval.vaultAddress, context.vaultAddress)) return [];

  if ((approval.factoryAddress !== undefined || context.factoryAddress !== undefined)
    && !matchesAddress(approval.factoryAddress, context.factoryAddress)) return [];

  const approvedIds = new Set(approval.actionIds);
  return declared.filter((id) => approvedIds.has(id));
}

/** Keep transaction identifiers, amounts, and diagnostics in the trusted host. */
export function createHostActionExecutor(
  execute: HostActionExecutor | undefined,
  approvedIds: readonly HostActionId[],
  isCurrent: () => boolean = () => true,
  pending = { current: false },
): HostActionExecutor | undefined {
  if (!execute || !isHostActionList(approvedIds)) return undefined;

  const allowed = new Set(approvedIds);
  return async (id, ...extra: unknown[]) => {
    if (extra.length !== 0 || !isHostActionId(id)) {
      throw new Error("host-action/invalid-id");
    }
    if (!isCurrent()) return { id, status: "stale" };
    if (!allowed.has(id)) return { id, status: "invalid" };
    if (pending.current) return { id, status: "busy" };

    pending.current = true;
    try {
      const result = await execute(id);
      if (isCurrent() && result && typeof result === "object" && !Array.isArray(result)) {
        const { id: resultId, status } = result;
        if (resultId === id && HOST_ACTION_STATUSES.includes(status)) {
          return { id, status };
        }
      }
    } catch {
      // A host failure can occur after broadcast. Do not expose its error or signal a safe retry.
    } finally {
      pending.current = false;
    }
    return { id, status: "unknown" };
  };
}
