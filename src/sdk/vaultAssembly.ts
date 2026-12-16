import { maxUint64, maxUint256, parseAbi, toFunctionSelector } from "viem";
import type { AbiFunction, PublicClient } from "viem";
import type { Address, ContractWriteRequest, VaultRuntimeContext } from "./types";
import { isVaultAssemblyChain } from "./resolvedContractPolicy.mjs";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { checkResolvedWriteConstraint, type ResolvedWriteConstraint } from "./resolvedWriteConstraints.ts";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { createAssemblyCodeReader } from "./vaultAssemblyCode.ts";

type BeaconCodePin = {
  kind: "eip1967-beacon";
  codeHash: Address;
  beacon: Address;
  beaconCodeHash: Address;
  implementation: Address;
  implementationCodeHash: Address;
};

type CodePin =
  | { kind: "immutable"; codeHash: Address }
  | { kind: "eip1967"; codeHash: Address; implementationCodeHash: Address }
  | BeaconCodePin;

export interface VaultAssemblyApproval {
  chainId: 56 | 97;
  manifestSha256: string;
  componentSha256: string;
  taxFactory: Address;
  businessFactory: Address;
  businessFactoryCode: CodePin;
  taxVaultCode: BeaconCodePin;
  runtimeCode: BeaconCodePin;
  revealValueWei: bigint;
  tokenSpending?: {
    tokenCode: CodePin;
    maxApprovalWei: bigint;
  };
}

/** Pass only from the host using the digests computed over the verified artifact bytes. */
export interface VaultAssemblyHostContext {
  verifiedManifestSha256: string;
  verifiedComponentSha256: string;
  approval: VaultAssemblyApproval;
}

const sha256 = /^[a-f0-9]{64}$/i;
const codeHash = /^0x[a-f0-9]{64}$/i;
const implementationSlot = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const beaconSlot = "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50";
const beaconAbi = parseAbi(["function implementation() view returns (address)"]);
const taxVaultAbi = parseAbi([
  "function businessVault() view returns (address)",
  "function businessFactory() view returns (address)",
  "function taxFactory() view returns (address)",
  "function taxToken() view returns (address)",
]);
const runtimeAbi = parseAbi([
  "function taxVault() view returns (address)",
  "function runtimeState() view returns ((address crystalNFT,address minerNFT,address launcher,address token,address pool,uint64 activatedAt,bool inventoryReceived,bytes32 executionHash,uint256 miningInventory,uint256 stakePrincipal,uint256 protectedBacking,uint256 grossBacking,uint256 pendingBurn,uint256 actualBalance,uint256 shortfall,uint256 dockBalance,uint256 accountedDockBalance,uint256 totalHeld,bool dockKnown))",
]);
const tokenAbi = parseAbi(["function allowance(address owner,address spender) view returns (uint256)"]);
const commitSelector = toFunctionSelector("commitTapeout(bytes32)");
const revealSelector = toFunctionSelector("revealTapeout(address,uint256[5],bytes,bytes32,bytes32)");
const verifySelector = toFunctionSelector("verifyMiner(uint256)");
const approveSelector = toFunctionSelector("approve(address,uint256)");
const openFarmStakeSelector = toFunctionSelector("openFarmStake(uint256,uint256)");
const openFarmStakeAmountSelector = toFunctionSelector("openFarmStakeAmount(uint256,uint256,uint256)");
const buyFuelSelector = toFunctionSelector("buyFuel(uint256,uint256,uint256,uint256)");
const createFarmSelector = toFunctionSelector("createFarm(string,uint256,string)");
const upgradeFarmSelector = toFunctionSelector("upgradeFarm(uint256)");
const farmMembershipSelectors = new Set([
  "joinFarm(uint256,uint256)",
  "joinFarm(uint256,bytes8)",
  "exitFarm(uint256)",
].map(toFunctionSelector));
const claimManySelector = toFunctionSelector("claimMany(uint256[])");
const claimRewardsSelector = toFunctionSelector("claimRewards(address,uint256[],uint256[],uint256[])");
const claimBurnPowerSelector = toFunctionSelector("claimBurnPowerReward(uint256)");
const claimSelectors = new Set([
  "claimFarmProduction(uint256)",
  "claimMiner(uint256)",
  "claimStakePrincipal(uint256)",
  "claimStakeReward(uint256)",
].map(toFunctionSelector).concat(claimManySelector, claimRewardsSelector, claimBurnPowerSelector));
const checkpointFarmStatsSelector = toFunctionSelector("checkpointFarmStats(uint256,uint256)");
const checkpointStepLimits = new Map<string, { arg: number; max: bigint }>([
  [toFunctionSelector("checkpoint(uint256)"), { arg: 0, max: 200n }],
  [checkpointFarmStatsSelector, { arg: 1, max: 100n }],
]);
const clearExpiredTapeoutSelector = toFunctionSelector("clearExpiredTapeout(address,bytes32)");
const proofSpendAmountArgs = new Map<string, number>([
  [toFunctionSelector("openFarmStakeWithProof(uint256,bytes8,uint256,uint256,bytes)"), 2],
  [toFunctionSelector("burnForFarmPower(bytes8,uint256,uint256,bytes)"), 1],
]);
const tokenSpendSelectors = new Set([
  openFarmStakeSelector, openFarmStakeAmountSelector, buyFuelSelector,
  createFarmSelector, upgradeFarmSelector, ...proofSpendAmountArgs.keys(),
]);
const zeroValueOnly = { valueWei: 0n };
const netlistBytes = new Map([[2, 35]]);
const maxClaimItems = 20;

