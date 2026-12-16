# Vault-resolved contracts, version 1

`match.bindings[].resolvedContracts` supports reviewed dynamic Vault-owned token/NFT modules without changing the Vault contract. It complements `withdrawNftAccount`; the dedicated NULL bag withdrawal profile provides deployment pins and receipt-effect verification. A resolver must already exist on the Vault, accept one or more inputs and return exactly one address. NULL's `item(id)` tuple is not such a resolver.

Declare a policy only on its factory binding, for example:

```json
"resolvedContracts": [{
  "id": "position",
  "label": "nft",
  "resolver": "function poolOf(uint256 round) view returns (address)",
  "allow": ["function claim(uint256 amount,address to)"],
  "read": ["function pending() view returns (uint256)"],
  "checks": [
    { "kind": "owner", "target": "resolved" },
    { "kind": "recipient", "function": "function claim(uint256 amount,address to)", "arg": 1 }
  ]
}]
```

The signatures above are an illustration, not NULL ABI. Include the actual reviewed ABI. A declaration is review intent; production authorization comes from the host accepting the hash-verified artifact and its binding. Workbench prints every resolver, signature, code constraint, check and native-value cap, and always requires manual review. Do not accept an unreviewed manifest as authorization. Vault/factory provenance, upgrade authority and actual method semantics must be checked during review.

```ts
const position = await sdk.resolveContract("position", [round]);
// Use the genuine handle, never position.address as a write target.
const prepared = await sdk.simulateContract({
  contract: position,
  abi: parseAbi(["function claim(uint256 amount,address to)"]),
  functionName: "claim",
  args: [amount, sdk.wallet.address],
});
const hash = await sdk.writeContract(prepared.request);
const receipt = await sdk.waitForTx(hash);
if (receipt.status === "success") await sdk.refetch();
// Localize success/failure states and disable repeat clicks while pending.
```

Handles are frozen informational objects backed by a private WeakMap. Clones, forged handles, another Provider's handles, and handle+address overrides are rejected. Arguments/ABI and host policy/context are snapshotted to prevent mutation during asynchronous checks. Provider/context replacement invalidates old handles. Never persist a handle; resolve it again after a host/wallet change.

For writes, the runtime re-resolves the address, checks code and fixed predicates at one block, simulates, then repeats checks immediately before sending. It confirms the current wallet and network, including after simulation. Failed checks send nothing. Wallet confirmation/mining happen later: client checks are not an atomic on-chain allowlist and cannot prevent an upgrade or state change in that interval. Target contracts must enforce ownership and other critical permissions themselves. A successful generic receipt does not prove a token transfer effect; NULL's detailed receipt verification remains exclusive to its dedicated profile.

## Deliberately bounded rules

- At most 8 definitions per factory binding, 16 write signatures per ordinary definition, 8 fixed checks. Ordinary resolver signatures are view/pure, have 1-32 inputs and exactly one address output. The reserved assembly profile has one zero-argument resolver and a fixed list of reviewed write ABIs.
- Writes require an exact declared selector and reviewed ABI encoding. A literal `execute` signature is allowed only when explicitly listed in `allow` on a human-reviewed resolver and called with its genuine handle; it may accept dynamic `bytes`, including tuple/array forms. `executeCall`, `executeBatch`, multicall, delegatecall, approvals and listed administrative methods/selectors remain excluded. Dynamic `bytes` inputs remain excluded for other write methods. These syntactic rules do not establish method safety; review the code and arguments.
- Native value defaults to zero. `payable: true` requires a positive decimal `maxValueWei` and the selected function must be payable. The cap is per transaction, not a cumulative spending limit. General fee/gas ceilings remain unchanged.
- `read` defaults to `"any"` view/pure ABI methods; use a signature list for tighter reads.
- `codePattern: "eip6551-proxy"` verifies the full reference proxy shape including its footer. `codeHash` pins the runtime bytecode. `implementationCodeHash` is allowed only with that proxy pattern and pins its embedded implementation. A shape check alone does not prove registry provenance, NFT ownership or trusted implementation. Review/check these separately; NULL's dedicated profile does so.
- Fixed checks: `owner` calls owner() on Vault/resolved target; `ownerOf` calls ownerOf(resolver argument) and compares with sender; `recipient` compares a method's address argument with sender; `balance` bounds a method's uint argument by token balanceOf(user/resolved). Function/argument indexes are explicit. No arbitrary predicate strings, callback, expression evaluation or DSL.

## Reviewed execute exception

An artifact may declare the actual reviewed execution ABI in a factory binding's `resolvedContracts[].allow`, for example:

```json
"allow": ["function execute(address target,uint256 value,bytes data,uint8 operation) payable returns (bytes)"]
```

Use that exact ABI with the genuine handle:

