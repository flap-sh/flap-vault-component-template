import type { Hex } from "viem";

export type LocalVaultProofKind = "shield" | "exit";

export interface LocalVaultProofResult {
  root: string;
  nullifier: string;
  proofBytes: Hex;
  publicSignals: readonly [string, string, string, string, string];
}

export type LocalVaultProofRequester = (kind: LocalVaultProofKind) => Promise<LocalVaultProofResult>;

const SCALAR_FIELD_LIMIT = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
const HASH_LIMIT = 1n << 248n;

function isDecimalField(value: unknown, upperBound: bigint, lowerBound = 0n): value is string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,76})$/.test(value) || value.trim() !== value) return false;
  const field = BigInt(value);
  return lowerBound <= field && field < upperBound;
}

function isProofBytes(value: unknown): value is Hex {
  return typeof value === "string" && value.length === 1026 && /^0x[0-9a-fA-F]{1024}$/.test(value);
}

/** Projects an isolated frame response onto the public proof fields. */
export function readLocalVaultProofResult(value: unknown, kind: LocalVaultProofKind): LocalVaultProofResult | null {
  if (kind !== "shield" && kind !== "exit") return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { root, nullifier, proofBytes, publicSignals } = value as Partial<LocalVaultProofResult>;
  if (!isDecimalField(root, SCALAR_FIELD_LIMIT, 1n)
    || !isDecimalField(nullifier, SCALAR_FIELD_LIMIT, 1n)
    || !isProofBytes(proofBytes)
    || !Array.isArray(publicSignals)
    || publicSignals.length !== 5) {
    return null;
  }

  const [signalRoot, signalNullifier, messageHash, scopeHash, mode] = publicSignals;
  if (signalRoot !== root
    || signalNullifier !== nullifier
    || !isDecimalField(messageHash, HASH_LIMIT)
    || !isDecimalField(scopeHash, HASH_LIMIT)
    || mode !== (kind === "shield" ? "0" : "1")) {
    return null;
  }

  return { root, nullifier, proofBytes, publicSignals: [root, nullifier, messageHash, scopeHash, mode] };
}

export function createLocalVaultProofRequester(
  request: LocalVaultProofRequester | undefined,
  isCurrent: () => boolean = () => true,
): LocalVaultProofRequester | undefined {
  if (!request) return undefined;
  return async (kind) => {
    if (kind !== "shield" && kind !== "exit") throw new Error("local-vault-proof/invalid-kind");
    if (!isCurrent()) throw new Error("local-vault-proof/stale-preview");

    let publicResult: LocalVaultProofResult | null;
    try {
      publicResult = readLocalVaultProofResult(await request(kind), kind);
    } catch {
      throw new Error("local-vault-proof/request-failed");
    }
    if (!isCurrent()) throw new Error("local-vault-proof/stale-preview");
    if (!publicResult) throw new Error("local-vault-proof/invalid-result");
    return publicResult;
  };
}
