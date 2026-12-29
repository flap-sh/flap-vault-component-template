# Manifest

**Development support:** new projects use Vault UI or [Mini App v2](from-zero-mini-app.md). [Mini App v1](mini-app-v1.md) is deprecated for new development; any token-bound Mini App rules/examples on this page are retained for existing-App compatibility and maintenance only.

`manifest.json` is intentionally small. It is only the developer-facing match and review boundary, not the place to configure Flap internal runtime behavior.

## Choosing a Test CA

Ordinary factory-scoped Vault UI can start with a same-chain public test CA when there is no project token yet. See [Test CA and Factory Setup](./vault-ui-test-ca.md) ([中文](./vault-ui-test-ca.zh-CN.md)) for BNB `97`/`56` addresses, scaffold commands, preview URLs and mainnet steps. The addresses are maintained in `src/shell/previewCoinDetail.ts`; they are deployed proof tokens, not fake placeholders.

A testnet-only factory binding is sufficient to begin; mainnet is needed only when that network is in scope. Explicitly declare the proof CA in `match.bindings[].tokenAddresses`. A preview fallback or `vault:e2e --token` override cannot replace that declaration. Normal ERC20 and live factory/Vault matching still apply. Public tokens do not establish project relationships or prove business behavior. In no-factory token scope, CA participates in runtime matching; do not apply the factory-mode proof-only rule to that scope.

## Folder Name And Artifact ID

Folder name is the Vault source directory and local preview route. It is not stored as a manifest field:

```plain text
src/vaults/flap-nft-vault
http://localhost:3000/flap-nft-vault
```

Folder naming is strict lowercase kebab-case: 3-64 characters, letters/numbers separated by single hyphens. Do not use spaces, underscores, uppercase letters, leading/trailing hyphens, or nested folders.

`artifactId` is stored in `manifest.json` and is the stable unique identity for the source package/artifact family:

```plain text
vaultui_<folder-name>_<26-char ULID>
```

Example:

```plain text
vaultui_flap-nft-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N
```

`vault:scaffold` generates this by default. You may pass `--artifact-id` only when restoring a known existing artifact identity. `vault:check` validates that the `artifactId` format is correct, the embedded folder-name segment matches the Vault folder name, and no other `src/vaults/*/manifest.json` uses the same `artifactId`.

`artifactId` is not a runtime match rule. `match` stays in the manifest as the developer-facing deployment binding declaration so the same UI package can describe where it is intended to run.

Do not bind custom UI by type fields. There are three supported registry match modes:

```plain text
chainId + factoryAddress
chainId + vaultAddress (+ optional tokenAddress)
chainId + tokenAddress
```

For factory-scoped UI, `factoryAddress` must be the real non-zero deployed factory contract address for that chain. `0x0000000000000000000000000000000000000000` and reserved template placeholder addresses such as `0x1000000000000000000000000000000000000001` are invalid. For UI without a factory, omit `factoryAddress` and provide either exactly one real non-zero Vault address in `match.bindings[].vaultAddresses` or one or more real non-zero token addresses in `match.bindings[].tokenAddresses`.

Every binding-scoped `tokenAddresses` entry must be a real deployed ERC20 token address ending in `7777` or `8888`, including entries placed on factory bindings. In factory mode, `tokenAddresses` is package proof input, not the production CA restriction. Robinhood proof may use a real token-scoped address on chain `4663` or a real testnet token on chain `46630`; standard Robinhood proof tokens are listed in `docs/robinhood-testnet.md`. Production CA restriction is a Workbench/registry `caRestrictionMode` decision: `none` does not restrict production CA, `reserved` locks a future CA but cannot publish/route, and `verified` may write the production token restriction only after review checks. In no-factory mode `tokenAddresses` can be paired with a single Vault address or used as the token-scoped binding target, and it may contain multiple token addresses.

Mini App mode is token-address-bound. A manifest with `mode: "mini-app"` must provide no-factory token-scoped `match.bindings[].tokenAddresses` entries that all end in `7777` for Tax Token or all end in `8888` for zero-tax token; factory and Vault bindings are invalid, and the two suffix families cannot be mixed in one artifact.

