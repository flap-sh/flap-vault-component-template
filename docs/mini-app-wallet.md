# Shared wallet SDK for Vault UI and independent Apps

New development supports Vault UI and Mini App v2 only. Mini App v1 is deprecated for new development; existing bound-App SDK and wallet behavior remains compatible.

Vault UI and Mini App v2 use the same `@flapsdk/vault-runtime`, SDK implementation and host wallet. The npm `latest` and `next` tags select release channels for this package. See [main/latest release and host rollout status](main-migration.md).

Existing Vault UI keeps `const sdk = useFlapSdk()` and its bound Token/Vault context. Independent Apps use `const sdk = useFlapSdk({ chainId: 56 })` from `@/src/sdk`, with no fake CA or factory binding. `useMiniAppSdk()` remains backward compatible for old App identity/session consumers; its `forChain(56)` returns the same chain API.

The chain API provides `wallet`, `readContract`, `simulateContract`, `writeContract`, `resolveContract`, `waitForTx`, `getBalance`, `getGasPrice`, `getBlockNumber`, bounded `getContractEvents`, `uploadImage`, `uploadText`, `openExplorerTx` and declared-contract `sendTransaction`. Vault-specific NFT account withdrawals, resolved module policies and token-market context retain their existing bound APIs; independent identity does not invent those contexts. A wallet transaction does not require a second SIWE login. Session authentication is distinct from the connected signing wallet.

## Request a host-approved message signature

Standalone Mini Apps can request message signing through the optional
`signing` property of `useMiniAppSdk()`. Call `signing.open()` from a button
or other deliberate user action. It takes no arguments and requests a message
signature without sending a transaction.

```tsx
const { signing } = useMiniAppSdk();

async function requestSignature() {
  if (!signing) return { status: "unavailable" as const };
  return signing.open();
}
```

A `ready` result includes the original 65-byte EVM signature as
`result.signature`. Other results have a status only. Handle
`cancelled`, `busy`, `unavailable`, `wrong-chain`, `context-changed`,
`popup-blocked`, and `failed` with appropriate status feedback. Treat
signatures that authorize an operation as sensitive. Keep them out of logs
and analytics.

### Host integration

The runtime contract advertises `sdkFeatures.miniAppSigning = 1`. Supply a
`MiniAppSigning` adapter to `MiniAppRuntimeProvider` only for an approved
App. The host owns the message and approval policy. Match the reviewed App
identity, check the active account and chain before opening the wallet, and
discard results if that context changes before completion. The wallet must
display the message for user confirmation. Use a distinct message domain and
purpose for each approved use.

For release, upload the source package to Artifact Workbench and use its
regular build, review, and publication flow. The production host resolves the
registered artifact at `/apps/{slug}`. The signing adapter is enabled
through host policy for the reviewed App identity. A manifest declaration or
an SDK upgrade alone does not enable signing.

## Declare reviewed transaction capabilities

Add `walletChains` and `walletContracts` to the standalone manifest. Omit both for existing read-only Apps. Network IDs must be supported by the host. Fixed targets require exact function signatures; payable functions require a positive decimal `maxValueWei`. ERC20 approve requires `approvalSpenders` and `maxApprovalWei` and never permits a different spender or unlimited approval above the declared cap.

This is illustrative ABI, not the Flap Portal ABI or a deployable factory. Use the actual reviewed deployment addresses and signatures. No transaction is sent by declaring a manifest.

```json
"walletChains": [56],
"walletContracts": [{
  "id": "portal",
  "chainId": 56,
  "address": "0x2222222222222222222222222222222222222222",
  "allow": ["function launch(uint256 version) payable", "function buy(uint256 minOut) payable", "function sell(uint256 amount,uint256 minOut)"],
  "read": ["function vaultOf(address token) view returns (address)"],
  "maxValueWei": "100000000000000000",
  "resolvedContracts": [{
    "id": "rewards-vault",
    "resolver": "function vaultOf(address token) view returns (address)",
    "allow": ["function claim()"],
    "read": ["function pending(address wallet) view returns (uint256)"]
  }]
}]
```