```ts
const account = await sdk.resolveContract("reviewed-account", [tokenId]);
const prepared = await sdk.simulateContract({
  contract: account,
  abi: parseAbi(["function execute(address target,uint256 value,bytes data,uint8 operation) payable returns (bytes)"]),
  functionName: "execute",
  args: [target, 0n, calldata, 0],
});
const hash = await sdk.writeContract(prepared.request);
```

The resolver id and signature must be declared in the reviewed manifest. This is not a manifest `reviewed: true` switch: production still trusts only a host-accepted, hash-verified artifact and binding. Workbench keeps the manual-review warning, full signatures, code constraints and fixed checks, and specifically calls out nested targets, calldata/selectors, operation modes, amounts/value and contract-enforced authorization. The SDK validates the outer call and configured checks; it does not decode or allowlist the nested calldata. `maxValueWei` caps outer transaction value, not amounts or forwarded value encoded in arguments.

The exception applies to genuine resolved handles only. Raw requests retain the NULL four-argument selector guard and EIP-6551 target restrictions. Undeclared overloads, forged/expired handles, handle+address overrides and caller changes to the component's manifest copy cannot grant permission. Re-resolution, code/ownership checks, value caps, simulation and wallet/chain checks still run before sending. The dedicated `withdrawNftAccount` API retains its deployment pins and detailed withdrawal receipt verification.

`@flapsdk/vault-runtime@0.1.36` introduced this reviewed execute exception; `0.1.35` rejects these declarations. Upgrade Workbench and the main host to the same compatible published SDK before accepting execute artifacts. The `0.1.37` IPFS release preserves this scope. Manifest schema, package format and runtime contract versions are unchanged; no new declaration fields are needed.

## Raw targets and host integration

Production uses `contractTargetPolicy="strict"` (the default). Raw writes only reach the host's current Vault/token/factory, payment/quote/dividend token or active binding's declared fixed targets. A `contract: "nft"` label does not grant an address permission. Generic raw writes to a recognized EIP-6551 reference proxy fail regardless of its address or execution selector; use a dedicated profile or reviewed handle. The code-pattern check cannot identify every custom account implementation.

Local template and Workbench preview use `"warn"` to inventory legacy derived writes. The checker emits `manual-review/legacy-derived-write-target`. This is a migration aid, never production authorization; migrate affected artifacts before strict rollout. Reads keep their existing address behavior. Fixed external contracts remain declared in `externalContracts`.

`VaultRuntimeProvider` is available only from `@flapsdk/vault-runtime/host`, which artifact imports cannot access. Component SDK module shims remove the Provider even on older installed runtimes. The host refuses a resolvedContracts artifact unless `RESOLVED_CONTRACTS_VERSION === 1` and runtime-contract flags `resolvedContracts`, `strictContractTargets`, and `hostOnlyProvider` are all 1. Existing artifacts must also be checked for raw derived writes before upgrading the production host.

## Host-approved Vault assembly

The assembly profile in Runtime `0.1.46` supports BNB Smart Chain (56) and BNB Testnet (97). Before enabling writes, the receiving host must approve the artifact and its contract configuration on the active chain. Declare the following as the factory binding's sole entry in `resolvedContracts`:

```json
{
  "id": "vault-assembly-v1",
  "label": "vault",
  "resolver": "function businessVault() view returns (address)",
  "allow": [
    "function commitTapeout(bytes32 commitment)",
    "function revealTapeout(address receiver,uint256[5] sortedIds,bytes netlist,bytes32 userNonce,bytes32 salt) payable returns (uint256 minerId)"
  ]
}
```

Keep both `commitTapeout` and `revealTapeout` in `allow`. A component that needs on-chain miner verification may also declare `function verifyMiner(uint256 minerId) returns (bool)`. The host must review the updated manifest and component digests before enabling verification. `commitTapeout` and `verifyMiner` accept zero native value. `revealTapeout` requires the approved exact value and a 35-byte netlist.

The same binding can also declare the exact ABI signatures for `approve`, `openFarmStake`, `openFarmStakeAmount`, `buyFuel`, `claimMiner`, `claimMany`, `claimRewards`, `claimStakeReward`, `claimStakePrincipal`, and `claimFarmProduction`. These methods take zero native value. Add each method only after reviewing the exact call in the artifact. `claimRewards` requires its account argument to match the connected wallet. Review principal withdrawal separately from claiming rewards.

Farm management uses `createFarm(string name,uint256 expectedBurnCost,string logoCID) returns (uint256)`, `upgradeFarm(uint256 id)`, `joinFarm(uint256 id,uint256 farmId)`, and `exitFarm(uint256 id)` through the same handle, all with zero native value. Read the current creation quote and pass its burn cost. The SDK checks the current token code and allowance cap before creation and upgrade and bounds the creation burn cost in token base units. Join and exit use the current Runtime without a token approval requirement.

