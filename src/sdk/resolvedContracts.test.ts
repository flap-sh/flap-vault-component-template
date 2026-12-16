import assert from "node:assert/strict";
import test from "node:test";
import { concatHex, keccak256, padHex, parseAbi } from "viem";
import type { PublicClient } from "viem";
import type { Address, VaultManifest, VaultRuntimeContext } from "./types";
import type { ManifestResolvedContract } from "./resolvedContractTypes";
import { VAULT_ASSEMBLY_ID } from "./resolvedContractPolicy.mjs";
import type { VaultAssemblyHostContext } from "./vaultAssembly";
// @ts-expect-error Node runner needs the source extension.
import { createVaultAssemblyPolicy } from "./vaultAssembly.ts";
// @ts-expect-error Node runner needs the source extension.
import { createAssemblyCodeReader } from "./vaultAssemblyCode.ts";
// @ts-expect-error Node runner needs the source extension.
import { createResolvedContractRuntime, isEip6551Proxy } from "./resolvedContracts.ts";
// @ts-expect-error Node runner needs the source extension.
import { encodeVaultAssemblyFarmCode } from "./contract.ts";

const a = (i: number) => `0x${i.toString(16).padStart(40,"0")}` as Address;
test("Vault assembly farm codes use identical bytes for bytes8 and numeric arguments", () => {
  const { code, id } = encodeVaultAssemblyFarmCode("AB123456");
  assert.equal(code, "0x4142313233343536");
  assert.equal(id, 0x4142313233343536n);
  assert.throws(() => encodeVaultAssemblyFarmCode("AB12345"), /invalid-farm-code/);
  assert.throws(() => encodeVaultAssemblyFarmCode("AB1234567"), /invalid-farm-code/);
  assert.throws(() => encodeVaultAssemblyFarmCode("矿1234567"), /invalid-farm-code/);
});
test("assembly previews work read-only and writes require approval for the current BNB chain", async () => {
  const manifest = (chainId: number): VaultManifest => ({
    artifactId: "test-vault",
    name: "Assembly",
    i18n: ["en"],
    match: { bindings: [{ chainId, factoryAddress: a(1), resolvedContracts: [{
      id: VAULT_ASSEMBLY_ID, label: "vault",
      resolver: "function businessVault() view returns (address)",
      allow: [
        "function commitTapeout(bytes32)",
        "function revealTapeout(address,uint256[5],bytes,bytes32,bytes32) payable returns (uint256)",
      ],
    }] }] },
  });
  const pin = { kind: "immutable", codeHash: keccak256("0x6000") } as const;
  const beaconPin = {
    ...pin, kind: "eip1967-beacon", beacon: a(6), implementation: a(7),
    beaconCodeHash: keccak256("0x6001"), implementationCodeHash: keccak256("0x6002"),
  } as const;
  const approval: VaultAssemblyHostContext["approval"] = {
    chainId: 97,
    manifestSha256: "a".repeat(64),
    componentSha256: "b".repeat(64),
    taxFactory: a(1),
    businessFactory: a(4),
    businessFactoryCode: pin,
    taxVaultCode: beaconPin,
    runtimeCode: beaconPin,
    revealValueWei: 2000000000000000n,
  };
  const approved = { verifiedManifestSha256: approval.manifestSha256, verifiedComponentSha256: approval.componentSha256, approval };
  const runtime = (chainId: number, vaultAssembly?: VaultAssemblyHostContext) => createResolvedContractRuntime({
    client: {
      getChainId: async () => chainId,
      getBlockNumber: async () => 1n,
      getCode: async () => { throw new Error("fixture/reached-chain-check"); },
      // Keep the other parallel checks valid so only getCode rejects.
      getStorageAt: async () => padHex(a(6), { size: 32 }),
      readContract: async ({ functionName }: { functionName: string }) => {
        const reads: Record<string, Address> = {
          businessVault: a(5), businessFactory: a(4), taxFactory: a(1), taxToken: a(3), taxVault: a(2), implementation: a(7),
        };
        return reads[functionName];
      },
    } as unknown as PublicClient,
    context: { chainId, factoryAddress: a(1), vaultAddress: a(2), tokenAddress: a(3) } as VaultRuntimeContext,
    manifest: manifest(chainId),
    getWallet: async () => ({ address: a(9), chainId }),
    vaultAssembly,
  });
  const resolve = (chainId: number, host?: VaultAssemblyHostContext) => runtime(chainId, host).resolveContract(VAULT_ASSEMBLY_ID, []);
  const readOnly = runtime(56);
  const request = { address: a(2), abi: parseAbi(["function owner() view returns (address)"]), functionName: "owner" };
  assert.equal((await readOnly.validate(readOnly.snapshot(request), false)).request.address, a(2));
  await assert.rejects(resolve(97), /artifact-not-approved/);
  await assert.rejects(resolve(56), /artifact-not-approved/);
  await assert.rejects(resolve(97, { ...approved, verifiedManifestSha256: "c".repeat(64) }), /artifact-not-approved/);
  await assert.rejects(resolve(97, { ...approved, verifiedComponentSha256: "c".repeat(64) }), /artifact-not-approved/);
  await assert.rejects(resolve(97, { ...approved, approval: { ...approval, taxFactory: a(5) } }), /invalid-host-binding/);
  await assert.rejects(resolve(56, approved), /approval-chain-mismatch/);
  await assert.rejects(resolve(1, approved), /unsupported-chain/);
  await assert.rejects(resolve(97, approved), /fixture\/reached-chain-check/);
  await assert.rejects(resolve(56, { ...approved, approval: { ...approval, chainId: 56 } }), /fixture\/reached-chain-check/);
});

