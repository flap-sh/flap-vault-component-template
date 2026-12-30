# Flap Capability SDK

New development supports **Vault UI and Mini App v2**. Mini App v1 is deprecated for new development; its existing SDK/context APIs remain compatible for maintenance. See [v1 compatibility](mini-app-v1.md).

Vault UI and token-bound v1 use `useFlapSdk()` with host Token/Vault context. Independent v2 uses `useFlapSdk({ chainId })` from the shared main/latest SDK. See [Vault UI / Mini App v2 development](development.md), [the v2 wallet API](mini-app-wallet.md), and [release identity](main-migration.md) for the supported context, permissions, and published runtime commit.

The component should depend on the SDK contract, not on private `flap.sh` internals.

The template supports Vault V2-standard NFT image display.

## Hooks

```ts
import { useFlapSdk, useVaultContext, useFlapI18n, useFlapNotify, useFlapWallet } from "@/src/sdk";
```

## Host-approved actions

For ordinary Vault UI, `sdk.executeHostAction?.(id)` requests an action declared in the manifest and separately approved by the Flap host for the current artifact and deployment. The SDK accepts one action ID and returns `{ id, status }`. See [host-approved actions](host-actions.md) for declaration and host integration.

## Consumer video sessions

Prefer `<VideoSessionPlayer consumer={consumer} label={i18n.t("video.label")} />` from `@/src/ui` for playback. It resolves the current chain's FlapAIProvider through the shared runtime and handles bounded loading/seeking internally. No provider ABI, RPC, gateway, or whole-session read is needed in Vault source. See [video-session-player.md](video-session-player.md).

For a separate paginated session view, `@/src/sdk` exports `readVideoSessionLength(sdk, consumer)`, `readVideoSessionSlice(sdk, consumer, start, count)` and `createConsumerVideoSessionReader(sdk, consumer)`. Slices use zero-based non-negative indices and contain at most 50 clips; do not repeatedly fetch the entire session. Results include `index`, `requestId`, `videoCid`, `lastFrameCid`, `durationMs`, `startPtsMs`, `createdAt` and `referenceType`. Solidity uint64/uint256 values remain `bigint`; durations and reference types are numbers. Provider targets are built in for chains 56 and 97. An unsupported chain, invalid consumer or malformed result fails explicitly. These helpers use `sdk.readContract`; the host SDK interface is unchanged.

## Common Methods

```ts
sdk.readContract<T>(request)
sdk.getGasPrice()
sdk.getBlockNumber()
sdk.getContractEvents<T>(request)
sdk.simulateContract(request)
sdk.writeContract(request)
sdk.waitForTx(hash)
sdk.readOracle<T>(oracleId, params)
sdk.readFsi<T>(relativePath, params)
sdk.readBinanceTokenDynamicInfo({ chainId, contractAddress }, options?)
sdk.searchBinanceTokens({ keyword, chainIds?, orderBy? }, options?)
sdk.readBinanceTokenMetadata({ chainId, contractAddress }, options?)
sdk.readBinanceTokenKlines({ chainId, contractAddress, interval, limit?, startTime?, endTime? }, options?)
sdk.readIpfsText(cid, path?)
sdk.uploadText(text, options?)
sdk.uploadImage(file, options?)
sdk.refetch(keys)
sdk.refetchNonce
sdk.openExplorerTx(hash)
```

`sdk.readContract(...)` accepts an optional `account` field. Use it when a view function depends on `msg.sender`, for example `sdk.readContract({ contract: "vault", address: context.vaultAddress, abi: vaultAbi, functionName: "myInfo", account: context.userAddress })`.

Use `sdk.getBlockNumber()` and `sdk.getContractEvents(...)` for historical contract-event UI. Event requests require `address`, `abi`, `eventName`, and `fromBlock`; `args`, `toBlock`, and `strict` are optional. The runtime resolves `toBlock: "latest"` once, limits one call to a 20,000-block lookback, and splits it into provider-friendly ranges whose `toBlock - fromBlock` is at most 1,000 with at most four RPC requests in flight. Results preserve ascending block-range order. Keep longer history behind pagination or an indexed host service instead of repeatedly scanning an unbounded chain range.

```ts
const latestBlock = await sdk.getBlockNumber();
const fromBlock = latestBlock > 20_000n ? latestBlock - 20_000n : 0n;
const events = await sdk.getContractEvents({
  address: context.vaultAddress,
  abi: vaultAbi,
  eventName: "RoundComputed",
  args: { attemptId },
  fromBlock,
  toBlock: latestBlock,
});
```

Do not use raw `eth_getLogs`, `getLogs`, `watchContractEvent`, or a component-owned RPC endpoint for this path. The host-provided SDK client is the source of truth and applies the shared provider limits.

For a legacy transaction whose contract quote depends on `tx.gasprice`, read one current value with `sdk.getGasPrice()` and pass that exact `gasPrice` through the quote read, simulation, and write. `readContract(...)` forwards `gasPrice` as the `eth_call` transaction context; `simulateContract(...)` and `writeContract(...)` forward both optional `gasPrice` and `gas` fields. Do not use unrelated fixed gas-price tables for a live quote.