To enable approval, farm creation or upgrade, staking or fuel, the host approval must include `tokenSpending` with the reviewed `tokenCode` pin and a finite `maxApprovalWei` in the project's token base units. Use the genuine assembly handle to simulate and write `approve(address spender,uint256 amount) returns (bool)` with `spender` set to `handle.address`. The SDK submits this one selector to the current tax token, checks that it matches the Runtime's token and verifies the candidate spender, approval amount and token code. The wallet request follows a successful `true` simulation. After a successful approval receipt, read `allowance(owner, handle.address)` on the token before the dependent action. Approve only the amount that action needs. An approval of zero can revoke an existing allowance.

Staking and fuel continue to target the current Runtime. The SDK checks the token and its code, the connected wallet's allowance to that Runtime and the explicit stake amount or maximum fuel cost against the approved cap. The host repeats all project and code checks before wallet submission. Token approval persists on-chain until it is used or changed by the owner. Vaults using the original assembly methods can keep their existing approval shape.

The component uses `await sdk.resolveContract("vault-assembly-v1", [])` and the resulting handle on the normal simulation and write path. With this profile active, raw contract writes are rejected. Read calls still use the ordinary Vault path.

Only the host can pass `vaultAssembly` to `VaultRuntimeProvider`. Match the active chain and verified manifest and component SHA-256 digests against an independently approved record. The record supplies its `chainId`, both Factory addresses, business Factory code, tax Vault and Runtime BeaconProxy pins, and the exact reveal value in wei. The host supplies the verified token and tax Vault. Without a matching approval, the artifact can render and read data, but assembly writes are rejected. Review the actual proxy bytecode, external libraries and upgrade authority. Each BeaconProxy pin includes the proxy bytecode hash, Beacon address and bytecode hash, and implementation address and bytecode hash.

The SDK reads `businessVault()` on the current tax Vault and verifies the Runtime's `taxVault()` back-reference. It also checks that the token and Factory addresses match. For each proxy it reads the ERC-1967 Beacon slot, confirms the reviewed Beacon and calls `implementation()` there. Reads use the same block within each verification. The binding and code checks repeat after simulation. The wallet submits directly to the Runtime. On-chain rules still govern the commit window, sender, materials, payload and fees at execution, when Beacon state may have changed again.

The SDK checks independent bindings, token state and spending limits in parallel. It groups known code targets at each validation block into read-only `eth_call` queries using `EXTCODEHASH`. The host still supplies the approved hashes. The SDK checks every proxy slot, Beacon and implementation against the current binding. No new contract deployment or UI change is required. A failed or unsupported hash query falls back to `eth_getCode` at the same block. Missing code, malformed hash lists and hash mismatches block the operation. No previous verification result authorizes a later write.

Run `yarn test:resolved-contracts` to check the manifest rules and `yarn test:runtime-provider` for the browser wallet fixture. The assembly profile calls `businessVault()` on the current tax Vault with zero arguments and rejects a declaration that resolves by project ID. The browser fixture covers both BNB chains and an upgrade after simulation with unchanged proxy bytecode.

For live testnet acceptance, use two projects on the same Factory. The wallet on A must commit, wait for the reveal window to open, reveal, then verify the new miner. Check successful receipts on A and confirm the miner is verified on-chain. Passing B's project ID or overriding the verification target with B's Runtime on the A page must fail before any wallet request. Get the Factory addresses, the two project IDs, both tokens, tax Vaults and Runtimes, reviewed Beacon and implementation evidence, fee, a test wallet with eligible materials and gas, and the exact Factory-bound UI source package.

Continue on A with token approval, staking, fuel and each configured claim. Verify the approval target and spender, the successful receipts, post-transaction allowance and balances, and the live stake, fuel and reward state. Use a project with staking and fuel enabled and an eligible wallet with tokens, a miner, a farm or position, and claimable balances. On A, a B Runtime spender, unreviewed recipient or excess amount must fail before the wallet request.

On a project with farms enabled, check creation with the live quote, upgrade an eligible farm, and join and exit using a verified miner. Check receipts and the farm's level, membership and token balance after the relevant actions.

### TAPEX Next v1.3

Keep `vault-assembly-v1` and use the same genuine handle for simulation and writes. All nine v1.3 writes described below take zero native value. Use the ABI for the deployed implementation in both `VaultABI.ts` and `allow`. Legacy and v1.3 `claimMany` and `claimRewards` share their selectors. Declare one return ABI per selector. The v1.3 tuples end with `minerBurnAmounts`, `minerPayoutWads`, and `totalMinerBurn`, in that order. Artifacts that use the legacy tuple keep their existing declaration.