When a Mini App project has no supplied test token, use Flap's deployed standard Mini App preview token for that chain (BNB mainnet: `0x9adc2f9dbc4578808f0cdb30d51b5199ff4b8888`). This address is the preview/E2E proof binding, not the project's production CA restriction. It must pass the normal deployed-ERC20 checks; zero-like placeholders and validation exemptions are invalid.

### Versioned 3D capability

The complete developer-facing support matrix, limits, three live 3D previews, and proof checklist are maintained in `docs/mini-app-3d.md`.

Full 3D is opt-in on a mode-less 7777 Vault UI or a token-scoped 7777/8888 Mini App:

```json
{
  "mode": "mini-app",
  "capabilities": ["three-r3f-v1"]
}
```

Current `three-r3f-v1` authoring uses dependency revision `react19-r3f9`: `three@0.185.1`, `@react-three/fiber@9.7.0`, `@react-three/drei@10.7.8`, and `@react-three/postprocessing@3.0.4`. Workbench also accepts existing format-6 packages that record the original `react18-r3f8` pins (`@react-three/fiber@8.18.0`, `@react-three/drei@9.122.0`, and `@react-three/postprocessing@2.19.1`) under the same capability. It permits package-local recursive static imports for TS/TSX, shaders, models, textures, HDR/EXR, fonts, and controlled decoder WASM. Every auxiliary file must be reachable from `Component.tsx`/`VaultABI.ts`; dynamic import, parent traversal, symlinks, unreferenced files, remote URLs, CDN decoders, and extra npm packages remain blocked. Three r185 is WebGL2-first, so WebGL2 failure must enter a clear WebGL1, 2D, or static fallback rather than promising identical WebGL1 rendering.

Do not mix `factoryAddress` and `vaultAddresses` in the same binding. In factory mode the Vault address is runtime-derived by Flap. In no-factory mode, `vaultAddresses` is the Vault-scoped binding target and `tokenAddresses` can be the token-scoped binding target.

If the UI must call a fixed contract address that is not the runtime token, runtime Vault, runtime factory, or binding-scoped token/Vault reference, declare it only inside the relevant binding as `externalContracts`. This is a review declaration, not a preview/runtime match rule.

Preview/runtime resolution should respect those explicit bindings. Prefer an exact `chainId + factoryAddress` match for factory mode, exact `chainId + vaultAddress` plus optional `tokenAddress` for Vault-scoped no-factory mode, or exact `chainId + tokenAddress` for token-scoped no-factory mode. A partial hint such as `chainId` alone is only safe when it resolves to one unambiguous binding. Do not replace an explicit mismatched hint with an unrelated binding. In local preview, the first binding is only a default seed when the route provides no runtime hints at all. Do not repeat the same runtime target in multiple binding entries; merge any `vaultAddresses`, `tokenAddresses`, or `externalContracts` references into one entry.

## Required Fields

When both networks are needed: testnet proof token plus final mainnet factory binding. For testnet-only development, omit the chain `56` entry; a mainnet factory is not required to start.

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Vault UI",
  "match": {
    "bindings": [
      {
        "chainId": 97,
        "factoryAddress": "0xTestnetFactoryRequired",
        "tokenAddresses": ["0xf8ac72e7adefbce6ff22d9a9238512933e247777"]
      },
      { "chainId": 56, "factoryAddress": "0xMainnetFactoryRequired" }
    ]
  },
  "i18n": ["en", "zh"]
}
```

For a UI that supports both mainnet and testnet with different factory addresses, use the same shape and replace both factory placeholders with real deployed factories:

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Vault UI",
  "match": {
    "bindings": [
      {
        "chainId": 97,
        "factoryAddress": "0xTestnetFactoryRequired",
        "tokenAddresses": ["0xf8ac72e7adefbce6ff22d9a9238512933e247777"]
      },
      { "chainId": 56, "factoryAddress": "0xMainnetFactoryRequired" }
    ]
  },
  "i18n": ["en", "zh"]
}
```

For a UI that has no factory and is bound to one Vault, use one Vault address and one or more token addresses:

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Vault UI",
  "match": {
    "bindings": [
      {
        "chainId": 56,
        "vaultAddresses": ["0xVaultAddressRequired"],
        "tokenAddresses": [
          "0xReal7777TestToken",
          "0xAdditional7777TokenIfNeeded"
        ]
      }
    ]
  },
  "i18n": ["en", "zh"]
}
```

For a UI that has no factory and is bound by token CA only, omit `vaultAddresses` and list the supported tokens:

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Vault UI",
  "match": {
    "bindings": [
      {
        "chainId": 56,
        "tokenAddresses": [
          "0xTokenAddressOneRequired",
          "0xTokenAddressTwoRequired"
        ]
      }
    ]
  },
  "i18n": ["en", "zh"]
}
```