A resolver is a reviewed view/pure function on its fixed root with a single address output. Returned targets must contain code; `codeHash` pins deployed bytecode for either roots or resolved targets. The runtime stores genuine handles privately, re-resolves before writes, simulates dynamic writes and checks again before forwarding. Addresses supplied by an external token API, copied handles and handle/address overrides do not authorize transactions. Dynamic token approvals use a resolver policy with the exact approve signature, approved spender addresses and a bounded `maxApprovalWei` too. Critical ownership and provenance must also be enforced on-chain.

### Fixed-length inputs declared as `bytes`

A standalone resolver can declare `writeConstraints` when a reviewed method takes an exact-length payload encoded as ABI `bytes`. Set `codeHash` on both the fixed root and resolved target. Each rule selects a single entry from the resolver's `allow` list by its four-byte function selector, and must list every top-level `bytes` parameter with its zero-based ABI input index and exact length in bytes. The lengths must be positive integers and sum to at most 4096 per method. An optional decimal `valueWei` sets the exact native value for a payable method within its existing `maxValueWei`.

For example, use this rule for a method that stores a 12-byte tag. Generate the selector when authoring the manifest and put the resulting hex string in JSON.

```ts
import { toFunctionSelector } from "viem";

const signature = "function storeTag(uint256 recordId, bytes tag)";
const rule = {
  selector: toFunctionSelector(signature),
  fixedBytes: [{ index: 1, length: 12 }],
};
// Use signature in the resolver's allow list and rule in its writeConstraints.
```

The runtime checks constraints before simulation and again before wallet forwarding, using the genuine resolver handle and the reviewed ABI. Nested `bytes`, `bytes[]`, and prohibited execution or administrative methods remain blocked. Review how the contract interprets the payload and vet upgrade controls. A bytecode hash of a proxy does not pin its implementation. Length checks cover the payload size, so the contract must enforce its own payload semantics and authorization.

Use this field after the template, Workbench, and host runtime support `sdkFeatures.resolvedWriteConstraints: 1` from the same coordinated release.

## Presale quote approvals

An independent app can declare `presaleApproval` on a fixed Factory in
`walletContracts`. Set `policyId` to the host-issued policy ID,
`launcherResolver` to a resolver on that same Factory, and `maxApprovalWei` to
the maximum approved amount in the ERC20's smallest units. The Launcher
resolver's write list must include `function contributeQuote(uint256 amount)`.
The declaration requires a corresponding host policy for the chain and
Factory. It does not authorize approval on its own.

Use a genuine pool handle from `sdk.resolveContract` and call
`sdk.approveQuote({ pool, amount })` with the required amount. The runtime
resolves the ERC20 through the host, simulates the standard ERC20 approval, and
checks the pool and wallet again before submission. Wait for a successful
approval receipt before writing `contributeQuote` through the same handle.
The runtime checks the current allowance for the connected account and the
same Launcher before contributing. The raw transaction API does not accept
dynamic spender approvals. Existing fixed spender approvals use their own
`approvalSpenders` policy.

Deploy a coordinated runtime and checker that advertise
`sdkFeatures.presaleApproval = 1` and configure the reviewed host policy
before using this field.

## ERC-20 reads by token address

Standalone Mini Apps use `useFlapSdk({ chainId })` to select the network for these queries. Users can enter any deployed ERC-20 address on that network. These queries work before a pool exists, without listing the token in the manifest.

- `sdk.readErc20Metadata(token)` returns `{ name, symbol, decimals }`. Guests can call it. A missing name or symbol is returned as `null`.
- `sdk.readErc20Metadata(token, { decimalsOnly: true })` reads only the precision and returns `{ decimals }`. Guests can use it to display both sides of a pool. A missing or invalid precision causes either metadata query to fail.
- `sdk.readErc20Balance(token)` returns the connected wallet's token balance as a `bigint` in base units. The SDK reads the wallet address from the host. The query needs a connected wallet and uses the network selected by the SDK.

These methods use the host's public client and the SDK's fixed ERC-20 ABI. They don't request a signature. Runtime support is advertised by `sdkFeatures.appErc20Read = 1`.

## ERC-20 approval for a fixed Router

An independent App can declare `erc20Approval` on a fixed wallet contract entry. The entry's address is the spender. Use a nonempty list of ERC-20 addresses or the single-item wildcard list `["*"]`. The wildcard covers tokens selected at runtime on the entry's chain and receives a separate Workbench review finding.