```ts
const gasPrice = await sdk.getGasPrice();
const nativeFee = await sdk.readContract<bigint>({
  contract: "vault",
  address: context.vaultAddress,
  abi: vaultAbi,
  functionName: "quoteNativeFee",
  gasPrice,
});

const request = {
  contract: "vault",
  address: context.vaultAddress,
  abi: vaultAbi,
  functionName: "execute",
  value: nativeFee,
  gasPrice,
};
await sdk.simulateContract(request);
const hash = await sdk.writeContract(request);
```

Explicit write overrides are opt-in and guarded by the runtime. `gasPrice` must be positive and no more than two times the current network suggestion. If supplied, `gas` must be positive and no more than 15,000,000 on BNB Smart Chain mainnet and testnet (chain IDs 56 and 97), or 5,000,000 on other chains. A component should normally omit `gas` so the wallet can estimate it. These fields describe transaction execution; they do not replace the native `value` required by a contract for VRF or other protocol fees.

ABI methods with multiple return values are tuple arrays at runtime. Even if the ABI names the outputs, `returns (uint256 currentPool, uint256 totalReceived)` should be read as `readonly [currentPool: bigint, totalReceived: bigint]`, then mapped into object-shaped UI state if that is easier to render. Do not type a multi-output `sdk.readContract` call as an object interface. A single returned Solidity `tuple` / struct output declared as one ABI output with `components` may still be read as an object.

`VaultRuntimeProvider` can now receive an `oracleReader` so the host/runtime owns oracle provisioning instead of the component owning raw endpoint URLs:

```ts
// Host integration only; uploaded components must not create providers.
import { createLocalOracleReader } from "@/src/sdk";
import { VaultRuntimeProvider } from "@/src/sdk/host";

<VaultRuntimeProvider
  manifest={manifest}
  i18n={i18n}
  oracleReader={createLocalOracleReader()}
>
  <Component />
</VaultRuntimeProvider>
```

`createLocalOracleReader()` targets the same-origin runtime proxy at `/api/runtime/oracle/{oracleId}`. In this template, local preview now ships with built-in runtime defaults for `example-reward-oracle`, the display-only `bnb-usd-price` price oracle, the official `v2-pool-reserves` Flap Oracle path, and the `x-verifier` Gift Vault proof relay. `bnb-usd-price` returns `{ price: number, symbol: string, timestamp: number, source: string }` for BNB-to-USD display conversion. `v2-pool-reserves` forwards `{ pool }` to the mainnet or testnet Flap Oracle endpoint based on the current runtime `chainId`. `x-verifier` accepts `{ tax_token, tweet_id }` params and the runtime posts them to the reviewed X proof relay. If a host/runtime needs to override an oracle id with a reviewed upstream URL, it should register that in the host integration layer rather than exposing endpoint config to Vault authors. The older `context.extraConfig.oracleEndpoints` map remains a legacy preview fallback only. Source package validation accepts built-in runtime oracle ids only; registry-only ids remain blocking so template packages cannot pass locally and then fail in Workbench production.

For the same-origin runtime proxy, reviewed oracle ids can be previewed with `FLAP_RUNTIME_ORACLE_REGISTRY`. The value is a JSON object keyed by oracle id:

```json
{
  "reviewed-feed-id": {
    "endpoint": "https://oracle.example.com/feed",
    "fixedParams": { "feed": "reviewed-feed" },
    "allowedParams": ["matchId"]
  }
}
```

`fixedParams` are appended by the runtime after UI params, so a component cannot override server-fixed routing values such as `feed`. `allowedParams` limits which UI-provided params are forwarded. Registry entries cannot include headers, and Flap runtime does not hold or forward upstream tokens. If authentication is required, the provider must expose its own reviewed no-secret HTTPS relay before the oracle is provisioned. Registry-only ids are still blocked by `vault:check` for source packages; repeated or official oracle ids must be promoted into the built-in shared runtime provider list.

### Runtime-Owned Oracle Providers

`FLAP_RUNTIME_ORACLE_REGISTRY` is intentionally a narrow pass-through contract: static no-secret HTTPS endpoint, UI-param allowlisting, and server-fixed query params. If an oracle needs dynamic path construction, request signing, response transformation, EVM byte wrapping, price-id allowlisting, publish-time window validation, or any other provider-specific logic, implement that provider in `@flapsdk/vault-runtime/server` from this template repo and publish a new runtime package version.

Do not implement those provider adapters separately inside Workbench or `flap.sh`. Those hosts should validate their route/query/env boundaries and then call the shared runtime server helper, so local preview, Workbench review, and production host behavior stay aligned. A host-local adapter is acceptable only as a temporary migration fallback and should be replaced by a runtime package provider before the oracle becomes a repeated pattern.

`sdk.wallet` exposes the connected account and chain status. `address` and `isConnected` come from the real preview wallet connection. `balance` is the connected wallet's real native-token balance (formatted, `"0"` when no wallet is connected). `chainId`, `chainLabel`, `requiredChainId`, `requiredChainLabel`, and `isWrongNetwork` let a Vault UI detect when the wallet is on the wrong chain and prompt a switch before continuing. `connect()`, `disconnect()`, and `switchChain()` forward to the preview wallet runtime; in production, wallet connection remains host/shell-owned, so Vault components should mainly read `sdk.wallet.isWrongNetwork` and render a clear switch-network state instead of sending writes on the wrong chain. Local preview reads and writes should use the real public client, wallet client, and contract addresses.