| Field | Required | Description |
| --- | --- | --- |
| `artifactId` | Yes | Stable unique artifact identity. Must match `vaultui_<folder-name>_<ULID>` and the folder-name segment must match the Vault folder name. |
| `name` | Yes | Human-readable UI name for Workbench review. |
| `match.bindings` | Yes | Non-empty array of explicit runtime targets. Each entry must include `chainId` and optionally a non-zero `factoryAddress`, exactly one non-zero `vaultAddresses` entry, or a no-factory `tokenAddresses` target. At least one binding in the manifest must include a real deployed `7777`/`8888`-suffix test token under `tokenAddresses` for Workbench/E2E test coverage. |
| `i18n` | Yes | Supported locale list. Each locale string must be at least two characters, and `vault:check` validates exactly these locales. |

## Optional Chain Entry Fields

These fields are declared inside each `match.bindings` entry, not at the `match` level:

| Field | Required | Description |
| --- | --- | --- |
| `vaultAddresses` | Required for Vault-scoped no-factory binding | Optional for factory-scoped and token-scoped bindings. If provided without `factoryAddress`, it must contain exactly one non-zero Vault address. Do not include it in the same binding as `factoryAddress`. |
| `tokenAddresses` | Required in at least one binding | Manifest-declared test token source; every entry must be a real deployed ERC20 token address ending in `7777` or `8888`. In factory mode this is not a production CA restriction. In no-factory mode it may contain multiple token addresses and participates in matching when token data is available. |
| `externalContracts` | No | Optional review list for fixed contract targets that are not the runtime token, Vault, factory, or binding-scoped token/Vault references. Each entry must contain only `address` and `label`. The template validates it but does not use it for preview/runtime matching. |

Example:

```json
{
  "chainId": 56,
  "factoryAddress": "0xFactoryAddressRequired",
  "externalContracts": [
    {
      "address": "0xExternalContractIfNeeded",
      "label": "Reward distributor"
    }
  ]
}
```

## Optional Top-Level Fields

| Field | Required | Description |
| --- | --- | --- |
| `displayTitle` | Mini App only | Required when `mode` is `"mini-app"`. This is the bilingual title shown on flap.sh Mini App pages and tabs. Use separate values, for example `{ "zh": "蝴蝶农场", "en": "Butterfly Farm" }`. Do not use it for the default Vault UI. |
| `mode` | No | Omit it for the default Vault UI. Use `"mini-app"` only for token-scoped Mini App artifacts whose bindings all end in `7777` or all end in `8888`; it keeps the four core source files with the same reviewed top-level audio rules as ordinary Vault UI and skips the Vault risk-status tag checks. |
| `layout` | No | Optional internal-review layout request. Omit it for the standard 768px Vault business body. Use `"fullscreen"` only when Flap explicitly asks for a full-screen Vault body; `vault:check` emits `manual-review/fullscreen-layout`, and production host constraints remain owned by `flap.sh`. |
| `endpoints` | No | Optional non-oracle external endpoint declarations. Use a single absolute HTTPS URL string without username/password credentials or an array of those strings. Avoid by default; declared endpoints enter Flap review and must be approved before publish. |
| `externalFrames` | No | Optional reviewed display-only chart iframe declaration. At most one entry is allowed. Use only for `tradingview`, `dexscreener`, or `coingecko-terminal` provider embeds with a complete static HTTPS `src` URL and fixed query string. |
| `localVaultActions` | No | Review request for ordinary Vault UI. Declare only the actions the component uses from `shield`, `exit`, `draw`, `settle`, `claim`, and `redraw`. Reinvesting an existing prize uses `redraw`, which requires its own declaration and host approval. `vault:check` reports `manual-review/local-vault-actions`. Flap enables `sdk.executeLocalVaultAction(kind)` per approved artifact and deployment. The component receives `{ kind, status }`. For `submitted`, `pending`, or `unknown`, use the status shown by Flap to determine whether the original transaction completed. |