| Write | SDK rule |
| --- | --- |
| `joinFarm(uint256,bytes8)` | Use the public farm code returned by `encodeVaultAssemblyFarmCode`. The legacy `joinFarm(uint256,uint256)` remains available when explicitly declared. |
| `claimBurnPowerReward(uint256)`, `claimMany(uint256[])`, `claimRewards(address,uint256[],uint256[],uint256[])` | The deployed contract determines entitlement. Each v1.3 batch list can contain at most 20 entries. The `claimRewards` account must be the connected wallet. |
| `checkpoint(uint256)`, `checkpointFarmStats(uint256,uint256)` | Pass a positive `maxSteps` of at most 200 for the global checkpoint and 100 for a farm. |
| `clearExpiredTapeout(address,bytes32)` | The action is permissionless and the contract checks expiry. The Vault UI uses the connected wallet as `designer` when clearing a commitment from that wallet's own assembly flow. |
| `openFarmStakeWithProof(uint256,bytes8,uint256,uint256,bytes)`, `burnForFarmPower(bytes8,uint256,uint256,bytes)` | Pass a positive `amount` in project-token base units and a positive `minPower`. The amount is the third stake argument and second burn argument. The approval, allowance and spend checks apply to the current project token and reviewed Runtime. The deployed contract validates the proof during SDK simulation and again on chain. |

Import `encodeVaultAssemblyFarmCode` from `@/src/sdk`. Pass the plain public code as exactly eight UTF-8 bytes. The helper returns `code` for `bytes8` arguments and `id` for numeric farm ID arguments, including the `claimRewards` farm list. For the F009 membership flow, require a verified, unlisted miner owned by the connected wallet. Show the one-hour lock and the owner's commission at the current farm level.

For staking and burning, use the deployed `previewParticipation` ABI through the ordinary SDK read path. Derive `minPower` from the preview using the same price proof as the write and apply the user's slippage tolerance. Show the project-token debit and expected base power before confirmation. For staking, show that funds stay locked until maturity and that the unlock time rounds up to a whole hour. For burning, show that the transfer to `DEAD` is irreversible. Preserve the confirmed `minPower` through simulation and submission. Use `0x` for the token-denominated route. USD-denominated power uses the entry price (F023). Acquire its proof after the allowance step and refresh it after 40 seconds. If a refreshed quote changes the terms the user confirmed, present them again before submitting. If allowance is insufficient, request the precise required allowance to the reviewed Runtime and re-read it after a successful approval receipt.

Use the deployed `previewClaimRewards` ABI to show `nextPayout` and `nextBurn` before signing a claim with decay enabled. Explain that claiming reduces the payout ratio for later claims and burns the withheld portion. After confirmation, read `RewardsClaimed` or `MinerBatchClaimed` for actual results, or label the pre-signature preview as an estimate. Refresh the affected reward and balance reads after success.

Include the deployed contract's `CheckpointRequired` error fragment in the SDK request ABI. The SDK preserves custom error fragments for decoding and uses the reviewed function ABI for the call. On `CheckpointRequired`, ask the user to confirm a checkpoint transaction. After a successful receipt, read the actual `asOf` cursor and completion state. An updated `complete=false` indicates partial progress. Refresh the preview and any required price proof before offering to retry the original action.

Roll out the matching template checker, Workbench checker and host SDK before accepting a new v1.3 artifact. Rebuild the exact UI source package with the compatible release, review the resulting manifest and component digests for the intended deployment, and verify the contract links and code pins. Host approval remains scoped to that artifact and deployment. SDK fixture tests cover the write policy. Verification of the TAPEX UI, price-proof route and resulting balances requires the actual v1.3 source package and deployed contracts.

## Validation and release

Run `yarn test:resolved-contracts`, `yarn test:runtime-provider`, `yarn test:nft-account-withdrawal`, lint/typecheck and checker selftests. Tests include genuine/forged/expired handles, post-resolution address/code/implementation/owner/wallet/chain changes, ABI/selectors, native-value caps, recipient/balance, overloads, manifest/context mutation and real React Provider wiring with mocked chain clients. They are not an audit or a real project's fork proof.

Commit SDK changes, build one protected canary with `yarn runtime:pack:canary`, and run the same tarball in Workbench and the main host through `runtime:test:canary`. Official release packaging retains its existing freshness/main gate. After review/merge/release, update both consumers to the exact published runtime and lockfile. Canary verification does not publish npm, approve a live artifact, send a transaction, or modify a contract.

After packaging, also run `yarn test:runtime-provider --package` to exercise the generated host-client/SDK entrypoints in a browser, including reviewed execute calls. The runtime uses the automatic JSX transform and must mount without a global React variable.