```json
{
  "id": "memeswap-router",
  "chainId": 56,
  "address": "<deployed-router-address>",
  "allow": ["function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)"],
  "erc20Approval": {
    "allowlist": ["*"],
    "maxApprovalWei": "100000000000000000000"
  }
}
```

Use `sdk.readErc20Approval({ contractId: "memeswap-router", token })` to read the connected user's allowance and the selected token's decimals. Convert the sell quantity to base units, show the token, spender and exact quantity before confirmation, and call `sdk.approveErc20({ contractId: "memeswap-router", token, amount, account })` when allowance is insufficient. Wait for a successful receipt and check the updated allowance before submitting the Router swap. The SDK constructs and simulates the standard approve call, checks the cap, and confirms the host wallet is still on the selected chain and account before submitting. The cap is per call in the selected token's base units. A fixed cap may represent different quantities when tokens have different decimals.

The Workbench preview publish makes the artifact available for review. Formal slug binding requires an allowlisted operator's signed approval for the exact release and manifest hashes. Other review findings retain their existing release checks. Workbench and the destination host require a matching published Runtime advertising `sdkFeatures.appErc20Approval = 1`. Existing fixed ERC-20 approvals continue to use their current SDK methods.

## Shared transaction flow

`waitForTx(hash)` polls the original transaction hash through the public client selected for that operation. It queries immediately, then every 2 seconds after a pending or transient-error response, with an 8-second deadline per query and a 180-second total deadline. It returns the original success/reverted status; applications must check `status === "success"` before showing success or refreshing as successful. A timeout means the result is unknown: retain the hash and reconcile it before offering another transaction. Polling does not follow sped-up or cancelled replacement transactions; the original hash can time out. The public API and receipt fields remain compatible.

```tsx
import { parseAbi } from "viem";
import { useFlapSdk } from "@/src/sdk";

const sdk = useFlapSdk({ chainId: 56 });
// sdk.wallet.address/isConnected/isWrongNetwork use the host wallet.
// Offer sdk.wallet.connect() or explicit sdk.wallet.switchChain() as appropriate.

// Launch and buy/sell use a declared fixed Portal/factory address with its real ABI.
const prepared = await sdk.simulateContract({
  address: reviewedPortalAddress,
  abi: portalAbi,
  functionName: actualLaunchMethod,
  args: validatedLaunchArguments,
  value: nativeQuoteAmount,
});
const hash = await sdk.writeContract(prepared.request);
const receipt = await sdk.waitForTx(hash);
if (receipt.status !== "success") throw new Error("Transaction reverted");
// receipt.blockNumber and receipt.logs are available for launch event decoding.

// Rewards use a genuine handle, never an arbitrary API-returned address.
const vault = await sdk.resolveContract("rewards-vault", [selectedToken]);
const claim = await sdk.simulateContract({
  contract: vault, abi: parseAbi(["function claim()"]), functionName: "claim",
});
const claimHash = await sdk.writeContract(claim.request);
const claimReceipt = await sdk.waitForTx(claimHash);
if (claimReceipt.status === "success") await reloadRewards();
```

Localize product copy, disable repeated actions while pending, show selected token/target, amounts, recipient, slippage/minimum output and allowance before confirmation, handle rejection/reverts, and refresh only after successful receipts. Launch and trade still use the real Portal ABI/business rules, including native quote restrictions and regular/tax-token differences. The SDK is a wallet bridge, not an implementation of those product flows.

`sendTransaction({ to, data, value })` is an encoding alternative for a declared fixed contract. The host decodes and re-encodes against the reviewed signatures and checks the same limits. It cannot send arbitrary calldata, bypass resolvers, or transfer native currency to undeclared recipients.

## Preview, review and release

The template and Workbench use their enclosing host wallet provider, without injected-wallet access in uploaded source. Explicit `?appSession=guest` and `?appSession=connected` remain deterministic read-only fixtures. Default previews use a real connected wallet; authenticated login is only available inside the main Flap host. No fixture is proof of a real transaction.

Workbench prints `review.standaloneWallet` and displays the complete declared policy for human review. Upload, source hash, endpoint, asset and npm provenance checks remain required. New helper/policy files are explicitly included in Vercel validator tracing. No contract or endpoint receives implicit approval.