Mini App example:

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Mini App",
  "displayTitle": {
    "zh": "示例 Mini App",
    "en": "Example Mini App"
  },
  "mode": "mini-app",
  "match": {
    "bindings": [
      {
        "chainId": 56,
        "tokenAddresses": ["0xRealTokenAddressEnding8888"]
      }
    ]
  },
  "i18n": ["en", "zh"]
}
```

Do not write `mode` for the default Vault UI. `mini-app` is the only allowed value, and it must be paired with token-scoped bindings that are purely `7777` or purely `8888` because Mini App routing is tied to token addresses.

Mini App display title SOP:

1. Keep `manifest.name` as the Workbench internal name.
2. Put the flap.sh page title in `manifest.displayTitle.zh` and `manifest.displayTitle.en`.
3. The Mini APP preview shell reads the active language and shows `displayTitle.zh` for Chinese and `displayTitle.en` for English in the page title and tab.
4. If a Mini App component must render the same title inside the artifact area, read `context.manifest.displayTitle` from `useFlapSdk()` and select by `sdk.i18n.locale`:

```tsx
const { context, i18n } = useFlapSdk();
const titles = context.manifest.displayTitle;
const appTitle = i18n.locale.startsWith("zh") ? titles?.zh ?? titles?.en : titles?.en ?? titles?.zh;
```

Fullscreen example:

```json
{
  "artifactId": "vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N",
  "name": "My Vault UI",
  "layout": "fullscreen",
  "match": {
    "bindings": [
      {
        "chainId": 56,
        "factoryAddress": "0xFactoryAddressRequired",
        "tokenAddresses": ["0xReal7777TestToken"]
      }
    ]
  },
  "i18n": ["en", "zh"]
}
```

Do not use `fullwidth`, `fullwide`, or other layout names. `fullscreen` does not turn a Vault package into a free-form website container: the core package boundary, default Vault UI risk-status placement, i18n, endpoint/frame review, and contract-boundary rules still apply.

## Do Not Declare

Do not put these fields in `manifest.json`:

- `id`
- `owner`
- `version`
- `sdkVersion`
- `actions`
- `oracles`
- `media`
- `fallback`
- `contracts`
- `chainIds`
- `restrictTokenAddresses`
- global or match-level `tokenAddresses`
- `caPolicy`

Those are either source-package identity, build/runtime concerns, or unsupported global switches. Use `artifactId`, not `id`, for the source-package artifact identity. If you need a test token, declare it only as `match.bindings[].tokenAddresses`. If production routing must restrict CA, configure that in Workbench/registry after choosing `caRestrictionMode`; do not add a public manifest field. If you need fixed extra contract targets, declare them only as `match.bindings[].externalContracts`.

## Locale Validation

`manifest.i18n` controls i18n validation.

If the manifest declares both English and Chinese:

```json
{
  "i18n": ["en", "zh"]
}
```

then `i18n.json` must include both `en` and `zh`, and every key used by `Component.tsx` must exist in both locales.
`Component.tsx` must not hardcode locale text. Countdown units, preview fallback collection names, labels, notices, placeholders, and button text also belong in `i18n.json`.

If the manifest declares only one locale:

```json
{
  "i18n": ["zh"]
}
```

then `vault:check` validates only `zh`. It does not require or compare `en`.

## ABI Requirement

The Vault ABI is required, but it lives in the Vault source package, not in `manifest.json`.

```plain text
src/vaults/{folder-name}/VaultABI.ts
```

Keep ABI fragments minimal. Include only the Vault methods the component actually reads or writes. Do not include standard ERC20 token ABI fragments in `VaultABI.ts`.

If you write human-readable ABI signatures, parse them before export:

```ts
import { parseAbi } from "viem";