function requireAssembly(ok: unknown, code: string): asserts ok {
  if (!ok) throw new Error(`vault-assembly/${code}`);
}

function same(a: string | undefined, b: string | undefined) {
  return a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();
}

function isAddress(value: unknown): value is Address {
  return typeof value === "string" && /^0x[a-f0-9]{40}$/i.test(value) && !/^0x0+$/i.test(value);
}

function isFarmId(value: unknown) {
  return typeof value === "bigint" && value >= 0n && value <= maxUint64;
}

function isBoundedClaimBatch(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length <= maxClaimItems;
}

function validateV13Arguments(selector: string, method: AbiFunction, args: readonly unknown[]) {
  const steps = checkpointStepLimits.get(selector);
  if (steps) {
    const count = args[steps.arg];
    requireAssembly(typeof count === "bigint" && count > 0n && count <= steps.max, "invalid-checkpoint-steps");
  }
  if (selector === checkpointFarmStatsSelector || selector === claimBurnPowerSelector) {
    requireAssembly(isFarmId(args[0]), "invalid-farm-id");
  }

  // The selectors are shared with legacy artifacts. The resolved policy supplies
  // the exact reviewed return ABI for the active binding.
  const result = method.outputs[0];
  const isV13Batch = result && "components" in result && result.components.at(-1)?.name === "totalMinerBurn";
  if (isV13Batch && selector === claimManySelector) {
    requireAssembly(isBoundedClaimBatch(args[0]), "claim-batch-limit");
  }
  if (isV13Batch && selector === claimRewardsSelector) {
    const [, miners, stakes, farms] = args;
    requireAssembly(isBoundedClaimBatch(miners) && isBoundedClaimBatch(stakes) && isBoundedClaimBatch(farms), "claim-batch-limit");
    requireAssembly(farms.every(isFarmId), "invalid-farm-id");
  }
}

async function readSlotAddress(client: PublicClient, address: Address, slot: Address, blockNumber: bigint) {
  const value = await client.getStorageAt({ address, slot, blockNumber });
  if (!value || !/^0x0{24}[a-f0-9]{40}$/i.test(value)) return undefined;
  const decoded = `0x${value.slice(-40)}`;
  return isAddress(decoded) ? decoded : undefined;
}