Verify the published npm version and gitHead before updating consumer pins. Hosts and Workbench must use the same exact package and matching validation inputs. Source ZIPs retain their published version, gitHead and runtime, build and protocol inputs. Local canaries and mock transports cover integration tests only. See [release status](main-migration.md).

## ERC-1155 operator approval

This feature requires a standalone v2 Mini App, BSC mainnet (56) and a Runtime
with `sdkFeatures.appErc1155Approval = 1`. Production hosts must pass the
verified Portal release. A [reviewed preview](#reviewed-preview-before-portal-binding)
can test this permission before binding.

The raw `setApprovalForAll` restriction applies to standalone Apps. Bound
Vaults retain their existing contract target and selector checks.

Hosts must import the Runtime before evaluating any App modules. Each write
starts a dedicated Worker from a fixed script prepared at import time. The
Worker fetches the current Workbench decision, reads at most 8 KiB of UTF-8
JSON and compares the entire target. It receives no wallet address. Only a
boolean returns to the host, so App code cannot access the review stream or
parsed decision through the page's prototypes.

The host's Content Security Policy must allow `blob:` in `worker-src` and
`https://workbench.utter.cash` in `connect-src`. Missing Worker support,
startup failure, a synthetic message or an expired 10-second deadline blocks
the write. There is no fallback to a page-side request. The Runtime also
rejects changes to the shared Promise constructor or `then` method and
inherited `then` hooks on the Object and Function prototypes.

#### Host wallet preparation

For a package declaring `erc1155Approval`, prepare the wallet in a clean
host document. Wait for Wagmi's `connected` status and the target chain, then
**await `prepareFlapWalletSession(config)` before importing any artifact**.
Both this helper and `useFlapWalletRuntime` are host-only exports from
`@flapsdk/vault-runtime/host`. Use the same Wagmi config for both.
Top-level App code runs on import, so preparing during the first render of
the App is too late. Never prepare on a page where an earlier App has run.

Pass the resulting opaque handle as `walletSession` to
`useFlapWalletRuntime({ connect, walletSession })`. Keep it out of App props
and context. Pass `null` for guests or a failed preflight. Dispose the handle
on teardown, including cancelled loads. Changes to the account, connector or
chain permanently invalidate the session, even if the user switches back.
Handle connection, sign-in, disconnection and network changes in trusted host
UI. Start a fresh document before preparing another session. Never replay a
pending transaction.

Wagmi can resolve internal promises with raw providers and clients. In a
prepared session, all contract writes and transfers use the bound client
synchronously. No App-triggered write can refresh that client. Apps with the
approval declaration cannot fall back to legacy writes. Other Apps and bound
Vaults can continue to omit `walletSession`. These precautions cover SDK
wallet operations. They do not isolate unrelated host integrations from
untrusted JavaScript in the same document.

Custom wallet adapters must return native promises for asynchronous operations.
Expose all three capabilities as the adapter's own methods. Every writer,
including `writeContract` and `sendTransaction`, must use the same prebound
wallet or an isolated host and must never fall back to client acquisition.

- `assertWalletSession(chainId, account)` synchronously checks the active
  connector, chain and account. Return exactly `true` on success and throw
  on failure. The SDK checks this before processing any write and again
  immediately before submission.
- `watchAccount(onChange)` reports every account or network change, even when
  the wallet immediately switches back. It must return an unsubscribe function.
- `writeNftApproval(chainId, account, buildRequest)` uses a wallet prepared
  before App import or held in an isolated host. Verify the session and call
  `client.writeContract(buildRequest())` directly and return the transaction
  hash. The one-use builder rechecks the release, wallet and review deadline
  before returning the fixed, frozen request. Keep the wallet client and
  write function inside the adapter.

Without these capabilities, the Runtime rejects grants and revocations before
prompting. State reads remain available.

#### Reviewed preview before Portal binding

**This test sends real BSC mainnet transactions.** Use a dedicated test
wallet. The market can transfer all current and future holdings under the
NFT contract. Closing the preview leaves the permission active. Revoke it
on-chain and check the result after testing.

Require `sdkFeatures.appErc1155ApprovalPreview = 1`, host support and the
Workbench preview endpoint. Until all three are deployed, keep ERC-1155
previews read-only. App code uses the same manifest and SDK methods.

Before importing any App module, the host must authorize the exact HTTPS
origin and tester address from trusted configuration or a trusted service.
Never derive permission from `artifactPath`, the App manifest or the fact
that a wallet is connected. Verify the release manifest and every artifact
hash against the reviewed package. Prepare the wallet session above for
the matching tester, then supply this `releaseContext` to `MiniAppRuntimeProvider`.

```ts
const releaseContext = {
  preview: true,
  reviewedNftApproval: {
    registryChainId: 56, slug, artifactId, version, releaseManifestHash,
    assetHashes: { manifestSha256, componentSha256 },
    origin: authorizedPreviewOrigin,
    tester: authorizedTestWallet,
  },
} as const
```

The Runtime checks the actual origin and wallet against the host's values.
It excludes `flap.sh` and its subdomains from preview access. Only the
declared NFT grant and revocation can use this session. Plain
`{ preview: true }` and fixture sessions remain read-only for this feature.

For each write the Worker sends a GET to
`https://workbench.utter.cash/api/runtime/approval/preview`. The query
contains the v1 target fields and one extra field, `previewOrigin`. The
tester address stays in the host. Workbench returns the following typed
target with lower-case hashes and contract addresses.

```ts
const target = {
  protocolVersion: 1, permission: "erc1155Approval", registryChainId: 56,
  slug, artifactId, version, releaseManifestHash, manifestSha256, componentSha256,
  chainId: 56, contractId, token, operator, previewOrigin: authorizedPreviewOrigin,
}
```

Workbench must require an exact allowlisted `Origin` matching `previewOrigin`,
allow CORS only for that origin, and check the signed review, release hashes,
proxies, beacon and implementations. Only the Portal binding check is omitted.
The response must contain exactly `status`, a positive integer `revision`
and the full matching `target`, including `previewOrigin`. Grants require
`approved`. Matching `revoked` or `expired` decisions allow only revocation.
The production endpoint and binding requirement stay unchanged.

#### App declaration

Declare one fixed market proxy and one NFT proxy for the entire package.
Replace the address placeholders with the audited proxies and keep the existing
market methods. The Runtime derives the operator from the market entry.

```json
{
  "walletChains": [56],
  "walletContracts": [{
    "id": "share-market",
    "chainId": 56,
    "address": "<market UUPS proxy>",
    "erc1155Approval": { "allowlist": ["<ShareNFT BeaconProxy>"] }
  }]
}
```

The operator can move **all current and future holdings under that NFT
contract**, including unlisted shares. No token ID or quantity limit applies.
Explain the scope before the seller lists shares or accepts a bid. Browsing and
buying do not need approval. Use the connected account and the declared chain.
Keep the action disabled while pending and discard stale results after an
account or chain change.

```ts
const sdk = useFlapSdk({ chainId: 56 })
const target = { contractId: "share-market", token: shareNftAddress } as const

// Invoke from a deliberate seller action or a separate revocation button.
async function setMarketPermission(approved: boolean) {
  const owner = sdk.wallet.address
  if (!owner || sdk.wallet.chainId !== 56) return false
  if (await sdk.isNftApprovedForAll(target) === approved) return true
  const hash = await sdk.setNftApprovalForAll({ ...target, approved })
  const receipt = await sdk.waitForTx(hash)
  return receipt.status === "success" && sdk.wallet.address === owner &&
    sdk.wallet.chainId === 56 && await sdk.isNftApprovedForAll(target) === approved
}
```

Process each hash once. Stop on refusal, failed simulation, a reverted receipt,
an exception or a state mismatch. Never call raw `setApprovalForAll` or pass
an operator, transaction data, endpoint or approval proof from the component.
The SDK checks Workbench immediately before submission. A positive on-chain
read only describes the current wallet allowance. A new package needs a new
signed review, even when only the component changes.

Offer a separate revoke button with `approved: false`. Prompt sellers to
cancel open orders before transferring or redeeming shares, then revoke any
unused permission. Cancelling orders, delisting and withdrawing platform
approval leave existing on-chain permissions active. With a verified active
binding and unchanged implementations, a withdrawn or expired review still
allows revocation. If the app is unavailable, use wallet approval management
or call `setApprovalForAll(originalMarketProxy, false)` on the verified
ShareNFT proxy and confirm that `isApprovedForAll(owner, originalMarketProxy)`
returns false. Check for outstanding orders before granting permission again.