export const vaultAbi = parseAbi([
  "function vaultInfo() view returns (uint256 totalDeposited)",
]);
```

Do not export raw signature string arrays such as `export const vaultAbi = ["function ..."] as const`; runtime contract calls expect parsed ABI objects.

When an ABI method has multiple return values, read it as a tuple array. For example, `function poolInfo() view returns (uint256 currentPool, uint256 totalReceived)` should use a `readContract` result type like `readonly [currentPool: bigint, totalReceived: bigint]`, then map `tuple[0]` and `tuple[1]` into object-shaped UI state. Named outputs in a human-readable ABI do not make viem return an object for multi-output functions. A single returned Solidity `tuple` / struct output declared as one ABI output with `components` may still be read as an object.

Standard ERC20 token ABI is already available from the public SDK:

```ts
import { erc20Abi, standardErc20Abi } from "@/src/sdk";
```

Use the SDK-provided ERC20 ABI for standard `balanceOf`, `allowance`, `approve`, `decimals`, `symbol`, `transfer`, and `transferFrom` flows. Add token ABI fragments to `VaultABI.ts` only when the token uses custom non-standard methods or special mechanics that are not part of standard ERC20.

The default Vault package file set is fixed. Do not add `helpers`, nested components, folders, assets, docs, or any other files under `src/vaults/{folder-name}`. The only local relative import allowed from a default Vault UI `Component.tsx` is `./VaultABI`.

Ordinary Vault UI and Mini App share a local asset exception for BGM and sound effects. Both modes may include reviewed top-level audio files directly under `src/vaults/{folder-name}`:

- allowed extensions: `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`
- lowercase top-level file names only; no nested folders
- max 5 MiB per file and 12 MiB total
- import statically from `Component.tsx`, for example `import bgmUrl from "./bgm.mp3";`
- remote audio, data URLs, and hidden autoplay remain blocked

`vault:check` surfaces each packaged Vault UI or Mini App audio file as `manual-review/mini-app-audio-asset`; Flap human review must check source/license, play timing, visible mute/pause controls, fallback behavior, and mobile impact before publish.

## Runtime Artifact Name

The Flap Artifact Workbench builds and names runtime versions/storage paths. Developers declare only the stable source-package `artifactId`; they do not declare runtime version in `manifest.json`.

The runtime artifact should still be tracked internally by reusable UI family and artifact version, not by chain id, factory address, token CA, or Vault address. Those values belong in deployment bindings and permission checks outside this public source package.

## Runtime Addresses

The production runtime injects:

```plain text
context.chainId
context.factoryAddress
context.tokenAddress
context.vaultAddress
```

Use these runtime context values in the component instead of hardcoding addresses in the manifest. Local preview can provide the same values through real runtime data or URL params such as `chainId`, `factoryAddress`, `tokenAddress`, and `vaultAddress`.

## External Contract Targets

Vault source may call SDK contract methods against:

- `context.tokenAddress`
- `context.vaultAddress`
- `context.factoryAddress`
- binding-scoped `tokenAddresses`
- binding-scoped `vaultAddresses`
- fixed addresses declared in `match.bindings[].externalContracts`

If `Component.tsx` calls `readContract`, `simulateContract`, `writeContract`, `watchContractEvent`, `createContractEventFilter`, `getLogs`, or `estimateContractGas` against a fixed address that is not one of those allowed targets, `yarn vault:check <folder-name>` reports a blocking issue. This is the on-chain equivalent of endpoint declaration: extra contract dependencies must be visible before Workbench review.

`externalContracts` does not make a target approved. It only makes the target reviewable and checkable.

## Actions

Do not declare UI actions in `manifest.json`.

Action behavior belongs in `Component.tsx` through SDK methods such as:

```plain text
sdk.readContract
sdk.simulateContract
sdk.writeContract
sdk.waitForTx
sdk.refetch
```

Use runtime context addresses such as `context.vaultAddress`, `context.tokenAddress`, and `context.factoryAddress` as transaction targets. If a fixed extra contract target is unavoidable, declare it under `match.bindings[].externalContracts`. The check script scans for hidden targets, undeclared fixed contract addresses, direct wallet access, unsafe imports, and missing i18n keys.

## Oracle Usage

Do not declare oracle config in `manifest.json`.

If the component calls `sdk.readOracle(...)`, `yarn vault:check <folder-name>` reports the oracle id for Flap review/provisioning. Oracle endpoints and signing policy are controlled by the Flap Artifact Workbench/runtime, not by the public source package.

Simple reviewed oracle ids can be provisioned by the runtime registry. External oracle providers that need dynamic paths, response transformation, binary/EVM payload wrapping, request signing, allowlisted upstream ids, or publish-time window validation must be implemented in the shared `@flapsdk/vault-runtime/server` package, not as one-off Workbench or `flap.sh` host code. The manifest remains free of oracle config in both cases.

Endpoint declarations are also review inputs, not approvals. When an endpoint is unavoidable, the handoff must include the URL, purpose, request/response shape, data sensitivity, fallback behavior, and why SDK/on-chain/oracle reads are insufficient. This public template does not define review SLA, approver, or ticket routing; keep endpoint approval in `openItems` until Flap records the decision outside the source package.

## External Endpoints

Avoid custom external endpoints. If an endpoint is unavoidable and is not an oracle, declare it under `endpoints`:

```json
{
  "endpoints": "https://api.example.com/proof"
}
```

Or:

```json
{
  "endpoints": [
    "https://api.example.com/proof",
    "https://metadata.example.com/nft"
  ]
}
```

A declared endpoint enters Flap review; it is not automatically approved and can still be rejected. Undeclared external URLs in Vault source are blocking check issues.
Endpoint declarations must be valid absolute HTTPS URL strings without username/password credentials. A declaration covers only that URL path or child paths on the same origin; it does not allow sibling paths or lookalike hosts. Direct `fetch(...)` calls must use a static absolute HTTPS string covered by `manifest.endpoints`, except encoded query-value interpolation under the FSI, taxed.fun, and Binance exceptions below. Host-relative, dynamic-host/path, HTTP, credentialed, aliased, destructured, or computed browser-global fetch targets are blocked. IPFS/Arweave links, WebSocket URLs, embedded data URL media, browser storage/navigation/worker/permission APIs, direct browser network/media APIs, symlinks, and CommonJS `require(...)` are also blocked inside Vault source by default. Full gateway image URLs are blocked in Vault source; immutable Vault-specific images use `IpfsImage` with a bare static or dynamic CID, or static-CID `IpfsBackground`. `IpfsImage` and the text APIs may append a safe relative path; `IpfsBackground` may not. A dynamic path below a static image CID requires a static `validationPath`; dynamic CID/path pairs are validated by the runtime and require review. Text/JSON CID reads use `sdk.readIpfsText`, and `IpfsText` displays escaped plain text.

Vault V2 NFT metadata is not a developer-declared endpoint or project-supplied SDK/ABI path. Use `NftMetadataImage` with token id; it consumes shared SDK context internally. The runtime owns the minimal ABI calls to `Vault.nft()` and `NFT.tokenURI(tokenId)`, and the host-owned resolver handles external IPFS/HTTPS metadata; do not declare or fetch `tokenURIBase` from `Component.tsx`.

## External Frames

Avoid external frames. If a display-only market chart is unavoidable, declare one entry under `externalFrames` and render it only through one `ReviewedFrame` from `@/src/ui`:

```json
{
  "externalFrames": [
    {
      "id": "nvidia-tradingview-chart",
      "provider": "tradingview",
      "src": "https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3ANVDA&interval=60&theme=dark&style=1",
      "title": "TradingView NVDA chart"
    }
  ]
}
```

Supported providers and exact origins:

| Provider | Allowed origins |
| --- | --- |
| `tradingview` | `https://www.tradingview.com`, `https://s.tradingview.com` |
| `dexscreener` | `https://dexscreener.com` |
| `coingecko-terminal` | `https://www.geckoterminal.com` |