test("assembly proofs overlap at one block and still reject a mismatched factory", async () => {
  const [taxFactory, taxVault, tokenAddress, businessFactory, runtimeVault, beacon, vaultImpl, factoryImpl] =
    Array.from({ length: 8 }, (_, index) => a(index + 1));
  const releaseFactoryCode = Promise.withResolvers<void>();
  const reads: { operation: string; address: Address; blockNumber: bigint }[] = [];
  const contractReads: Record<string, Address> = {
    businessVault: runtimeVault, businessFactory, taxFactory, taxToken: tokenAddress, taxVault, implementation: vaultImpl,
  };
  let factoryCodeMatches = true;
  const client = {
    async getCode({ address, blockNumber }: { address: Address; blockNumber: bigint }) {
      reads.push({ operation: "getCode", address, blockNumber });
      if (address === businessFactory) {
        await releaseFactoryCode.promise;
        return factoryCodeMatches ? "0x6000" : "0x6003";
      }
      if (address === beacon) return "0x6001";
      if (address === vaultImpl || address === factoryImpl) return "0x6002";
      return "0x6000";
    },
    async getStorageAt({ address, blockNumber }: { address: Address; blockNumber: bigint }) {
      reads.push({ operation: "getStorageAt", address, blockNumber });
      return padHex(address === businessFactory ? factoryImpl : beacon, { size: 32 });
    },
    async readContract({ address, blockNumber, functionName }: { address: Address; blockNumber: bigint; functionName: string }) {
      reads.push({ operation: functionName, address, blockNumber });
      return contractReads[functionName];
    },
  } as unknown as PublicClient;
  const codeHash = keccak256("0x6000");
  const implementationCodeHash = keccak256("0x6002");
  const beaconPin = {
    kind: "eip1967-beacon", codeHash, beacon, implementation: vaultImpl,
    beaconCodeHash: keccak256("0x6001"), implementationCodeHash,
  } as const;
  const approval = {
    chainId: 97, manifestSha256: "a".repeat(64), componentSha256: "b".repeat(64),
    taxFactory, businessFactory, businessFactoryCode: { kind: "eip1967", codeHash, implementationCodeHash },
    taxVaultCode: beaconPin, runtimeCode: beaconPin, revealValueWei: 1n,
  } as const;
  const policy = createVaultAssemblyPolicy(client, { chainId: 97, factoryAddress: taxFactory, vaultAddress: taxVault, tokenAddress } as VaultRuntimeContext, {
    approval, verifiedManifestSha256: approval.manifestSha256, verifiedComponentSha256: approval.componentSha256,
  });

  const pending = policy.resolve(42n);
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert(reads.some((read) => read.address === businessFactory && read.operation === "getStorageAt"));
    assert(reads.some((read) => read.address === runtimeVault && read.operation === "taxVault"));
    assert(reads.some((read) => read.address === runtimeVault && read.operation === "getCode"));
  } finally {
    releaseFactoryCode.resolve();
  }
  assert.equal(await pending, runtimeVault);
  assert(reads.every((read) => read.blockNumber === 42n));

  factoryCodeMatches = false;
  await assert.rejects(policy.resolve(43n), /code-hash-mismatch/);
});