export function createVaultAssemblyPolicy(client: PublicClient, context: VaultRuntimeContext, host?: VaultAssemblyHostContext) {
  const approval = host?.approval;
  const { chainId, tokenAddress, vaultAddress, factoryAddress } = context;
  requireAssembly(isVaultAssemblyChain(chainId), "unsupported-chain");
  requireAssembly(host && approval && sha256.test(host.verifiedManifestSha256) && sha256.test(host.verifiedComponentSha256)
    && same(host.verifiedManifestSha256, approval.manifestSha256)
    && same(host.verifiedComponentSha256, approval.componentSha256), "artifact-not-approved");
  requireAssembly(approval.chainId === chainId, "approval-chain-mismatch");
  requireAssembly(isAddress(factoryAddress) && same(factoryAddress, approval.taxFactory)
    && isAddress(approval.businessFactory) && isAddress(tokenAddress) && isAddress(vaultAddress), "invalid-host-binding");
  requireAssembly(typeof approval.revealValueWei === "bigint" && approval.revealValueWei > 0n
    && approval.revealValueWei < 2n ** 256n, "invalid-reveal-value");
  requireAssembly(approval.taxVaultCode?.kind === "eip1967-beacon"
    && approval.runtimeCode?.kind === "eip1967-beacon", "beacon-pin-required");
  const { businessFactory: approvedFactory, businessFactoryCode, taxVaultCode, runtimeCode, revealValueWei, tokenSpending } = approval;
  const writeConstraints = new Map<string, ResolvedWriteConstraint>([
    [commitSelector, zeroValueOnly],
    [verifySelector, zeroValueOnly],
    [revealSelector, { valueWei: revealValueWei, fixedBytes: netlistBytes, caseInsensitiveHexPrefix: true }],
    [approveSelector, zeroValueOnly],
    [clearExpiredTapeoutSelector, zeroValueOnly],
    ...Array.from(checkpointStepLimits.keys(), (selector) => [selector, zeroValueOnly] as const),
    ...[...tokenSpendSelectors, ...claimSelectors, ...farmMembershipSelectors]
      .map((selector) => [selector, zeroValueOnly] as const),
  ]);

  const codeHashAt = createAssemblyCodeReader(client);
  async function matchesCode(address: Address, expectedHash: Address, blockNumber: bigint) {
    requireAssembly(codeHash.test(expectedHash), "invalid-code-pin");
    return same(await codeHashAt(address, blockNumber), expectedHash);
  }

  async function verifyCode(address: Address, pin: CodePin, blockNumber: bigint, hint?: Address) {
    requireAssembly(pin && ["immutable", "eip1967", "eip1967-beacon"].includes(pin.kind), "invalid-code-pin");
    if (pin.kind === "eip1967-beacon") {
      requireAssembly(isAddress(pin.beacon) && isAddress(pin.implementation), "invalid-code-pin");
      // The reviewed approval already names both targets. Read their code and
      // verify the live links at the same block before accepting any result.
      const [proxyMatches, beacon, beaconMatches, implementation, implementationMatches] = await Promise.all([
        matchesCode(address, pin.codeHash, blockNumber),
        readSlotAddress(client, address, beaconSlot, blockNumber),
        matchesCode(pin.beacon, pin.beaconCodeHash, blockNumber),
        client.readContract({ address: pin.beacon, abi: beaconAbi, functionName: "implementation", blockNumber }),
        matchesCode(pin.implementation, pin.implementationCodeHash, blockNumber),
      ]);
      requireAssembly(proxyMatches, "code-hash-mismatch");
      requireAssembly(same(beacon, pin.beacon), "beacon-mismatch");
      requireAssembly(beaconMatches, "beacon-code-hash-mismatch");
      requireAssembly(same(implementation, pin.implementation), "implementation-address-mismatch");
      requireAssembly(implementationMatches, "implementation-hash-mismatch");
      return;
    }

    if (pin.kind === "eip1967") {
      const [proxyMatches, implementation, hintedCodeMatches] = await Promise.all([
        matchesCode(address, pin.codeHash, blockNumber),
        readSlotAddress(client, address, implementationSlot, blockNumber),
        hint ? matchesCode(hint, pin.implementationCodeHash, blockNumber) : undefined,
      ]);
      requireAssembly(proxyMatches, "code-hash-mismatch");
      requireAssembly(implementation, "invalid-implementation");
      const matches = same(implementation, hint)
        ? hintedCodeMatches
        : await matchesCode(implementation, pin.implementationCodeHash, blockNumber);
      requireAssembly(matches, "implementation-hash-mismatch");
      return implementation;
    }
    requireAssembly(await matchesCode(address, pin.codeHash, blockNumber), "code-hash-mismatch");
  }

  // An address hint only changes scheduling. Re-read each pointer and every
  // code hash at the new block. Never accept a hint as proof of a live link.
  let factoryImplementation: Address | undefined;
  async function verifyRuntime(address: Address, blockNumber: bigint) {
    const [runtimeVault] = await Promise.all([
      client.readContract({ address, abi: runtimeAbi, functionName: "taxVault", blockNumber }),
      verifyCode(address, runtimeCode, blockNumber),
    ]);
    requireAssembly(same(runtimeVault, vaultAddress), "runtime-vault-mismatch");
  }

  async function resolve(blockNumber: bigint, expectedRuntime?: Address) {
    const vault = { address: vaultAddress, abi: taxVaultAbi, blockNumber } as const;
    const runtimeBinding = Promise.all([
      client.readContract({ ...vault, functionName: "businessVault" }),
      client.readContract({ ...vault, functionName: "businessFactory" }),
      client.readContract({ ...vault, functionName: "taxFactory" }),
      client.readContract({ ...vault, functionName: "taxToken" }),
    ]).then(async ([boundRuntime, businessFactory, taxFactory, taxToken]) => {
      requireAssembly(isAddress(boundRuntime) && same(businessFactory, approvedFactory)
        && same(taxFactory, factoryAddress) && same(taxToken, tokenAddress), "vault-binding-mismatch");
      if (!same(boundRuntime, expectedRuntime)) await verifyRuntime(boundRuntime, blockNumber);
      return boundRuntime;
    });
    const [boundRuntime, implementation] = await Promise.all([
      runtimeBinding,
      verifyCode(approvedFactory, businessFactoryCode, blockNumber, factoryImplementation),
      verifyCode(vaultAddress, taxVaultCode, blockNumber),
      expectedRuntime ? verifyRuntime(expectedRuntime, blockNumber) : undefined,
    ]);
    factoryImplementation = implementation;
    return boundRuntime;
  }

  async function validateWrite(
    method: AbiFunction,
    request: ContractWriteRequest,
    live: { runtimeAddress: Address; sender: Address; blockNumber: bigint },
  ) {
    const selector = toFunctionSelector(method);
    const constraint = writeConstraints.get(selector);
    requireAssembly(constraint, "value-mismatch");
    const { fixedBytesMatch, valueMatches } = checkResolvedWriteConstraint(request, constraint);
    requireAssembly(valueMatches, "value-mismatch");
    requireAssembly(fixedBytesMatch, "netlist-length");
    const { runtimeAddress, sender, blockNumber } = live;
    const args = request.args ?? [];
    validateV13Arguments(selector, method, args);
    if (selector === claimRewardsSelector) {
      requireAssembly(same(args[0] as string | undefined, sender), "claim-account-mismatch");
    }
    const tokenApproval = selector === approveSelector;
    const usesTokenSpending = tokenApproval || tokenSpendSelectors.has(selector);
    const spending = usesTokenSpending ? tokenSpending : undefined;
    if (usesTokenSpending) {
      requireAssembly(spending && typeof spending.maxApprovalWei === "bigint" &&
        spending.maxApprovalWei > 0n && spending.maxApprovalWei < maxUint256, "token-spending-not-approved");
    }
    const needsToken = usesTokenSpending || claimSelectors.has(selector) || farmMembershipSelectors.has(selector);
    // These are independent, block-pinned reads. Never carry a result across
    // validations, even when the wallet asks to write a simulated request.
    const [state, allowance] = await Promise.all([
      needsToken ? client.readContract({
        address: runtimeAddress, abi: runtimeAbi, functionName: "runtimeState", blockNumber,
      }) : undefined,
      spending && !tokenApproval ? client.readContract({
        address: tokenAddress, abi: tokenAbi, functionName: "allowance",
        args: [sender, runtimeAddress], blockNumber,
      }) : undefined,
      spending ? verifyCode(tokenAddress, spending.tokenCode, blockNumber) : undefined,
    ]);
    if (needsToken) requireAssembly(same(state?.token, tokenAddress), "runtime-token-mismatch");
    if (spending) {
      const withinCap = (amount: unknown): amount is bigint => typeof amount === "bigint" &&
        amount >= 0n && amount <= spending.maxApprovalWei;
      if (tokenApproval) {
        requireAssembly(same(request.args?.[0] as string | undefined, runtimeAddress), "approval-spender-mismatch");
        requireAssembly(withinCap(request.args?.[1]), "approval-cap-exceeded");
      } else {
        requireAssembly(withinCap(allowance), "allowance-cap-exceeded");
        const proofSpendAmountArg = proofSpendAmountArgs.get(selector);
        if (proofSpendAmountArg !== undefined) {
          const amount = args[proofSpendAmountArg];
          const minPower = args[proofSpendAmountArg + 1];
          requireAssembly(withinCap(amount) && amount > 0n, "spend-cap-exceeded");
          requireAssembly(amount <= allowance, "insufficient-allowance");
          requireAssembly(typeof minPower === "bigint" && minPower > 0n, "invalid-min-power");
        }
        if (selector === openFarmStakeAmountSelector) {
          requireAssembly(withinCap(request.args?.[2]), "spend-cap-exceeded");
        }
        if (selector === buyFuelSelector) {
          requireAssembly(withinCap(request.args?.[3]), "spend-cap-exceeded");
        }
        if (selector === createFarmSelector) {
          requireAssembly(withinCap(request.args?.[1]), "spend-cap-exceeded");
        }
      }
    }
    return { address: tokenApproval ? tokenAddress : runtimeAddress, requiresTrueSimulation: tokenApproval };
  }

  return { resolve, validateWrite };
}