The `src` must be one complete static HTTPS URL with a non-empty fixed query string, no username/password credentials, and no hash. Query params must be written directly in `manifest.json`; do not derive `symbol`, pair address, network, theme, or embed flags from runtime state.

Component code must reference the same static values:

```tsx
import { ReviewedFrame } from "@/src/ui";

<ReviewedFrame
  frameId="nvidia-tradingview-chart"
  provider="tradingview"
  src="https://s.tradingview.com/widgetembed/?symbol=NASDAQ%3ANVDA&interval=60&theme=dark&style=1"
  title="TradingView NVDA chart"
/>
```

Raw `<iframe>`, more than one `ReviewedFrame`, `document.createElement("iframe")`, `srcDoc`, dynamic `src={chartUrl}`, template-string URLs, postMessage handlers, wallet connection inside frames, and frame-driven quotes/risk/settlement/transaction flows are blocked. A frame declaration enters Flap review; it is not automatically approved and can still be rejected. `manifest.externalFrames` does not allow `fetch(...)`, user-facing navigation, scripts, images, or arbitrary provider domains.

`vault:check` prints the valid frame declaration in `review.externalFrames[]` and includes the full iframe `src` in the `manual-review/external-frame` warning so Workbench can surface it directly for human review.

## Independent Mini Apps (manifest v2)