test("code hashes are batched by block and address only until dispatch", async () => {
  const first = ("0xef" + "11".repeat(31)) as Address, second = keccak256("0x6001");
  const calls: { data: Address; blockNumber: bigint; batch: boolean }[] = [];
  const hold = Promise.withResolvers<void>();
  const read = createAssemblyCodeReader({
    call: async (request: typeof calls[number]) => {
      calls.push(request);
      if (calls.length === 1) {
        await hold.promise;
        return { data: concatHex(["0x00", first, second]) };
      }
      return { data: concatHex(["0x00", second]) };
    },
  } as unknown as PublicClient);
  const initial = Promise.all([read(a(10), 10n), read(a(11), 10n), read(a(10), 10n)]);
  const other = read(a(10), 11n);
  assert.equal(await other, second);
  assert.equal(await read(a(10), 10n), second);
  hold.resolve();
  assert.deepEqual(await initial, [first, second, first]);
  assert.deepEqual(calls.map(c => c.blockNumber), [10n, 11n, 10n]);
  assert.deepEqual(calls[0], {
    data: `0x73${a(10).slice(2)}3f6100015273${a(11).slice(2)}3f610021526100416000f3`,
    blockNumber: 10n, batch: false,
  });
  assert.equal(await read(a(10), 10n), second);
  assert.equal(calls.length, 4);
});

test("unavailable creation calls fall back to pinned bytecode reads without reusing proofs", async () => {
  for (const missing of ["unsupported", "empty", "undefined"]) {
    let probes = 0;
    const reads: bigint[] = [];
    const read = createAssemblyCodeReader({
      call: async () => {
        probes++;
        if (missing === "unsupported") throw new Error("method unavailable");
        return { data: missing === "empty" ? "0x" : undefined };
      },
      getCode: async ({ blockNumber }: { blockNumber: bigint }) => {
        reads.push(blockNumber);
        if (blockNumber === 22n) throw new Error("RPC offline");
        return blockNumber === 21n ? "0x" : "0x6000";
      },
    } as unknown as PublicClient);
    assert.deepEqual(await Promise.all([read(a(1), 20n), read(a(2), 20n)]), [keccak256("0x6000"), keccak256("0x6000")]);
    assert.equal(await read(a(1), 21n), undefined);
    await assert.rejects(read(a(1), 22n), /RPC offline/);
    assert.deepEqual(reads, [20n, 20n, 21n, 22n]);
    assert.equal(probes, 1);
  }
});

test("slow hash queries cannot overwrite the same-block fallback result", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const late = Promise.withResolvers<{ data: Address }>();
  const read = createAssemblyCodeReader({
    call: () => late.promise,
    getCode: async ({ blockNumber }: { blockNumber: bigint }) => {
      assert.equal(blockNumber, 80n);
      return "0x6000";
    },
  } as unknown as PublicClient);
  const result = read(a(3), 80n);
  await Promise.resolve();
  t.mock.timers.tick(1500);
  assert.equal(await result, keccak256("0x6000"));
  late.resolve({ data: concatHex(["0x00", keccak256("0x6001")]) });
  assert.equal(await read(a(3), 80n), keccak256("0x6000"));
  t.mock.timers.tick(30_000);
  assert.equal(await read(a(3), 81n), keccak256("0x6001"));
});

test("malformed hashes, missing accounts and empty code cannot pass as valid code", async () => {
  let fallback = 0, calls = 0;
  let data = "0x01";
  const read = createAssemblyCodeReader({
    call: async () => { calls++; return { data }; },
    getCode: async () => { fallback++; return "0x6000"; },
  } as unknown as PublicClient);
  await assert.rejects(read("0x1234", 20n), /invalid-code-target/);
  await assert.rejects(read(a(0), 20n), /invalid-code-target/);
  assert.equal(calls, 0);
  for (data of ["0x01", "0x00" + "ff".repeat(64), "0x00" + "zz".repeat(32), "0x01" + "ff".repeat(32)]) {
    await assert.rejects(read(a(1), 20n), /invalid-code-hashes/);
  }
  for (data of ["0x00" + "00".repeat(32), concatHex(["0x00", keccak256("0x")])]) assert.equal(await read(a(1), 20n), undefined);
  assert.equal(fallback, 0);
});

