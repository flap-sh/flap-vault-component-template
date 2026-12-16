import { encodeFunctionData, keccak256, parseAbi, toFunctionSelector } from "viem";
import type { AbiFunction, PublicClient } from "viem";
import type { Address, ContractReadRequest, ContractWriteRequest, VaultManifest, VaultRuntimeContext } from "./types";
import type { ParsedResolvedContract, ResolvedContractHandle } from "./resolvedContractTypes";
import { parseResolvedContract, VAULT_ASSEMBLY_ID } from "./resolvedContractPolicy.mjs";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { createVaultAssemblyPolicy } from "./vaultAssembly.ts";
// @ts-expect-error Node's source tests need the TypeScript extension.
import { checkReviewedContractCall } from "./resolvedWriteConstraints.ts";
import type { VaultAssemblyHostContext } from "./vaultAssembly";

const zero = /^0x0+$/i;
const same = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
function requireRule(ok: unknown, code: string): asserts ok { if (!ok) throw new Error(`resolved-contract/${code}`); }
function validAddress(a: unknown): a is Address { return typeof a === "string" && /^0x[0-9a-f]{40}$/i.test(a) && !zero.test(a); }
export function isEip6551Proxy(code: string) { return /^0x363d3d373d3d3d363d73[0-9a-f]{40}5af43d82803e903d91602b57fd5bf3[0-9a-f]{256}$/i.test(code); }
function freezeData<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freezeData); Object.freeze(value); }
  return value;
}
const checksAbi = parseAbi(["function owner() view returns (address)", "function ownerOf(uint256) view returns (address)", "function balanceOf(address) view returns (uint256)"]);
interface Environment {
  client: PublicClient;
  manifest: VaultManifest;
  context: VaultRuntimeContext;
  getWallet(): Promise<{ address: Address; chainId: number }>;
  vaultAssembly?: VaultAssemblyHostContext;
  /** Preview-only migration diagnostic. Production hosts must use strict. */
  targetPolicy?: "strict" | "warn";
  warn?(message: string): void;
}
interface RecordEntry { parsed: ParsedResolvedContract; address: Address; args: unknown[] }
export function createResolvedContractRuntime(environment: Environment) {
  // Neither the component's sdk.context nor its manifest may mutate authorization.
  const manifest = structuredClone(environment.manifest);
  const context = structuredClone(environment.context);
  const client = environment.client;
  const records = new WeakMap<object, RecordEntry>();
  const bindings = manifest.match.bindings.filter((b) => b.chainId === context.chainId && (b.factoryAddress ? same(b.factoryAddress, context.factoryAddress) : b.vaultAddresses?.length ? b.vaultAddresses.some((v) => same(v, context.vaultAddress)) && (!b.tokenAddresses?.length || b.tokenAddresses.some((t) => same(t, context.tokenAddress))) : b.tokenAddresses?.some((t) => same(t, context.tokenAddress))));
  requireRule(bindings.length <= 1, "ambiguous-binding");
  const binding = bindings[0];
  const definitions = new Map<string, ParsedResolvedContract>();
  if (binding?.resolvedContracts !== undefined) {
    requireRule(validAddress(binding.factoryAddress) && binding.resolvedContracts.length > 0 && binding.resolvedContracts.length <= 8, "invalid-declarations");
    for (const input of binding.resolvedContracts) { const parsed = parseResolvedContract(input); requireRule(!definitions.has(parsed.definition.id), "duplicate-id"); definitions.set(parsed.definition.id, parsed); }
  }
  const usesVaultAssembly = definitions.has(VAULT_ASSEMBLY_ID);
  requireRule(!usesVaultAssembly || (manifest.mode === undefined && definitions.size === 1
    && binding?.nftAccountWithdrawals === undefined), "invalid-assembly-binding");
  const vaultAssemblyHost = usesVaultAssembly ? structuredClone(environment.vaultAssembly) : undefined;
  let policy: ReturnType<typeof createVaultAssemblyPolicy> | undefined;
  const getVaultAssembly = () => (policy ??= createVaultAssemblyPolicy(client, context, vaultAssemblyHost));
  const pendingAssemblyResolutions = new Map<bigint, Promise<Address>>();
  const genericAddresses = new Set<string>();
  const add = (a: unknown) => { if (validAddress(a)) genericAddresses.add(a.toLowerCase()); };
  [context.vaultAddress, context.tokenAddress, context.factoryAddress, context.paymentToken?.address, context.host?.taxInfo?.quoteToken, context.host?.taxInfo?.dividendToken].forEach(add);
  if (binding) [binding.factoryAddress, ...(binding.vaultAddresses ?? []), ...(binding.tokenAddresses ?? []), ...(binding.externalContracts ?? []).map((c) => c.address)].forEach(add);
  async function chain() { requireRule(await client.getChainId() === context.chainId, "chain-changed"); }
  // Assembly revalidates after simulation without using viem's block-number cache.
  const getValidationBlock = () => usesVaultAssembly
    ? client.getBlockNumber({ cacheTime: 0 })
    : client.getBlockNumber();
  async function wallet(expected?: Address) {
    const live = await environment.getWallet();
    requireRule(validAddress(live.address) && live.chainId === context.chainId && (!expected || same(live.address, expected)), "wallet-or-chain-changed");
    return live.address;
  }
  async function validateCode(address: Address, parsed: ParsedResolvedContract, blockNumber: bigint) {
    const code = await client.getCode({ address, blockNumber });
    requireRule(code && code !== "0x", "missing-code");
    const d = parsed.definition;
    if (d.codePattern === "eip6551-proxy") requireRule(isEip6551Proxy(code), "code-pattern-mismatch");
    if (d.codeHash) requireRule(same(keccak256(code), d.codeHash), "code-hash-mismatch");
    if (d.implementationCodeHash) {
      const implementation = `0x${code.slice(22, 62)}` as Address;
      const implCode = await client.getCode({ address: implementation, blockNumber });
      requireRule(implCode && implCode !== "0x" && same(keccak256(implCode), d.implementationCodeHash), "implementation-hash-mismatch");
    }
  }
  async function resolve(parsed: ParsedResolvedContract, args: readonly unknown[], blockNumber: bigint) {
    if (parsed.definition.id === VAULT_ASSEMBLY_ID) {
      return getVaultAssembly().resolve(blockNumber);
    }
    requireRule(validAddress(context.vaultAddress), "missing-vault");
    const address = await client.readContract({ address: context.vaultAddress, abi: [parsed.resolver], functionName: parsed.resolver.name, args, blockNumber } as never);
    requireRule(validAddress(address), "invalid-resolved-address");
    await validateCode(address, parsed, blockNumber);
    return address;
  }
  async function resolveContract(id: string, input: readonly unknown[]): Promise<ResolvedContractHandle> {
    const parsed = definitions.get(id); requireRule(parsed, "undeclared-resolver");
    const args = structuredClone([...input]);
    requireRule(id !== VAULT_ASSEMBLY_ID || args.length === 0, "invalid-assembly-request");
    encodeFunctionData({ abi: [parsed.resolver], functionName: parsed.resolver.name, args });
    let address: Address;
    if (id === VAULT_ASSEMBLY_ID) {
      const [blockNumber] = await Promise.all([getValidationBlock(), chain()]);
      // Coalesce concurrent handle lookups only. Every write validation,
      // including the check after simulation, performs fresh chain reads.
      let pending = pendingAssemblyResolutions.get(blockNumber);
      if (!pending) {
        pending = resolve(parsed, args, blockNumber).finally(() => pendingAssemblyResolutions.delete(blockNumber));
        pendingAssemblyResolutions.set(blockNumber, pending);
      }
      address = await pending;
    } else {
      await chain();
      address = await resolve(parsed, args, await getValidationBlock());
    }
    const handle = freezeData({ id, address, args: structuredClone(args), chainId: context.chainId });
    records.set(handle, { parsed, args, address });
    return handle;
  }
  function snapshot(input: ContractReadRequest | ContractWriteRequest) {
    const contract = input.contract;
    const record = typeof contract === "object" && contract !== null ? records.get(contract) : undefined;
    requireRule(typeof contract !== "object" || record, "forged-or-expired-handle");
    requireRule(!record || input.address === undefined, "handle-with-address");
    // Preserve the authentic handle identity; clone only transaction data.
    const { contract: _contract, ...data } = input;
    const request = structuredClone(data) as ContractWriteRequest;
    if (record) request.address = record.address;
    requireRule(validAddress(request.address) && request.abi, "invalid-request");
    return { record, request };
  }
  function allowedFunction(request: ContractWriteRequest, functions: AbiFunction[], keepErrors = false) {
    const { entry: selected, abiMatches } = checkReviewedContractCall(
      { abi: request.abi!, functionName: request.functionName, args: request.args }, functions,
    );
    requireRule(selected, "selector-not-allowed");
    requireRule(abiMatches, "abi-mismatch");
    // Custom errors support revert decoding without adding any callable functions.
    const errors = keepErrors ? request.abi!.filter((entry) => entry.type === "error") : [];
    // A simulation request is returned to the component. Keep authorization ABI objects private.
    request.abi = [structuredClone(selected), ...errors];
    request.functionName = selected.name;
    return selected;
  }
  async function validate(input: ReturnType<typeof snapshot>, write: boolean, expectedSender?: Address) {
    const { record, request } = input;
    let sender: Address | undefined;
    let blockNumber: bigint;
    if (record?.parsed.definition.id === VAULT_ASSEMBLY_ID) {
      [sender, blockNumber] = await Promise.all([
        write ? wallet(expectedSender) : undefined,
        getValidationBlock(),
        chain(),
      ]);
    } else {
      await chain();
      sender = write ? await wallet(expectedSender) : undefined;
      blockNumber = await getValidationBlock();
    }
    if (!record) {
      if (write) {
        requireRule(!usesVaultAssembly, "assembly-handle-required");
        if (!genericAddresses.has(request.address!.toLowerCase())) {
          requireRule(environment.targetPolicy === "warn", "unapproved-raw-target");
          environment.warn?.("resolved-contract/legacy-derived-target: migrate to resolveContract before production");
        }
        const code = await client.getCode({ address: request.address!, blockNumber });
        requireRule(!code || !isEip6551Proxy(code), "account-requires-profile");
      }
      return { request, sender, blockNumber };
    }
    if (write && record.parsed.definition.id === VAULT_ASSEMBLY_ID) {
      // Only a genuine handle supplies the candidate. Recheck its binding and
      // all spending constraints at this block before accepting either result.
      const f = allowedFunction(request, record.parsed.writes, true);
      const assembly = getVaultAssembly();
      const [address, assemblyWrite] = await Promise.all([
        assembly.resolve(blockNumber, record.address),
        assembly.validateWrite(f, request, { runtimeAddress: record.address, sender: sender!, blockNumber }),
      ]);
      requireRule(same(address, record.address), "resolved-address-changed");
      request.address = assemblyWrite.address;
      request.account = sender;
      return { request, sender, blockNumber, requiresTrueSimulation: assemblyWrite.requiresTrueSimulation };
    }
    requireRule(same(await resolve(record.parsed, record.args, blockNumber), record.address), "resolved-address-changed");
    const d = record.parsed.definition;
    if (!write) {
      const reads = record.parsed.reads;
      const f = reads === "any" ? allowedFunction(request, (request.abi as AbiFunction[]).filter((f) => f.type === "function")) : allowedFunction(request, reads);
      requireRule(f && ["view", "pure"].includes(f.stateMutability), "read-not-view");
      return { request, blockNumber };
    }
    const f = allowedFunction(request, record.parsed.writes);
    const value = request.value ?? 0n;
    requireRule(typeof value === "bigint" && value >= 0n && (value === 0n || (d.payable && f.stateMutability === "payable" && value <= BigInt(d.maxValueWei!))), "value-not-allowed");
    request.account = sender;
    for (const check of d.checks ?? []) {
      if (check.kind === "owner" || check.kind === "ownerOf") {
        const owner = await client.readContract({ address: check.target === "vault" ? context.vaultAddress : record.address, abi: checksAbi, functionName: check.kind, args: check.kind === "ownerOf" ? [record.args[check.resolverArg]] : [], blockNumber } as never);
        requireRule(same(owner, sender), "ownership-check-failed");
      } else if (toFunctionSelector(check.function) === toFunctionSelector(f)) {
        if (check.kind === "recipient") requireRule(same(request.args?.[check.arg], sender), "recipient-check-failed");
        else {
          const amount = request.args?.[check.amountArg];
          const balance = await client.readContract({ address: check.token === "token" ? context.tokenAddress : record.address, abi: checksAbi, functionName: "balanceOf", args: [check.owner === "user" ? sender! : record.address], blockNumber });
          requireRule(typeof amount === "bigint" && amount >= 0n && amount <= balance, "balance-check-failed");
        }
      }
    }
    return { request, sender, blockNumber };
  }
  return { resolveContract, snapshot, validate, assertWallet: wallet };
}