```ts
const sdk = useFlapSdk();

if (sdk.wallet.isWrongNetwork) {
  await sdk.wallet.switchChain();
}
```

### Reloading data after a write

`sdk.refetch()` increments `sdk.refetchNonce`, a monotonic counter. Components that want automatic reloads add `sdk.refetchNonce` to the dependency array of the effect that performs reads:

```ts
const { refetchNonce } = useFlapSdk();
useEffect(() => {
  void loadData();
}, [loadData, refetchNonce]);
```

You may also just call your own `loadData()` directly after `waitForTx(...)`, which is what the bundled examples do. The optional `keys` argument to `refetch(keys)` is reserved for future scoped invalidation and is currently advisory only.

Prefer SDK methods and on-chain reads over external endpoints or frames. `sdk.readOracle(...)` usage is reported by `vault:check` for Flap review/provisioning; oracle config is not declared in `manifest.json`. When oracle access is required, provision it through the runtime (`oracleReader`, same-origin proxy, Workbench adapter, or `flap.sh` host adapter) instead of hardcoding client-visible endpoint URLs into Vault source. Non-oracle external endpoints may be predeclared in `manifest.json` as a single absolute HTTPS URL string without username/password credentials or an array of those strings, then approved before publish. One display-only market chart frame may be predeclared in `manifest.externalFrames` only for TradingView, DexScreener, or CoinGecko Terminal/GeckoTerminal exact provider origins and must render through one `ReviewedFrame` with a complete static query URL. Undeclared URLs and host-relative, dynamic-host/path, HTTP, credentialed, aliased, destructured, or computed browser-global fetch targets are rejected. Encoded dynamic query values require the FSI/taxed.fun exceptions below.

Contract calls should normally target runtime addresses: `context.vaultAddress`, `context.tokenAddress`, and `context.factoryAddress`. If a component must call a fixed extra contract address that is not the runtime token, Vault, factory, or a binding-scoped token/Vault reference, declare it under `match.bindings[].externalContracts` with `address` and `label`; otherwise `vault:check` blocks the call.

## Standard ERC20 ABI

Standard ERC20 token ABI is part of the public SDK surface:

```ts
import { erc20Abi, standardErc20Abi } from "@/src/sdk";
```

Use it for normal token reads and approvals such as `balanceOf`, `allowance`, `approve`, `decimals`, `symbol`, `transfer`, and `transferFrom`.

Do not copy standard ERC20 ABI fragments into `src/vaults/{folder-name}/VaultABI.ts`. Only add token ABI fragments there when a token has custom non-standard methods or special mechanics.

## Utilities

The public `@/src/sdk` barrel also exports pure formatting, tx-error, IPFS, and oracle-helper utilities that Vault components can import directly:

```ts
import {
  formatTokenAmount,
  parseTokenAmount,
  formatPercentBps,
  formatCountdown,
  shortenAddress,
  getTxErrorKind,
  handleTxError,
  isIpfsImageCid,
  resolveIpfsImageUrl,
  resolveIpfsImageUrls,
  buildLocalOracleUrl,
  fetchOracleJson,
  fetchProvisionedOracle,
  createLocalOracleReader,
} from "@/src/sdk";
```

- Formatting: `formatTokenAmount` / `parseTokenAmount` convert between display strings and on-chain `bigint` amounts, `formatPercentBps` renders basis points as a percent, `formatCountdown` renders a remaining-time value, and `shortenAddress` renders a truncated address.
- Tx errors: `getTxErrorKind` classifies a caught error into a `TxErrorKind`, and `handleTxError` maps it to a user-facing notification path. Prefer these over ad hoc string matching on wallet/RPC errors.
- IPFS: `isIpfsImageCid` validates an image/directory CID, `normalizeIpfsImagePath` validates a safe relative path, and `resolveIpfsImageUrl` / `resolveIpfsImageUrls` resolve the CID plus optional path to allowed Flap gateway URLs. Vault-specific media should render through controlled `IpfsImage` / `IpfsBackground` from `@/src/ui`.
- Oracle: `createLocalOracleReader`, `buildLocalOracleUrl`, `fetchOracleJson`, and `fetchProvisionedOracle` back the runtime oracle provisioning path described above.

## i18n

```ts
const { i18n } = useFlapSdk();
i18n.t("actions.deposit");
```

Each Vault folder owns its `i18n.json` with the locales declared by `manifest.i18n`. The Flap preview shell owns shell/header text and any shared host summary/header copy. Do not import the shell content files from a Vault component.

## Token Unavailable State

The Flap shell can mark a token as unavailable before rendering the Vault component:

```ts
context.extraConfig.tokenUnavailable === true
```

Local preview can also simulate it with `?tokenStatus=invalid`. When this state is active, the shell shows a developer-facing check message and does not render the Vault component.

## Context