test("assembly write overlaps token checks and a full fresh proof without trusting prior addresses", async () => {
  const [taxFactory, taxVault, token, factory, runtimeVault, beacon, vaultImpl, factoryImpl, user, nextImpl] =
    Array.from({ length: 10 }, (_, i) => a(i + 1));
  const pin = { kind: "immutable", codeHash: keccak256("0x6000") } as const;
  const implementationCodeHash = keccak256("0x6002");
  const beaconPin = {
    kind: "eip1967-beacon", codeHash: pin.codeHash, beacon, implementation: vaultImpl,
    beaconCodeHash: keccak256("0x6001"), implementationCodeHash,
  } as const;
  const approval = {
    chainId: 56, manifestSha256: "a".repeat(64), componentSha256: "b".repeat(64),
    taxFactory, businessFactory: factory,
    businessFactoryCode: { kind: "eip1967", codeHash: pin.codeHash, implementationCodeHash },
    taxVaultCode: beaconPin, runtimeCode: beaconPin, revealValueWei: 1n,
    tokenSpending: { tokenCode: pin, maxApprovalWei: 100n },
  } as const;
  const create = "function createFarm(string name,uint256 expectedBurnCost,string logoCID) returns (uint256)";
  const allow = [
    "function commitTapeout(bytes32 commitment)",
    "function revealTapeout(address receiver,uint256[5] sortedIds,bytes netlist,bytes32 userNonce,bytes32 salt) payable returns (uint256 minerId)",
    "function approve(address spender,uint256 amount) returns (bool)", create,
  ];
  const manifest = { artifactId: "test", match: { bindings: [{ chainId: 56, factoryAddress: taxFactory,
    resolvedContracts: [{ id: VAULT_ASSEMBLY_ID, label: "vault", resolver: "function businessVault() view returns (address)", allow }],
  }] } } as VaultManifest;
  let block = 50n, factoryTarget = factoryImpl, allowance = 50n, bound = runtimeVault;
  const gate = Promise.withResolvers<void>();
  const calls: string[] = [];
  const client = {
    getChainId: async () => 56,
    getBlockNumber: async (options: { cacheTime: number }) => { assert.equal(options.cacheTime, 0); return block; },
    async getCode({ address, blockNumber }: { address: Address; blockNumber: bigint }) {
      assert.equal(blockNumber, block);
      calls.push("code:" + address);
      if (address === vaultImpl || address === factoryImpl) return "0x6002";
      return address === beacon ? "0x6001" : "0x6000";
    },
    async getStorageAt({ address, blockNumber }: { address: Address; blockNumber: bigint }) {
      assert.equal(blockNumber, block);
      if (address === factory && blockNumber === 51n) await gate.promise;
      return padHex(address === factory ? factoryTarget : beacon, { size: 32 });
    },
    async readContract({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) {
      assert.equal(blockNumber, block);
      calls.push(functionName);
      if (blockNumber === 51n && ["businessVault", "runtimeState"].includes(functionName)) await gate.promise;
      const reads: Record<string, unknown> = { businessVault: bound, businessFactory: factory, taxFactory, taxToken: token,
        taxVault, implementation: vaultImpl, runtimeState: { token }, allowance };
      return reads[functionName];
    },
  } as unknown as PublicClient;
  const rt = createResolvedContractRuntime({
    manifest, client, context: { chainId: 56, factoryAddress: taxFactory, vaultAddress: taxVault, tokenAddress: token } as VaultRuntimeContext,
    getWallet: async () => ({ address: user, chainId: 56 }),
    vaultAssembly: { approval, verifiedManifestSha256: approval.manifestSha256, verifiedComponentSha256: approval.componentSha256 },
  });
  const contract = await rt.resolveContract(VAULT_ASSEMBLY_ID, []);
  const request = { contract, abi: parseAbi([create]), functionName: "createFarm", args: ["Test", 20n, ""] };
  calls.length = 0;
  block = 51n;
  let returned = false;
  const validating = rt.validate(rt.snapshot(request), true).then(result => { returned = true; return result; });
  try {
    await new Promise<void>(resolve => setImmediate(resolve));
    for (const item of ["runtimeState", "allowance", "taxVault", "code:" + factoryImpl, "code:" + token]) {
      assert(calls.includes(item), "must start while binding and storage are pending: " + item);
    }
    assert.equal(returned, false);
  } finally { gate.resolve(); }
  assert.equal((await validating).request.address, runtimeVault);
  block = 52n;
  allowance = 101n;
  await assert.rejects(rt.validate(rt.snapshot(request), true), /allowance-cap-exceeded/);
  allowance = 50n;
  factoryTarget = nextImpl;
  await assert.rejects(rt.validate(rt.snapshot(request), true), /implementation-hash-mismatch/);
  assert(calls.includes("code:" + nextImpl));
  factoryTarget = factoryImpl;
  // A well-formed but incorrect hash cannot be rescued by a valid getCode.
  const oldCalls = calls.filter(name => name.startsWith("code:")).length;
  Object.assign(client, { call: async ({ data }: { data: string }) => {
    // Each target takes 26 bytes and the final RETURN sequence takes 6.
    const count = ((data.length - 2) / 2 - 6) / 26;
    return { data: "0x00" + "ff".repeat(32 * count) };
  } });
  await assert.rejects(rt.validate(rt.snapshot(request), true), /code-hash-mismatch/);
  assert.equal(calls.filter(name => name.startsWith("code:")).length, oldCalls);
  Object.assign(client, { call: undefined });
  bound = a(21);
  await assert.rejects(rt.validate(rt.snapshot(request), true), /resolved-address-changed/);
});

const definition: ManifestResolvedContract = { id: "position", label: "nft", resolver: "function poolOf(uint256 round) view returns (address)", allow: ["function claim(uint256 amount,address to)"], read: ["function pending() view returns (uint256)"], codeHash: keccak256("0x6000"), checks: [{kind:"owner",target:"resolved"},{kind:"recipient",function:"function claim(uint256 amount,address to)",arg:1},{kind:"balance",function:"function claim(uint256 amount,address to)",amountArg:0,token:"resolved",owner:"resolved"}] };
function fixture(custom = definition, targetPolicy: "strict" | "warn" = "strict") {
  custom = structuredClone(custom);
  const state = { address:a(5), user:a(9), chain:56, code:"0x6000" as `0x${string}`, owner:a(9), balance:100n, blocks:0, warnings:0, seen:[] as bigint[] };
  const client = { getChainId:async()=>state.chain, getBlockNumber:async()=>BigInt(++state.blocks), getCode:async()=>state.code,
    readContract:async({functionName,blockNumber}:{functionName:string;blockNumber:bigint})=>{ state.seen.push(blockNumber); return functionName==="poolOf" ? state.address : functionName==="balanceOf" ? state.balance : state.owner; }
  } as unknown as PublicClient;
  const manifest = {artifactId:"artifact",match:{bindings:[{chainId:56,factoryAddress:a(1),resolvedContracts:[custom]}]}} as VaultManifest;
  const context = {chainId:56,factoryAddress:a(1),vaultAddress:a(2),tokenAddress:a(3)} as VaultRuntimeContext;
  const make = () => createResolvedContractRuntime({client,manifest,context,targetPolicy,getWallet:async()=>({address:state.user,chainId:state.chain}),warn:()=>{state.warnings++;}});
  const runtime = make();
  const request = (contract: Awaited<ReturnType<typeof runtime.resolveContract>>) => ({contract,abi:parseAbi(custom.allow),functionName:"claim",args:[50n,a(9)]});
  return {state,runtime,make,manifest,context,request};
}

test("genuine frozen handles resolve at the Vault and revalidate all checks at one block",async()=>{
 const f=fixture(); const args=[12n]; const handle=await f.runtime.resolveContract("position",args); args[0]=99n;
 assert.deepEqual(handle.args,[12n]); assert(Object.isFrozen(handle.args)); assert(Object.isFrozen(handle));
 const prepared=f.runtime.snapshot(f.request(handle)); const checked=await f.runtime.validate(prepared,true);
 assert.equal(checked.sender,a(9)); assert.equal(checked.request.address,a(5)); assert.equal(checked.blockNumber,2n);
 assert.deepEqual(f.state.seen,[1n,2n,2n,2n]);
});
test("forged, cloned, cross-runtime and handle+address requests fail closed",async()=>{
 const f=fixture(); const h=await f.runtime.resolveContract("position",[1n]);
 for(const fake of [{...h},structuredClone(h)]) assert.throws(()=>f.runtime.snapshot(f.request(fake)),/forged/);
 assert.throws(()=>f.make().snapshot(f.request(h)),/expired/);
 assert.throws(()=>f.runtime.snapshot({...f.request(h),address:a(5)}),/handle-with-address/);
});
test("post-resolution address, code, owner, wallet, chain and balance changes are rejected",async()=>{
 for(const change of [
  (f:ReturnType<typeof fixture>)=>{f.state.address=a(6);},(f:ReturnType<typeof fixture>)=>{f.state.code="0x6001";},
  (f:ReturnType<typeof fixture>)=>{f.state.owner=a(6);},(f:ReturnType<typeof fixture>)=>{f.state.user=a(6);},
  (f:ReturnType<typeof fixture>)=>{f.state.chain=97;},(f:ReturnType<typeof fixture>)=>{f.state.balance=1n;}
 ]) { const f=fixture();const h=await f.runtime.resolveContract("position",[1n]);const p=f.runtime.snapshot(f.request(h));change(f); await assert.rejects(f.runtime.validate(p,true,a(9))); }
});
test("wrong selector, native value, recipient and read function are denied",async()=>{
 const f=fixture(); const h=await f.runtime.resolveContract("position",[1n]);
 for(const patch of [{abi:parseAbi(["function steal(uint256,address)"]),functionName:"steal"},{value:1n},{args:[50n,a(8)]}]) await assert.rejects(f.runtime.validate(f.runtime.snapshot({...f.request(h),...patch}),true));
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({contract:h,abi:parseAbi(["function owner() view returns(address)"]),functionName:"owner"}),false),/selector/);
});
test("snapshot defeats mutation across asynchronous lookup and uses host-owned binding copies",async()=>{
 const f=fixture();const h=await f.runtime.resolveContract("position",[1n]);const r=f.request(h);const p=f.runtime.snapshot(r);
 r.args[0]=999n;f.context.vaultAddress=a(77);f.manifest.match.bindings[0].resolvedContracts![0].allow=["function steal()"];
 assert.equal((await f.runtime.validate(p,true)).request.args?.[0],50n);
});
test("raw writes are allowed only to the active host/binding targets; labels grant nothing",async()=>{
 const f=fixture();const r={contract:"nft",address:a(99),abi:parseAbi(["function claim()"]),functionName:"claim"};
 await assert.rejects(f.runtime.validate(f.runtime.snapshot(r),true),/unapproved-raw-target/);
 await f.runtime.validate(f.runtime.snapshot({...r,address:a(2)}),true);
 const w=fixture(structuredClone(definition),"warn");await w.runtime.validate(w.runtime.snapshot(r),true);assert.equal(w.state.warnings,1);
});
test("a valid EIP-6551 proxy cannot use a generic write even when its address is declared",async()=>{
 const f=fixture();f.state.code=`0x363d3d373d3d3d363d73${a(4).slice(2)}5af43d82803e903d91602b57fd5bf3${"00".repeat(128)}`;
 assert(isEip6551Proxy(f.state.code)); assert(!isEip6551Proxy("0x363d3d373d3d3d363d73"));
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({address:a(2),abi:parseAbi(["function executeCall(address,uint256,bytes)"]),functionName:"executeCall",args:[a(3),0n,"0x"]}),true),/account-requires-profile/);
});
test("bounded payable methods, view reads and implementation pins are enforced",async()=>{
 const payable:ManifestResolvedContract={...structuredClone(definition),allow:["function claim(uint256 amount,address to) payable"],checks:[],payable:true,maxValueWei:"10",read:"any"};
 const f=fixture(payable);const h=await f.runtime.resolveContract("position",[1n]);await f.runtime.validate(f.runtime.snapshot({...f.request(h),value:10n}),true);
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({...f.request(h),value:11n}),true));
 await f.runtime.validate(f.runtime.snapshot({contract:h,abi:parseAbi(["function pending() view returns(uint256)"]),functionName:"pending"}),false);
 await assert.rejects(f.runtime.validate(f.runtime.snapshot(f.request(h)),false),/read-not-view/);
 const bad=fixture({...structuredClone(definition),codeHash:undefined,codePattern:"eip6551-proxy"}); await assert.rejects(bad.runtime.resolveContract("position",[1n]),/code-pattern/);
});