This explicit protocol takes precedence over the token requirements below **only** for `schemaVersion: 2`, `mode: "mini-app"`, `appModel: "standalone"` and a valid `slug`. Standalone Apps have `match.bindings: []`, no CA/factory/Vault or required chain, and canonical `/apps/{slug}` URLs. Old Mini Apps remain token-scoped.

Use `yarn app:scaffold <slug>` and the shared `useFlapSdk({ chainId })` for reviewed wallet/contract operations. `useMiniAppSdk()` remains compatible for host identity/session access. See `docs/mini-app-wallet.md`; declare walletChains and exact walletContracts instead of broadening Vault bindings. Never add fake token addresses or zero-address runtime bindings. Source-package format 7 and E2E schema 3 require current source hashes and successful guest/connected checks on PC, iPad and H5. Existing provenance, import, endpoint, media and review boundaries still apply. The preview's session fixture is development-only; production sessions must come from the Flap host. See `docs/standalone-mini-apps.md`.

## Reviewed NFT account withdrawal

See [reviewed NFT account withdrawal](./nft-account-withdrawal.md) for the restricted NULL profile and host approval rules.

Reviewed Vault-derived write modules use factory-scoped [resolvedContracts](resolved-contracts.md) and genuine `sdk.resolveContract` handles. NULL bag execution remains on `withdrawNftAccount`. Production raw targets are strict; migrate preview warnings before rollout. `VaultRuntimeProvider` is host-only.

## Binance token market data

For Binance token search, metadata, dynamic market data, or K-lines, declare each requested operation's exact query-free URL in `endpoints`. The SDK and native fetch accept the query keys documented for that operation. Each endpoint remains subject to review. [Binance endpoints and SDK methods](sdk.md#binance-token-market-data)

## FSI endpoint query exception

The platform query allowlist contains `https://fsi.taxed.fun/fsi/v1`, the legacy mainnet `https://bsc-debug.butterfly.army/fsi/v1`, and BSC Testnet `https://bsc-testnet-debug.butterfly.army/fsi/v1` (each exact HTTPS origin and `/fsi/v1` or its child paths). Declare the root prefix you intend to use in `manifest.endpoints`, as a string or array, for human review. `sdk.readFsi(relativePath, params)` uses the declared host. If multiple FSI roots are declared, selection follows `fsi.taxed.fun`, then `bsc-debug.butterfly.army`, then `bsc-testnet-debug.butterfly.army`, regardless of array order. Selection does not depend on `chainId`; testnet packages should declare only the testnet FSI root. Failed requests never fall back to another host. Every direct FSI `fetch` (static or templated) must declare literal `method: "GET"`, `credentials: "omit"`, `redirect: "error"` and `referrerPolicy: "no-referrer"` options without spreads or overrides; optional `cache: "no-store"` is allowed. Fixed-path templates may interpolate only query values wrapped in the global `encodeURIComponent(value)` after a literal `?`. Use `sdk.readFsi(relativePath, params)` for dynamic paths and parameter objects. Raw and encoded dot segments and encoded separators are rejected before URL normalization. Other origins and paths retain the static-fetch policy unless covered by the separate taxed.fun subdomain exception below. This FSI exception does not authorize images, navigation, frames, `/fsi/versions`, or emitter-specific manifest fields. Review output retains dynamic path/query expressions.
See [SDK FSI queries](sdk.md).

### Controlled dynamic IPFS content

`IpfsImage` accepts static or dynamic bare image/directory CIDs. Use
`sdk.readIpfsText(cid, path?)` for UTF-8 text or JSON and `IpfsText cid={cid}` for
escaped plain-text display. Dynamic CID sources and text reads require human
review. Runtime owns gateways and validates every CID/path; raw URLs, caller
gateways and HTML injection remain blocked. `IpfsBackground` stays static
CID-only. See [dynamic IPFS content](ipfs-content.md).

## taxed.fun subdomain queries

For the native-fetch query exception on all HTTPS `taxed.fun` subdomains, see [taxed.fun queries](taxed-endpoints.md). Concrete manifest endpoint declarations, encoded query values, literal safe GET options and endpoint review remain required. This does not change `sdk.readFsi` routing or grant media/navigation permissions.