```ts
context.chainId
context.factoryAddress
context.tokenAddress
context.vaultAddress
context.userAddress
context.tokenSymbol
context.tokenName
context.tokenImageUrl
context.paymentToken
context.extraConfig
context.manifest
```

## Token Metadata And Image

The preview shell owns the token header and the shared frame above the Vault body. Vault components should consume token metadata from runtime context instead of calling private coin-detail APIs:

```ts
context.tokenSymbol
context.tokenName
context.tokenImageUrl
```

In local preview, the host first reads token presentation data through the same-origin runtime proxy, then falls back to ERC20 `symbol()` and `name()` from the preview `tokenAddress` if host presentation is unavailable. The mocked `/logo.png` image is reserved for the neutral preview fixture only. Production Flap host should inject equivalent token metadata.

Do not fetch private token metadata APIs from `src/vaults/{folder-name}/Component.tsx`.
When implementing `Component.tsx`, start at the first Vault-specific business section below `Vault Information`. Do not recreate token/header chrome or a duplicate top summary banner when the host surface already provides one.

For a Vault-specific immutable image that is not token media, use the shared UI component and pass only the raw image CID:

```tsx
import { IpfsImage } from "@/src/ui";

<IpfsImage
  cid="bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq"
  alt={i18n.t("media.heroAlt")}
  className="aspect-[16/9] w-full rounded-md object-cover"
/>
```

The CID must be an image CID or an uploaded collection-directory CID, not a metadata CID. A dynamic bare CID from FSI, contract state, or an SDK upload is allowed and requires review. For a known collection directory, a static `cid` can select a file with a relative `path`:

```tsx
<IpfsImage
  cid="bafy...collection-directory-cid"
  path={`nfts/${tokenId.toString()}.png`}
  validationPath="nfts/1.png"
  alt={i18n.t("media.nftAlt")}
/>
```

`validationPath` is required only when `cid` is static and `path` is dynamic; it names a representative image below a static CID; `vault:check` validates syntax without network probes. Static `path="nfts/1.png"` is validated directly and must not include `validationPath`. Paths are limited to relative alphanumeric/`.`/`_`/`-`/`~` segments with `/` separators; traversal, query strings, hashes, schemes, encoded escapes, leading/trailing slashes, and empty segments resolve to no image. `IpfsBackground` remains static CID-only.

### Vault V2 NFT metadata

Use `NftMetadataImage` for the universal Vault V2 image path. The caller does not supply an SDK prop, ABI, or NFT address:

```tsx
import { NftMetadataImage } from "@/src/ui";

<NftMetadataImage tokenId={tokenId} alt={i18n.t("media.nftAlt")} />
```

The component consumes `useFlapSdk()` internally and calls `sdk.readNftMetadata({ tokenId })`. The SDK first reads `Vault.nft()` from `context.vaultAddress`, then reads `NFT.tokenURI(tokenId)`, using runtime-owned minimal ABIs for both calls. Mode 0/1 `data:application/json` metadata is decoded locally; mode 2 IPFS/HTTPS JSON and any external image bytes use the host-owned `/api/runtime/nft-metadata` resolver. The returned `NftMetadataSnapshot` contains sanitized `name`, `description`, up to 100 primitive attributes, `source`, `imageMediaType`, and a validated `imageDataUrl`.

Do not add `nft()` or `tokenURI()` to project `VaultABI.ts` only for media, call `Vault.tokenURIFor`, inspect `tokenURIBase`, or concatenate `tokenId + ".json"` in UI source. Do not pass sdk, ABI, nftAddress, tokenURI, endpoint, src, imageUrl, CID/path, or spread props to `NftMetadataImage`. The runtime caches the Vault NFT address and each `chainId + vaultAddress + tokenId` result per refetch generation, and limits metadata work to six concurrent items; collection UIs must still paginate or mount only their visible token ids.