test("implementation pins read actual implementation bytecode at the validation block", async () => {
 const proxy = `0x363d3d373d3d3d363d73${a(4).slice(2)}5af43d82803e903d91602b57fd5bf3${"00".repeat(128)}` as `0x${string}`;
 let implementationCode = "0x6001" as `0x${string}`;
 const reads: Array<{address:Address;blockNumber:bigint}> = [];
 const client = { getChainId:async()=>56,getBlockNumber:async()=>77n,
  readContract:async()=>a(5), getCode:async (request:{address:Address;blockNumber:bigint})=>{reads.push(request);return request.address===a(4)?implementationCode:proxy;} } as unknown as PublicClient;
 const runtime = createResolvedContractRuntime({client,manifest:{artifactId:"pinned",match:{bindings:[{chainId:56,factoryAddress:a(1),resolvedContracts:[{id:"pinned",label:"nft",resolver:"function poolOf(uint256) view returns(address)",allow:["function claim()"],codePattern:"eip6551-proxy",implementationCodeHash:keccak256(implementationCode)}]}]}} as VaultManifest,context:{chainId:56,factoryAddress:a(1),vaultAddress:a(2),tokenAddress:a(3)} as VaultRuntimeContext,getWallet:async()=>({address:a(9),chainId:56})});
 await runtime.resolveContract("pinned",[1n]);assert.deepEqual(reads,[{address:a(5),blockNumber:77n},{address:a(4),blockNumber:77n}]);
 implementationCode="0x6002";await assert.rejects(runtime.resolveContract("pinned",[1n]),/implementation-hash-mismatch/);
});
test("ownerOf checks and read overloads use the selected selector",async()=>{
 const f=fixture({...structuredClone(definition),checks:[{kind:"ownerOf",target:"resolved",resolverArg:0}],read:"any"});
 const h=await f.runtime.resolveContract("position",[12n]);await f.runtime.validate(f.runtime.snapshot(f.request(h)),true);
 const overloaded=parseAbi(["function pending() returns(uint256)","function pending(uint256) view returns(uint256)"]);
 await f.runtime.validate(f.runtime.snapshot({contract:h,abi:overloaded,functionName:"pending",args:[1n]}),false);
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({contract:h,abi:overloaded,functionName:"pending",args:[]}),false),/read-not-view/);
});