If an image must be pinned through Flap instead of a personal Pinata gateway, use the Flap token metadata upload API from [Launch token through Portal](https://docs.flap.sh/flap/developers/token-launcher-developers/launch-token-through-portal#id-1-prepare-token-metadata) outside the Vault package. The `https://funcs.flap.sh/api/upload` `create(file, meta)` response `data.create` is the metadata CID used for Portal launch `meta`; read that metadata JSON and extract the `image` field before using `IpfsImage` or `IpfsBackground`. Strip any gateway URL or `ipfs://` prefix before using the value. Do not pass `imageUrl`, a full gateway URL or a CSS `url(...)`; dynamic image CIDs use controlled `IpfsImage` and require review. `vault:check` validates the CID/path contract statically without per-image gateway availability probes.

## Taxinfo Host Context

The Flap host owns the taxinfo and feeinfo preflight layer. Production should resolve Portal token state, helper tax info, VaultPortal info, registry factory/CA binding, and fee mode before rendering a custom Vault UI. Vault components should consume the result instead of calling private backend APIs or rebuilding type / fee-mode mapping.

Custom Vault UI in this template targets the tax-token path. Do not spend component logic on a separate non-tax custom-Vault branch. The live runtime state that still matters is token lifecycle (`marketPhase` / `isListed`) plus token metadata, and the public SDK/host provides that uniformly.

```ts
context.host?.tokenInfo
context.host?.taxInfo
context.host?.vaultInfo
context.host?.feeMode
context.host?.renderSurface
context.host?.vaultType
context.host?.isListed
context.host?.marketPhase
context.host?.vaultInfo?.riskLevel
context.host?.taxInfo?.vaultInfo?.riskLevel
```

The SDK also exports a normalized host helper:

```ts
import { readTaxVaultHostContext, useFlapSdk } from "@/src/sdk";

const { context } = useFlapSdk();
const host = readTaxVaultHostContext(context.host);
```

`host.isSupportedCustomVaultToken` remains available when the host wants to assert that it resolved an existing tax token. For component gating and AI-agent guidance, the main fields are `host.marketPhase`, `host.isListed`, and current contract risk status from `host.vaultInfo?.riskLevel ?? host.taxInfo?.vaultInfo?.riskLevel`.

Every onboarded Vault UI must visibly render the current contract risk status within the first three visible Vault-specific business rows/blocks and before any preview, hero, banner, showcase, media, chart, or large visual block. If `riskLevel` is unavailable, the component must show a prominent warning/danger notice that risk-status integration is required before delivery. Do not hardcode or unconditionally render `Low risk` / `低风险` labels, badges, summaries, or reassuring copy; those labels may appear only when selected from the host-derived `riskLevel === 1` branch.

`marketPhase` is the normalized token lifecycle stage exposed to custom Vault UI. In this template, the local preview host computes and injects it from the real Portal token status when the route provides a supported `chainId + tokenAddress`; explicit preview params can still override it for UI QA:

| Value | Meaning | Source Rule |
| --- | --- | --- |
| `internal-market` | Token exists but has not migrated/listed yet. | `tokenInfo.exists === true` and `tokenInfo.status < 2` |
| `dex-listed` | Token has migrated/listed and DEX-stage actions may be available. | `tokenInfo.exists === true` and `tokenInfo.status >= 2` |
| `unknown` | Token state is missing or unavailable. | No existing token info |

`isListed` remains available for backwards-compatible boolean checks. Prefer `marketPhase` for new UI because it makes internal-market vs DEX-listed button gating explicit.

In local preview, token metadata and token lifecycle are separate concerns:

- `tokenAddress` alone lets the shell ask the same-origin host proxy for token presentation data and, if that is unavailable, fall back to ERC20 `symbol()` / `name()` for `context.tokenSymbol` / `context.tokenName`. Only the neutral preview fixture uses a mocked `context.tokenImageUrl`.
- On supported preview chains, `chainId + tokenAddress` also lets the shell read real `Portal.getTokenV7` data and derive `marketPhase` / `isListed` from the returned `status`.
- To override lifecycle state intentionally, pass `marketPhase`, `isListed`, `status`, or `tokenStatusCode`.
- If you pass `taxInfo=1` with a valid `tokenAddress`, the preview host seeds an existing-token taxinfo surface only when no real chain host data is available or when you intentionally want fixture data.

The preview shell and production host resolve this snapshot with chain-read helpers such as `readErc20TokenMetadata(...)`, `loadTokenRuntimeSnapshot(...)`, `runHostRuntime(...)`, and `createLocalHostPresentationFetcher(...)`. These are host/runtime-side helpers defined in the runtime package, not part of the Vault-importable `@/src/sdk` surface. A Vault Component must not import them from `@/src/sdk`; it consumes the already-resolved result through `context.host` and `readTaxVaultHostContext(context.host)`. Host/runtime integrations that need those helpers import them from the shared runtime `host` export (`@flapsdk/vault-runtime/host`), never from Vault source.

`readErc20TokenMetadata(...)` reads ERC20 `symbol()` / `name()` directly from chain. `loadTokenRuntimeSnapshot(...)` reuses the same public chain-read path as preview: ERC20 metadata plus, on supported chains, `Portal.getTokenV7`, helper tax info, VaultPortal info, and a normalized `host` snapshot. `runHostRuntime(...)` adds the full-host/on-chain/unavailable policy layer on top, and `createLocalHostPresentationFetcher()` is the preview-side adapter that resolves host-owned token presentation through the same-origin runtime proxy.

Robinhood Testnet chain `46630` is supported by these host/runtime helpers starting in `@flapsdk/vault-runtime@0.1.23`. Its host config uses the flap.sh `robinhood-testnet` slug plus the deployed Portal, tax helper, VaultPortal, wrapped native token, explorer, and network label. Standard Robinhood manifest/E2E proof tokens are listed in `docs/robinhood-testnet.md`.

For action gating, import the stage helper from the SDK:

```ts
import { isActionAvailableForPhase, useFlapSdk } from "@/src/sdk";

const { context } = useFlapSdk();
const marketPhase = context.host?.marketPhase ?? "unknown";
const depositAvailable = isActionAvailableForPhase("internal-market", marketPhase);
const claimAvailable = isActionAvailableForPhase("dex-listed", marketPhase);
```

Do not hide a supported action only because the token is in the wrong phase. Render the action section, disable the unavailable button, and show copy that says whether it requires internal-market, DEX-listed, both, or read-only mode.

Wrong-network gating is separate from market-phase gating. If a component can write on only one chain, keep the write section visible, disable the write path when `sdk.wallet.isWrongNetwork === true`, and offer a clear switch-network state through `sdk.wallet.switchChain()`.

The runtime side owns the pure parsing/resolution helpers that mirror Flap's stable taxinfo/feeinfo shape, for example:

```plain text
parsePortalTokenInfo(rawGetTokenV7)
parseTaxTokenInfo(rawTaxInfo, rawTaxInfoV2, options)
parseVaultPortalInfo(rawTryGetVault)
resolveFeeMode(taxInfo, giftVaultFactory)
isManifestRuntimeMatch(manifest, runtime)
createTaxInfoHostContext(input)
readErc20TokenMetadata(publicClient, tokenAddress)
loadTokenRuntimeSnapshot(publicClient, chainId, tokenAddress)
```

These are host/runtime-side helpers. They are NOT re-exported by the Vault-facing `@/src/sdk` barrel, so a Vault Component cannot import them from `@/src/sdk`; any example that does will not compile. From the Vault-importable surface, only the phase helpers `resolveTokenMarketPhase(tokenInfo)` and `isActionAvailableForPhase(stage, marketPhase)` (plus `readTaxVaultHostContext(context.host)`) are available. The parsing helpers keep chain registry data and private configuration outside the public template and live in the shared runtime package for hosts to import from `@flapsdk/vault-runtime/host`. Custom Vault source should still import only `@/src/sdk`, `@/src/ui`, and `./VaultABI`, and consume host state through `context.host` + `readTaxVaultHostContext(context.host)`.

Local preview includes a right-side "Token phase self-test" panel. `Real` restores the live host phase resolved from `chainId + tokenAddress`; `Internal` and `Listing` apply temporary local overrides without editing code or depending on an external SDK. `unknown` remains a runtime value and can still appear in readout when host data is missing, but it is no longer a primary phase tab.

The same local preview API can also be driven with URL params:

```plain text
/example?tokenAddress=0x...&vaultAddress=0x...&factoryAddress=0x...&taxInfo=1&marketBps=10000&vaultType=myVault&feeMode=gift&marketPhase=internal-market
```

Use `marketPhase=internal-market`, `marketPhase=dex-listed`, `isListed=false`, or `status=1` / `status=2` to exercise stage-gated actions. `status` and `tokenStatusCode` are low-level numeric overrides; `marketPhase` is the preferred preview input for custom Vault UI work.

Use `renderSurface=feeinfo`, `renderSurface=vault-taxinfo`, or `tokenStatus=invalid` to exercise route/fallback states.

The production runtime will inject equivalent methods. Local preview uses the same real runtime path with addresses supplied by the runtime or preview URL.

## Import Stability

Use public aliases for shared Flap runtime surfaces:

```ts
import { useFlapSdk } from "@/src/sdk";
import { Button } from "@/src/ui";
```

Do not import host app files from `flap.sh`. The only local relative import allowed inside a Vault package is `./VaultABI`. Do not use `./helpers`, `../VaultABI`, nested component imports, local asset imports, or dynamic imports. Use public aliases such as `@/src/sdk` and `@/src/ui` for shared runtime surfaces.
Import those shared aliases exactly. Deep imports such as `@/src/sdk/format` or `@/src/ui/Button` are not supported in source packages; import the needed helper or primitive from `@/src/sdk` or `@/src/ui` instead.

## Transaction Pattern

```plain text
validate input
  -> read allowance / approval
  -> approve if needed
  -> wait for approval receipt
  -> refetch allowance
  -> simulate dynamic write
  -> write
  -> wait for receipt
  -> refetch affected data
```

## Independent Mini Apps (manifest v2)

This explicit protocol takes precedence over the token requirements below **only** for `schemaVersion: 2`, `mode: "mini-app"`, `appModel: "standalone"` and a valid `slug`. Standalone Apps have `match.bindings: []`, no CA/factory/Vault or required chain, and canonical `/apps/{slug}` URLs. Old Mini Apps remain token-scoped.

Use `yarn app:scaffold <slug>` and the shared `useFlapSdk({ chainId })` for reviewed wallet/contract operations. `useMiniAppSdk()` remains compatible for host identity/session access. See `docs/mini-app-wallet.md`; declare walletChains and exact walletContracts instead of broadening Vault bindings. Never add fake token addresses or zero-address runtime bindings. Source-package format 7 and E2E schema 3 require current source hashes and successful guest/connected checks on PC, iPad and H5. Existing provenance, import, endpoint, media and review boundaries still apply. The preview's session fixture is development-only; production sessions must come from the Flap host. See `docs/standalone-mini-apps.md`.

## Reviewed NFT account withdrawal

See [reviewed NFT account withdrawal](./nft-account-withdrawal.md) for the restricted NULL profile and host approval rules.

Reviewed Vault-derived write modules use factory-scoped [resolvedContracts](resolved-contracts.md) and genuine `sdk.resolveContract` handles. NULL bag execution remains on `withdrawNftAccount`. Production raw targets are strict; migrate preview warnings before rollout. `VaultRuntimeProvider` is host-only.

## FSI queries

The platform query allowlist contains `https://fsi.taxed.fun/fsi/v1`, the legacy mainnet `https://bsc-debug.butterfly.army/fsi/v1`, and BSC Testnet `https://bsc-testnet-debug.butterfly.army/fsi/v1` (each exact HTTPS origin and `/fsi/v1` or its child paths). Declare the root prefix you intend to use in `manifest.endpoints`, as a string or array, for human review. `sdk.readFsi(relativePath, params)` uses the declared host. If multiple FSI roots are declared, selection follows `fsi.taxed.fun`, then `bsc-debug.butterfly.army`, then `bsc-testnet-debug.butterfly.army`, regardless of array order. Selection does not depend on `chainId`; testnet packages should declare only the testnet FSI root. Failed requests never fall back to another host. Every direct FSI `fetch` (static or templated) must declare literal `method: "GET"`, `credentials: "omit"`, `redirect: "error"` and `referrerPolicy: "no-referrer"` options without spreads or overrides; optional `cache: "no-store"` is allowed. Fixed-path templates may interpolate only query values wrapped in the global `encodeURIComponent(value)` after a literal `?`. Use `sdk.readFsi(relativePath, params)` for dynamic paths and parameter objects. Raw and encoded dot segments and encoded separators are rejected before URL normalization. Other origins and paths retain the static-fetch policy unless covered by the separate taxed.fun subdomain exception below. This FSI exception does not authorize images, navigation, frames, `/fsi/versions`, or emitter-specific manifest fields. Review output retains dynamic path/query expressions.

```json
{ "endpoints": "https://fsi.taxed.fun/fsi/v1" }
```

For a BSC Testnet package, declare only the testnet root instead:

```json
{ "endpoints": ["https://bsc-testnet-debug.butterfly.army/fsi/v1"] }
```

The declaration must be the root `/fsi/v1` URL (an optional trailing slash is accepted), without query parameters. A domain-only URL or a specific child endpoint does not satisfy the declaration requirement. Existing non-FSI endpoint declarations may remain in the same array. Review output records the prefix selected by the SDK, including its dynamic path and query expressions.

```tsx
const sdk = useFlapSdk();
const page = await sdk.readFsi<{ items: unknown[]; nextCursor?: string }>(
  `${sdk.context.vaultAddress.toLowerCase()}/G/claim`,
  { actor: sdk.wallet.address?.toLowerCase() ?? "", limit: "100", cursor: nextCursor ?? "" },
);
```

Paths are relative to `/fsi/v1/` and contain no chain ID, query, fragment, or traversal. All query values are strings, including uint256 values and opaque `nextCursor` values. No emitter address is required in the manifest: the path may use the Vault address once it is known, or `by-key/{address}`. Templates A/B/L/G and cross-namespace G queries share the same path boundary.

For a fixed path, this direct call also passes the query exception when covered by the declaration:

```tsx
await fetch(`https://fsi.taxed.fun/fsi/v1/by-key/account?templateId=G&limit=${encodeURIComponent(limit)}`, {
  method: "GET",
  credentials: "omit",
  redirect: "error",
  referrerPolicy: "no-referrer",
});
```

Every raw FSI fetch, including a static URL, must use that literal options object; optional `cache: "no-store"` is also allowed. Missing options, option variables/spreads/duplicates/computed properties, custom headers/body and unsafe overrides are blocked. Every interpolation must be a query value wrapped directly in the global `encodeURIComponent(value)`; dynamic keys, whole-query interpolation and shadowed encoders are blocked. Prefer `sdk.readFsi` for parameter objects and opaque cursors.

For dynamic emitter addresses, use `sdk.readFsi`; raw dynamic fetch paths remain blocked. Both paths require GET, omitted credentials/referrer and rejected redirects. `sdk.readFsi` also reports non-success HTTP responses as errors. Raw and encoded dot segments, encoded separators/double encoding and control characters are rejected before URL normalization, even when normalization would stay within the FSI prefix. Query values may contain these characters because they are encoded separately. FSI is an off-chain display cache; funds and settlement decisions must read on-chain state. The current allowlisted deployment determines the chain; a different chain or domain needs a separately reviewed platform allowlist change.

`sdk.readFsi` is available from `@flapsdk/vault-runtime@0.1.36`; `0.1.35` hosts do not implement it. Support for `https://fsi.taxed.fun/fsi/v1` is available in published `0.1.39`; historical `0.1.38` supports only the legacy prefix. See [the release guide](releases/0.1.39.md). Upgrade Workbench's checker and both Workbench and Flap host runtimes to a release containing this endpoint policy before accepting components that declare the new prefix. Feature-branch verification uses a private canary package and does not alter consumer dependency pins.

BSC Testnet FSI support is published in `0.1.42`, source `686934578ec40aec418484e7c1dac1f6782d598e`; historical `0.1.41` does not include it. See the [verified release record](releases/0.1.42.md). Consumer rollout remains pending: before accepting testnet packages, upgrade the Workbench and Flap host runtime pins, and synchronize/deploy the Workbench FSI checker and its validation-contract hashes. Source authors then regenerate check/E2E/package proofs with the published identity. Feature-branch canary verification does not replace these rollout steps. Real service responses and browser CORS remain unverified.

## Binance token market data

Use `useFlapSdk()` in Vault UI and `useMiniAppSdk()` in standalone Mini Apps. Standalone Mini Apps can also use the chain SDK from `useFlapSdk({ chainId })`. Declare each endpoint you call as its exact query-free URL in `manifest.endpoints`. Use a string for one endpoint or an array for multiple endpoints.

| SDK method | Parameters | Data |
| --- | --- | --- |
| `readBinanceTokenDynamicInfo` | `chainId`, `contractAddress` | Current price, volume, and other market fields |
| `searchBinanceTokens` | `keyword`. Optional `chainIds`, `orderBy` | Token matches by name, symbol, or contract address |
| `readBinanceTokenMetadata` | `chainId`, `contractAddress` | Token identity, precision, icon, and project links |
| `readBinanceTokenKlines` | `chainId`, `contractAddress`, `interval`. Optional `limit`, `startTime`, `endTime` | Candlesticks and display precision |