test("reviewed execute handles accept nested calldata and keep selector, value, ownership and snapshot checks",async()=>{
 const signature="function execute(address target,uint256 value,bytes data,uint8 operation) payable returns(bytes)";
 const custom:ManifestResolvedContract={...structuredClone(definition),allow:[signature],checks:[{kind:"owner",target:"resolved"}],payable:true,maxValueWei:"10"};
 const f=fixture(custom);const h=await f.runtime.resolveContract("position",[1n]);
 const request={contract:h,abi:parseAbi([signature]),functionName:"execute",args:[a(3),7n,"0x12345678",0],value:10n};
 const prepared=f.runtime.snapshot(request);
 request.args[2]="0xffffffff";
 const checked=await f.runtime.validate(prepared,true);
 assert.equal(checked.request.address,a(5));assert.equal(checked.request.args?.[2],"0x12345678");
 // Same name does not authorize a different overload or a forged handle.
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({...request,abi:parseAbi(["function execute(address,uint256,bytes)"]),args:[a(3),0n,"0x"]}),true),/selector-not-allowed/);
 assert.throws(()=>f.runtime.snapshot({...request,contract:{...h}}),/forged-or-expired-handle/);
 await assert.rejects(f.runtime.validate(f.runtime.snapshot({...request,value:11n}),true),/value-not-allowed/);
 f.state.owner=a(8);await assert.rejects(f.runtime.validate(prepared,true),/ownership-check-failed/);
 f.state.owner=a(9);f.state.address=a(6);await assert.rejects(f.runtime.validate(prepared,true),/resolved-address-changed/);
 const undeclared=fixture();const other=await undeclared.runtime.resolveContract("position",[1n]);
 await assert.rejects(undeclared.runtime.validate(undeclared.runtime.snapshot({...request,contract:other}),true),/selector-not-allowed/);
 const proxy=fixture({...custom,codeHash:undefined,codePattern:"eip6551-proxy"});
 proxy.state.code=`0x363d3d373d3d3d363d73${a(4).slice(2)}5af43d82803e903d91602b57fd5bf3${"00".repeat(128)}`;
 const account=await proxy.runtime.resolveContract("position",[1n]);
 await proxy.runtime.validate(proxy.runtime.snapshot({...request,contract:account}),true);
});