These are the four manifest URLs, in the same order as the SDK methods above.

```json
{
  "endpoints": [
    "https://web3.binance.com/bapi/defi/v4/public/wallet-direct/buw/wallet/market/token/dynamic/info",
    "https://web3.binance.com/bapi/defi/v5/public/wallet-direct/buw/wallet/market/token/search/ai",
    "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/dex/market/token/meta/info/ai",
    "https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/dex/market/token/kline/ai"
  ]
}
```

```ts
const [match] = await sdk.searchBinanceTokens({ keyword: "USDT", chainIds: [56] });

if (match?.chainId && match.contractAddress) {
  const token = { chainId: match.chainId, contractAddress: match.contractAddress };
  const info = await sdk.readBinanceTokenDynamicInfo(token);
  const metadata = await sdk.readBinanceTokenMetadata(token);
  const candles = await sdk.readBinanceTokenKlines({ ...token, interval: "1h", limit: 48 });
}
```

The token readers accept positive integer chain IDs as numbers or decimal strings. The search filter accepts comma-separated chain IDs or an array of chain IDs. Search results include tokens with positive integer chain IDs. Binance determines coverage for each chain and token.

K-line intervals are `1m`, `5m`, `15m`, `1h`, `4h`, `12h`, and `1d`. `limit` is 1–300, and the optional timestamps use milliseconds. The returned `klineInfos` rows preserve Binance's order and price strings. The row starts with an open timestamp, followed by open, high, low, and close prices, an upstream field, and the close timestamp. [Binance token query parameters](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/query-token-info/references/cli.md) · [Binance K-line format](https://github.com/binance/binance-skills-hub/blob/main/skills/binance-web3/binance-tokenized-securities-info/SKILL.md#api-6-token-k-line)

The readers preserve Binance's `data` shape, support an optional second argument `{ signal }`, and reject unsuccessful HTTP or Binance responses. Call each SDK method directly with its query so review records the arguments and source location for every call. Bracket calls are also reviewed when the method name resolves to a static string, such as a local `const`. Use `BinanceImage` for token icons from the approved image host.

Direct `fetch` also supports the four fixed URLs. Use each operation's documented query keys at most once and wrap each dynamic value in the global `encodeURIComponent(value)`. Use literal `method: "GET"`, `credentials: "omit"`, `redirect: "error"`, and `referrerPolicy: "no-referrer"` options. `cache: "no-store"` is optional. The SDK and native calls appear in endpoint review.

The dynamic reader requires `sdkFeatures.binanceTokenDynamicInfo === 1`. The search, metadata, and K-line readers require `sdkFeatures.binanceTokenMarketData === 1`. Deploy a compatible SDK to the destination host and Workbench and synchronize the checker before accepting source packages that use the new SDK methods.

## Controlled dynamic IPFS content

Available from `@flapsdk/vault-runtime@0.1.37`; `0.1.36` lacks the text API/component.
After npm publication, upgrade both host runtimes and Workbench's IPFS checker
before accepting components that use the feature. See
[release and upgrade notes](releases/0.1.37.md).

`IpfsImage` accepts static or dynamic bare image/directory CIDs. Use
`sdk.readIpfsText(cid, path?)` for UTF-8 text or JSON and `IpfsText cid={cid}` for
escaped plain-text display. Dynamic CID sources and text reads require human
review. Runtime owns gateways and validates every CID/path; raw URLs, caller
gateways and HTML injection remain blocked. `IpfsBackground` stays static
CID-only. See [dynamic IPFS content](ipfs-content.md).

## Shared CopyButton

Vault UI and Mini App v2 use the same `CopyButton` from `@/src/ui`. Read [usage and rollout](copy-button.md) ([中文](copy-button.zh-CN.md)). Direct clipboard access in artifact code remains blocked.

## taxed.fun subdomain queries

For the native-fetch query exception on all HTTPS `taxed.fun` subdomains, see [taxed.fun queries](taxed-endpoints.md). Concrete manifest endpoint declarations, encoded query values, literal safe GET options and endpoint review remain required. This does not change `sdk.readFsi` routing or grant media/navigation permissions.
