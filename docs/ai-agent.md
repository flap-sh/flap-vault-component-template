# AI Agent Implementation Guide

New development supports **Vault UI** or **Mini App v2** (standalone) only. **Mini App v1 is deprecated for new development; existing Apps remain compatible.** Do not generate new v1 projects. Read [the development/reuse guide](development.md) ([中文](development.zh-CN.md)) and [v2 walkthrough](from-zero-mini-app.md). Vault UI uses `vault:*`; standalone v2 uses `app:*`, empty bindings and no required test CA. Both are maintained on `main`. Follow [main integration status](main-migration.md) for the current source references and package readiness. Retain existing v1 routes, bindings, SDK and validation for maintenance; see [v1 compatibility](mini-app-v1.md). Reuse SDK/UI/ABI/business code, but do not invent bound context or share artifact identities. Follow the exact published-version requirements in the [preview quickstart](mini-app-v2-quickstart.md).

## Main integration and Mini App v2 releases

**Published (2026-11-02 UTC): `@flapsdk/vault-runtime@0.1.40` is npm `latest`, source `79dab6d8e908310fbc5a56492569623e4ee79e2e`.** This stable release combines host-owned Mini App subroutes with controlled taxed.fun query validation. Existing SDK signatures remain compatible; sensor/map APIs stay separate. `next=0.1.40-next.4` and `routing=0.1.40-beta.routing.0` are unchanged. Query policies live in template and Workbench source checkers, which are not shipped in npm; matching consumer pins and checker deployment remain required. See the [verified release record](releases/0.1.40.md) and main/latest status.

Vault UI and Mini App v2 share official main/latest while retaining separate identity and proof workflows. App ZIPs require the exact published latest version/gitHead and matching runtime/build/protocol inputs; `0.1.40` uses its exact verified published source. Documentation and authoring-only descendants are allowed only under the existing source checks. Receiving hosts still require exact runtime pins and matching checker deployment. Preserve historical release and deprecation records as dated snapshots rather than a current npm tag inventory.

## Independent Mini Apps (manifest v2)

This explicit protocol takes precedence over the token requirements below **only** for `schemaVersion: 2`, `mode: "mini-app"`, `appModel: "standalone"` and a valid `slug`. Standalone Apps have `match.bindings: []`, no CA/factory/Vault or required chain, and canonical `/apps/{slug}` URLs. Old Mini Apps remain token-scoped.

Use `yarn app:scaffold <slug>` and the shared `useFlapSdk({ chainId })` for reviewed wallet/contract operations. `useMiniAppSdk()` remains compatible for host identity/session access. See `docs/mini-app-wallet.md`; declare walletChains and exact walletContracts instead of broadening Vault bindings. Never add fake token addresses or zero-address runtime bindings. Source-package format 7 and E2E schema 3 require current source hashes and successful guest/connected checks on PC, iPad and H5. Existing provenance, import, endpoint, media and review boundaries still apply. The preview's session fixture is development-only; production sessions must come from the Flap host. See `docs/standalone-mini-apps.md`.

For deployed ERC-20 addresses picked by the user, use `sdk.readErc20Metadata(token)`. Guests can read metadata or pass `{ decimalsOnly: true }` for just the precision. Use `sdk.readErc20Balance(token)` for the connected wallet's balance in base units. These standalone reads use the selected host chain and the fixed SDK ABI. See [ERC-20 reads by token address](mini-app-wallet.md#erc-20-reads-by-token-address).

This repository is designed for AI agents that generate controlled Flap Vault UI source packages.

Use this guide as the stable entry point before editing files.

## Agent Contract

### Startup Sequence

Read in order before editing:

1. `agent-contract.json` — machine-readable contract, error codes, required inputs schema, done report format.
2. Tool-specific entry point if one exists — `CLAUDE.md`, `GEMINI.md`, `.windsurfrules`, `.github/copilot-instructions.md`, `.cursor/rules/flap-vault-ui.mdc`, or `.cursorrules`. These are routing wrappers only; the canonical rules are in the files above and below.
3. `docs/ai-agent.md` — this file; comprehensive implementation guide.
4. `docs/agent-entrypoints.md` — supported agent entry points and startup sequence.
5. `docs/ui-pattern-snippets.md` — read before implementing `Component.tsx`.
6. `skills/flap-vault-ui-generator/SKILL.md` — generator skill with implementation checklist and references.

If the AI assistant does not have direct repository access, use `docs/ai-copy-pack.md` or `yarn --silent vault:ai-context > vault-ai-context.md` to prepare a pasteable context pack first. Pass a specific example folder only when you need that behavior reference.

### Reference Docs

Consult these for detail when the startup sequence doesn't answer a specific question:

- `docs/manifest.md` — manifest field rules, ABI policy, and locale validation
- `docs/sdk.md` — full SDK hook surface, context fields, and taxinfo host context
- `docs/safety-boundaries.md` — blocking and allowed behavior reference
- `docs/prd.md` — product scope, implemented acceptance criteria, and explicit non-goals
- `docs/agent-entrypoints.md` — supported agents, entry points, and startup steps
- `docs/ai-copy-pack.md` — copy/paste context pack guide for web-based AI tools without repo access
- `docs/from-zero-vault-ui.md` — beginner-friendly walkthrough from inputs to verified source zip
- `docs/versioning.md` — when to increment agent-contract.json, manifest schema, package format version, and runtime contract version
- `docs/artifact-intake.md` — Flap Artifact Workbench flow, source package vs runtime artifact
- `docs/runtime-module-contract.md` — shared runtime import/build/host contract for `@/src/sdk`, `@/src/ui`, `context`, and `sdk`

The contract is intentionally small:

- Generate or edit one Vault UI package at a time.
- Implement only the Vault-specific business UI for that package. Do not expand a Vault task into preview shell/header work unless the user explicitly asks for shell work.
- Keep the default Vault folder limited to exactly four core files. Both ordinary Vault UI and Mini App may additionally include reviewed top-level audio files.
- `three-r3f-v1` supports a mode-less Vault UI with only 7777 proof tokens, a token-scoped 7777 Tax Token Mini App, or a token-scoped 8888 zero-tax Mini App. Mode-less 7777 keeps the default shell and host risk status; Mini App uses `--mode mini-app`, token-only same-suffix bindings, bilingual displayTitle, and full-height layout. Start from `src/vaults/three-r3f-example`, keep every file reachable through static imports from `Component.tsx`, and expose `data-flap-3d-state` plus `data-flap-3d-renderer`.
- Read `docs/mini-app-3d.md` for the full package/API/asset/fallback/limit matrix. Use `flap-streets` as the vehicle-simulation/2D-fallback reference, `flap-skies-showcase` as the experience-quality reference, `flap-gamefi-arena` as the keyboard/touch gameplay reference, and `three-r3f-example` as the minimal technical integration reference.
- Register the Vault folder name in `src/vaults/index.ts` so local preview works.
- Use `yarn vault:register {folder-name}` when the core files already exist and scaffold did not create the package.
- Run checks before packaging.
- Treat every Vault CLI failure as machine-readable JSON. Read `code`, `fixHint`, and `agent.nextActions`; fix those items before retrying.
- Treat any blocking check issue as unfinished work.
- Treat `CLAUDE.md`, `.cursor/rules/flap-vault-ui.mdc`, and `.cursorrules` as tool-specific entry wrappers, not separate rule sources.
- Use `docs/ui-pattern-snippets.md` as the public-safe style reference. Do not copy private Flap source code, names, addresses, endpoints, or constants into the template.

## Required Inputs

Collect all required inputs before creating a new Vault UI. Use `docs/agent-intake-template.md` as the structured Q&A conversation guide. The full machine-readable input schema is in `agent-contract.json` under `requiredInputs`.

| Input | Required | Notes |
| --- | --- | --- |
| `folder name` | Yes | Use 3-64 characters of lowercase kebab-case. Used in `src/vaults/{folder-name}` and preview route `/{folder-name}`. |
| `name` | Yes | Human-readable manifest name shown in the Artifact Workbench. |
| `displayTitle` | Mini App only | Bilingual Mini App display title shown on flap.sh pages and tabs. Use separate values, for example `{ "zh": "蝴蝶农场", "en": "Butterfly Farm" }`. This is separate from the Workbench internal `name`. |
| `mode` | Optional | Omit for the default Vault UI. Use `mini-app` only for token-scoped Mini App artifacts whose bindings are all 7777 or all 8888; Mini App mode skips the Vault risk-status tag checks. |
| `bindings` | Yes | Core generation uses `chainId` plus non-zero `factoryAddress` for factory-scoped UI, or exactly one non-zero `vaultAddresses` entry for no-factory UI. Include a real deployed ERC20 test token ending in `7777` or `8888` plus the final real mainnet factory binding when mainnet launch is planned. |
| `vaultAddresses` | Required for core no-factory binding | In no-factory mode, provide exactly one Vault address as `match.bindings[].vaultAddresses: ["0x..."]` for the normal scaffold path. |
| `caRestrictionMode` | Yes | One of `none`, `reserved`, or `verified`. This is a Workbench/registry production decision, not a public manifest field. |
| `testTokenAddresses` | Yes; may use a suitable public test CA for UI tests | Use real deployed ERC20 token(s) whose address ends in `7777` or `8888`. Store them only inside `match.bindings[].tokenAddresses` so `vault:check`, Workbench, and `vault:e2e` have manifest-declared proof input. Robinhood may use token scope on chain `4663` or a real proof token on chain `46630`; standard Robinhood proof tokens are listed in `docs/robinhood-testnet.md`. |
| `productionFactoryAddress` | When mainnet factory-scoped launch is planned | Provide the final real mainnet factory address early and write it to the mainnet binding `factoryAddress` instead of using random mainnet token CAs for testing. |
| `productionRestrictedTokenAddresses` | Only for `verified` CA restriction | Workbench/registry-only production restriction input. Do not add it as global `tokenAddresses`, `restrictTokenAddresses`, `caPolicy`, or any other public manifest field. |
| `tokenAddresses` | Yes, at manifest level | Use only inside `match.bindings` entries. In factory mode this is the manifest test-token source, not the production CA restriction. In no-factory mode the checker also accepts token-only and Vault+token mappings with multiple token CAs when Flap review/runtime supplies that manifest shape. In `mini-app` mode, real deployed ERC20 token addresses are mandatory and must be all `7777` Tax Token addresses or all `8888` zero-tax token addresses across the artifact. Mini App bindings are token-only: factory/Vault bindings and mixed suffixes are blocked. |
| `externalContracts` | Optional | Use only when a binding needs a fixed non-token/non-Vault/non-factory contract target. Each entry is `{ address, label }` and is review-only. |
| `externalFrames` | Optional | Use only when a display-only chart embed is unavoidable. At most one entry is allowed. Providers are limited to `tradingview`, `dexscreener`, and `coingecko-terminal`; `src` must be one complete static HTTPS provider URL with fixed query params. |
| `audioAssets` | Vault UI and Mini App | Optional BGM/sound-effect files placed directly under `src/vaults/{folder-name}`. Use lowercase top-level `.mp3`, `.wav`, `.ogg`, `.m4a`, or `.aac` files, static imports from `Component.tsx`, visible mute/pause controls, and clear source/license/fallback notes for human review. |
| `locales` | Yes | Example: `en,zh` or `zh`. Each locale string must be at least two characters. Check validates only declared locales. |
| `VaultABI` | Yes | Minimal Vault ABI fragments used by the component. Do not include standard ERC20 here. |
| `uiWorkflow` | Yes | Primary reads, primary writes, approval spender, native value, refetch points, empty states, risk posture, and current contract risk-status handling. |
| `actionAvailabilityStage` | Yes | One of `internal-market`, `dex-listed`, `both`, or `read-only`. Use `context.host?.marketPhase` and `isActionAvailableForPhase(...)` for runtime gating. Do not hide available actions because the token is not DEX-listed. |
| `preview addresses` | Recommended | Real `chainId`, `tokenAddress`, `vaultAddress`, and, when available, `factoryAddress` for local preview. |

## No Project Test Token Yet

For ordinary tax-token Vault UI, offer a suitable same-chain public `7777` test CA from `src/shell/previewCoinDetail.ts` when the developer has no project token. Use a suitable developer-supplied token when available. Follow [Test CA and Factory Setup](./vault-ui-test-ca.md) ([中文](./vault-ui-test-ca.zh-CN.md)); the beginner walkthrough also includes the BNB addresses for copied AI context packs.

Do not require token issuance solely for UI preview/E2E. A chain `97`-only start needs its real testnet factory, not a mainnet factory. Pass `--token` explicitly and keep ERC20, manifest, E2E and live binding gates. Public CA usage does not associate a token with the factory or deploy a Vault. Label missing data and keep dependent actions unavailable; require the actual project CA/Vault relationship for business integration. Keep factory-mode proof input separate from production CA restrictions, and do not apply this proof-only interpretation to token-scoped bindings.

## Fast New Vault Flow

There are two supported creation paths:

| Path | Use When | Required Commands |
| --- | --- | --- |
| Scaffold-first | The Agent is creating a new package from inputs such as folder name, chain, factory or Vault, and locales. | `yarn vault:scaffold {folder-name} ...` |
| Manifest-first | The Agent already has or generated the core Vault files from a provided manifest. | `yarn vault:register {folder-name}` |

Both paths must end with `yarn vault:check {folder-name}`, `yarn vault:e2e {folder-name}`, and `yarn vault:package {folder-name}`. Do not hand-edit `src/vaults/index.ts` unless `vault:register` reports that the index shape cannot be parsed.
For a step-by-step beginner path that starts from raw Vault requirements and ends with a verified zip, follow `docs/from-zero-vault-ui.md`.

Use the scaffold command to avoid folder and manifest mistakes. For a testnet-only ordinary Vault UI, a public test CA can be used explicitly:

```bash
yarn vault:scaffold my-vault --name "My Vault UI" --chain 97 --factory 0xTestnetFactory --token 0xf8ac72e7adefbce6ff22d9a9238512933e247777 --locales en,zh
```

Replace the factory with the developer's real testnet deployment. For mainnet factory-scoped launch, the complete case keeps the testnet proof token and final mainnet factory in the same manifest:

```bash
yarn vault:scaffold my-vault --name "My Vault UI" --chain 97 --factory 0xTestnetFactory --token 0xReal7777TestToken --chain 56 --factory 0xMainnetFactory --locales en,zh
```

For a single-Vault UI that has no factory, omit `--factory` and provide one Vault address plus a manifest test token:

```bash
yarn vault:scaffold my-vault --name "My Vault UI" --chain 56 --vault 0xVaultAddressRequired --token 0xReal7777TestToken --locales en,zh
```

For a single-language UI:

```bash
yarn vault:scaffold my-vault --name "My Vault UI" --chain 97 --factory 0xTestnetFactory --token 0xReal7777TestToken --chain 56 --factory 0xMainnetFactory --locales zh
```

Replace these placeholder strings with real `0x` + 40 hex deployment addresses before running scaffold. `vault:check` blocks malformed, zero, and reserved template placeholder binding addresses, including the legacy `0x1000000000000000000000000000000000000001` factory fixture.

Every binding-scoped `tokenAddresses` entry, including optional factory-mode entries, must be a real deployed ERC20 token address ending in `7777` or `8888`. In factory mode, `tokenAddresses` is package proof input, not production CA restriction. Do not add global `tokenAddresses`, `restrictTokenAddresses`, or `caPolicy`. Local-only `vault:e2e --token` overrides do not satisfy `vault:check`. Production CA restriction must be collected as `caRestrictionMode`: `none` does not restrict production CA, `reserved` locks a future CA but cannot publish/route, and `verified` is applied only by Workbench/registry after ERC20 plus factory/Vault/token relationship checks.

Robinhood supports two proof paths. A token-scoped package may bind its real `7777`/`8888` token directly on Robinhood mainnet chain `4663`; that token is both the runtime scope and the E2E proof input. A factory- or Vault-scoped package may instead use a real deployed Robinhood Testnet token on chain `46630` (`https://rpc.testnet.chain.robinhood.com/rpc`). Standard Robinhood proof tokens are listed in `docs/robinhood-testnet.md`. Do not put a fabricated placeholder into `manifest.json`; `vault:check`, E2E packaging, and Workbench intake must remain blocked for undeployed or non-ERC20 tokens.

If the UI needs a non-oracle HTTPS endpoint, declare it in `manifest.endpoints` as a single absolute HTTPS URL string without username/password credentials or an array of those strings so `vault:check` can validate it and the Workbench can route it for review. That declaration authorizes only direct static `fetch(...)` targets or the reviewed FSI, taxed.fun, and Binance query exceptions; it does not authorize `<img src>`, ordinary URL constants, i18n URL values, or other non-fetch resources. Any direct `fetch(...)` must use a static absolute HTTPS string covered by that declaration, except encoded query-value interpolation under those query exceptions. Also add it as an `openItems` entry until Flap review explicitly approves it. The `openItems` entry must include: the endpoint URL, purpose, request/response shape, data sensitivity, why on-chain reads or `sdk.readOracle(...)` are insufficient, and the fallback behavior when the endpoint is unavailable. This repository does not define SLA, approver, or ticket routing for endpoint review; agents must not imply approval just because `manifest.endpoints` validates.

If the UI needs a display-only market chart iframe, declare it in `manifest.externalFrames` and render it only through `ReviewedFrame` from `@/src/ui`. The declaration must be an array with at most one entry containing `id`, `provider`, `src`, and `title`. Supported providers are only `tradingview`, `dexscreener`, and `coingecko-terminal`; CoinGecko Terminal embeds use the GeckoTerminal domain. The `src` must be the complete static HTTPS provider URL with a non-empty fixed query string, no username/password credentials, and no hash. Component code may render at most one `ReviewedFrame` and must pass static string literal `frameId`, `provider`, `src`, and `title` props that exactly match the manifest entry. Do not use raw `<iframe>`, `srcDoc`, dynamic URL construction, postMessage, wallet connection, transaction flows, quote/risk/settlement logic, or arbitrary third-party embeds. Add the external frame as an `openItems` entry until Flap review explicitly approves it.

If the UI needs a fixed non-token/non-Vault/non-factory contract target, declare it under the relevant `match.bindings[].externalContracts` entry with `address` and `label`. Also add it as an `openItems` entry until Flap review explicitly approves the target. The `openItems` entry must include: address, label, chain/factory binding, purpose, read/write methods, why runtime token/Vault/factory addresses are insufficient, and fallback behavior when the call fails. Do not use a top-level `contracts` field.

Then edit only:

```plain text
src/vaults/{folder-name}/Component.tsx
src/vaults/{folder-name}/LaunchConfig.tsx  # optional; only for manifest.surfaces launch-config
src/vaults/{folder-name}/manifest.json
src/vaults/{folder-name}/VaultABI.ts
src/vaults/{folder-name}/i18n.json
src/vaults/{folder-name}/<optional-audio>.mp3
```

For a factory-scoped launch configuration surface, follow `docs/launch-config.md`. `LaunchConfig.tsx` may only collect structured schema values through `onChange`; it must not ABI-encode, simulate, write, or render the final host confirmation. `Component.tsx` must re-export it as the named `LaunchConfig` export, and `manifest.surfaces` must include `launch-config`.

Use separate preview URLs for the same package: `/{folder-name}?surface=vault-ui` and `/{folder-name}?surface=launch-config`. The homepage and preview navigation expose both choices. Custom launch previews read the factory schema from chain; only `/example` uses explicitly labelled fixture parameters. Use the shared SDK LaunchConfig types, `VAULT_LAUNCH_SCHEMA_ABI`, `parseVaultLaunchSchema` and the result shape guard in hosts, not duplicate contracts. A schema read failure or a result mismatch cannot enable confirmation. Return base-unit values even when schema decimal metadata is present.

If the Vault files were generated directly from a provided manifest instead of using `vault:scaffold`, run:

```bash
yarn vault:register {folder-name}
```

This only adds local preview wiring to `src/vaults/index.ts`; it does not perform any production publish or deployment binding step.

Do not add helper files, nested components, docs, local JSON data, symlinks, CommonJS `require(...)`, or dynamic imports inside the Vault folder. Ordinary Vault UI and Mini App may add reviewed top-level audio assets with allowed extensions.

The folder name is the route and source folder only. Do not use it as the artifact identity. `vault:scaffold` generates the stable source-package `artifactId`, and the folder-name segment in that ID must stay tied to the Vault folder name. `match` remains the developer-facing binding intent for deployment targets.

## Implementation Rules

### Dynamic modules: staking, auctions, routers, and helpers

Do not treat every secondary contract as an `externalContracts` entry. First determine whether the target is a fixed independent contract or a dynamic module owned/coordinated by the Vault.

| Situation | Required implementation |
| --- | --- |
| The address is `context.vaultAddress`, `context.tokenAddress`, `context.factoryAddress`, or another allowed runtime-derived token/NFT/payment address | Call the runtime address through the SDK. |
| The Vault coordinates a staking pool, auction contract, router, dividend distributor, wrapper, trigger helper, or similar module whose address comes from Vault state | Add UI-facing view methods and public proxy actions to the Vault contract, then call only `context.vaultAddress` from `Component.tsx`. Put only those Vault-facing ABI fragments in `VaultABI.ts`. |
| The UI must call a truly fixed, independent non-token/non-Vault/non-factory contract | Declare it under the relevant `match.bindings[].externalContracts` entry with `address` and `label`, document the reason and methods for review, and call it only after approval. |

For example, if `vault.stakingAdapter()` or `vault.auction()` returns a module address, the UI must not read that address and then call `stake`, `withdraw`, `claim`, `bid`, or `settle` on the returned contract. The Vault should expose the required read-only state and user actions as Vault methods such as `getStakeInfo`, `stake`, `withdrawStake`, `claimRewards`, `getAuctionState`, `placeBid`, or `settleAuction`; the UI calls those methods at `context.vaultAddress`. Exact method names are contract-specific.

This boundary keeps dynamic implementation details behind the Vault, makes the transaction target reviewable, and prevents `externalContracts` from becoming a bypass. Never expose operator/admin configuration methods such as `setConfig`, `setSwapPath`, or `setSplit` in `Component.tsx`. If the Vault cannot expose a safe user-facing proxy action yet, keep that feature read-only or link to the approved official product surface until the contract is updated.

Use:

- `@/src/sdk` for runtime context, contract reads/writes, oracle reads, notifications, i18n, formatting, and tx errors.
- `@/src/sdk` exported `erc20Abi` or `standardErc20Abi` for standard ERC20 `balanceOf`, `allowance`, `approve`, `decimals`, `symbol`, `transfer`, and `transferFrom`.
- `@/src/ui` for shared UI primitives.
- `VideoSessionPlayer` from `@/src/ui` for Flap-generated MPEG-TS sessions. Prefer a `consumer` address and optional zero-based `startClip` (negative indices count from the end), plus localized `label` and `fallback`. Runtime owns the chain provider/ABI, length polling and bounded windows; no provider/RPC or `externalContracts` declaration is needed for this built-in read-only path. Ordered `{ videoCid, durationMs }` `clips` remain supported; read [video-session-player.md](video-session-player.md). Runtime owns lazy mpegts loading, CID validation and gateways. Keep host risk status before the player.
- CSS/HTML card shapes and `lucide-react` icons before ad hoc SVG. Search the official Lucide icon library first: `https://lucide.dev/icons/` (main site: `https://lucide.dev/`). FontAwesome is acceptable only in host repositories or runtimes that explicitly include and allow it; this template's Vault package allowlist does not include FontAwesome by default.
- Handwritten inline SVG JSX only when it is static pure graphic markup: `svg`, `g`, `defs`, `path`, `circle`, `rect`, `line`, `polyline`, `polygon`, `ellipse`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`, `title`, and `desc`, with local fragment refs such as `fill="url(#gradient)"`.
- `canvas` only for component-scoped business visualization inside the Vault body. Use a React ref rather than `document` queries, draw only from local state or SDK/host-derived data, keep the required host risk status above any large canvas block, and do not treat canvas as a free-form app shell or full-screen editor.
- `ReviewedFrame` from `@/src/ui` only for the single reviewed display-only `manifest.externalFrames` entry.
- `./VaultABI` as the only local relative import.
- Tuple result types for ABI methods with multiple return values. `sdk.readContract` returns `returns (uint256 a, uint256 b)` as a tuple array, even when the outputs are named in a human-readable ABI. Read it as `readonly [a: bigint, b: bigint]`, then map tuple indexes into object-shaped UI state. Do not type multi-output reads as object interfaces. A single returned Solidity `tuple` / struct output declared as one ABI output with `components` may still be read as an object.
- No additional SDK package, SDK-like wrapper, or shared-runtime deep import beyond exact `@/src/sdk` and `@/src/ui` barrel imports. Do not import `@/src/sdk/format`, `@/src/ui/Button`, or any other `@/src/sdk/*` / `@/src/ui/*` path from Vault source.
- `docs/ui-pattern-snippets.md` to choose section order, metric grids, action panels, transaction states, and empty/error states.
- The scaffold default surface as the preferred visual starting point. Built-in examples are behavior references; do not copy their visual layout as the default.
- For `manifest.mode: "mini-app"`, put a full-height class or inline height on the outermost returned layout element, for example `min-h-[100vh]`, `min-h-screen`, `min-h-full`, or `h-full`.
- For `manifest.mode: "mini-app"`, set `manifest.displayTitle` as an object with separate `zh` and `en` strings. The Mini APP shell uses the current language query/user selection to render `displayTitle.zh` for Chinese and `displayTitle.en` for English in the page title and tab. Keep `manifest.name` for the Workbench internal name.
- For ordinary Vault UI or Mini App BGM and sound effects, put lowercase top-level audio files directly under `src/vaults/{folder-name}` and import them statically from `Component.tsx`, for example `import bgmUrl from "./bgm.mp3";`. Allowed extensions are `.mp3`, `.wav`, `.ogg`, `.m4a`, and `.aac`; nested folders, remote audio, data URLs, and hidden autoplay are blocked. Add visible mute/pause controls and document source/license, play timing, fallback, and mobile impact for human review.
- Local preview uses separate host shells: default Vault UI packages keep the existing Vault Information shell, and `manifest.mode: "mini-app"` packages render inside the beta `/mini-app`-style shell with zero factory/Vault runtime addresses plus artifact-area fullscreen.
- An explicit action availability stage: `internal-market`, `dex-listed`, `both`, or `read-only`.
- `context.host?.marketPhase` as the stage source of truth. The current template preview host provides this API for local self-test; production Flap host injects equivalent context. Existing tokens with `tokenInfo.status < 2` are `internal-market`; existing tokens with `tokenInfo.status >= 2` are `dex-listed`; missing token info is `unknown`.
- `readTaxVaultHostContext(context.host)` as the normalized public SDK accessor for custom Vault host state. Custom Vault UI in this template targets the tax-token path, so the live runtime fields that matter are `marketPhase`, `isListed`, and host-injected token metadata rather than ad hoc token-type props.
- Current contract risk status from `readTaxVaultHostContext(context.host)` for default Vault UI. Derive it from `host.vaultInfo?.riskLevel ?? host.taxInfo?.vaultInfo?.riskLevel`, display it within the first three visible Vault-specific business rows/blocks and before any preview, hero, banner, showcase, media, chart, or large visual block, and render a warning/danger notice when the risk level is unavailable. This is required unless `manifest.mode` is `mini-app` for a token-scoped 7777 or 8888 Mini App.
- `isActionAvailableForPhase(stage, context.host?.marketPhase ?? "unknown")` to keep stage-gated buttons consistent.
- `sdk.wallet.isWrongNetwork` and `sdk.wallet.switchChain()` when a write flow depends on the active wallet being on `context.chainId`. Keep the write section visible and render a clear switch-network state instead of attempting the write on the wrong chain.
- `context.tokenImageUrl`, `context.tokenName`, and `context.tokenSymbol` for token header/media data. The template preview shell first asks the same-origin runtime proxy for host presentation data, then falls back to ERC20 `symbol()` / `name()` from the preview `tokenAddress`; mocked image fallback is reserved for the neutral preview fixture only. `tokenAddress` alone is metadata-only in preview; use `marketPhase`, `isListed`, `status`, or `tokenStatusCode` when token lifecycle state matters.
- `BinanceImage` from `@/src/ui` for individual images returned by an approved Binance data source. Its `src` may be dynamic. The runtime accepts only absolute HTTPS URLs on the exact `bin.bnbstatic.com` hostname, with no credential or alternate port; there is intentionally no pathname-prefix requirement. It forces lazy loading, async decoding, and `referrerPolicy="no-referrer"`. Paginate or virtualize large lists instead of mounting hundreds or thousands of images at once.
- `IpfsImage` from `@/src/ui` when a Vault-specific immutable image is unavoidable, or `IpfsBackground` from `@/src/ui` for a decorative full-area/background image. Pass a bare static or dynamic image/directory CID to `IpfsImage`; `IpfsBackground` remains static CID-only. For dynamic `path` under a static image CID, also provide one static `validationPath` sample. Dynamic CID/path pairs are validated at runtime and require review. Do not pass full gateway URLs, metadata CIDs or `ipfs://` values. Dynamic image CIDs use the controlled runtime and require human review. `vault:check` validates CID/path syntax without probing every image over the network.
- `NftMetadataImage` from `@/src/ui` for Vault V2 contract-selected NFT media. Pass only `tokenId` and localized `alt`; it consumes the shared SDK context internally. The generic runtime owns the minimal ABIs, reads `Vault.nft()` from `context.vaultAddress`, then reads `NFT.tokenURI(tokenId)`; do not add these image-only methods to project `VaultABI.ts`, read `tokenURIBase`, inspect `.json` suffixes, or construct metadata URLs in the Vault component. Mode 0/1 data JSON is parsed inside the shared runtime, while mode 2 IPFS/HTTPS metadata and external image bytes go through the host-owned resolver with DNS/public-network, redirect, timeout, byte-size, content-type, and SVG safety limits. Do not pass sdk, ABI, nftAddress, tokenURI, endpoint, src, imageUrl, CID/path, or spread props. Render only visible or paginated token ids; the runtime caches and limits concurrent reads to six.
- Contract targets limited to `context.vaultAddress`, `context.tokenAddress`, `context.factoryAddress`, runtime payment/quote/dividend token addresses, token/NFT addresses derived from Vault reads, and declared `match.bindings[].externalContracts`. Do not interact with routers, bridges, aggregators, or unrelated app contracts from a Vault package.
- For Vaults that coordinate internal modules such as wrap factories, routers, dividend distributors, staking wrappers, or trigger helpers, keep those modules behind Vault UI-facing view methods and public proxy actions. Add only the Vault-facing ABI fragments to `VaultABI.ts` and call them through `context.vaultAddress`; do not declare dynamic module addresses as `externalContracts` to bypass this boundary. Public proxy actions such as resolve, claim, or deposit flows are acceptable when they are stage-gated, wrong-network-gated, and contract-state-gated; operator/admin config methods such as `setConfig`, `setSwapPath`, and `setSplit` must not be exposed from `Component.tsx`.
- Fixed extra contract targets declared under `match.bindings[].externalContracts` only when the target is truly required and cannot be represented by runtime token/Vault/factory context.
- The preview shell / production host for the target surface to own token breadcrumb/header, close control, `Vault Information` frame, wallet header, language selector, invalid token fallback, width constraint, and any standard shared summary block already present on the host surface.
- The component to start at the first Vault-specific business section below `Vault Information`.
- `VaultBanner` only when the target host surface truly lacks a standard shared summary/header block. Do not default to a component-owned top banner.

If a legacy Vault calculates a native protocol or VRF fee from `tx.gasprice`, do not hardcode a gas-price table and do not choose the maximum of several quotes. Read one live value with `sdk.getGasPrice()`, use that exact `gasPrice` for the quote read, and pass it unchanged to both `sdk.simulateContract(...)` and `sdk.writeContract(...)`. Keep the quoted protocol fee in `value`; `gasPrice` and optional `gas` only control transaction execution. The runtime caps explicit write overrides, and `gas` should normally be omitted so the wallet can estimate it.

If a Vault UI needs historical contract events, use `sdk.getBlockNumber()` and `sdk.getContractEvents(...)` with a runtime-approved address. Keep each requested lookback at 20,000 blocks or less. The runtime resolves `latest` once, splits provider requests into spans of at most 1,000 blocks, caps concurrency at four, and returns the flattened result in ascending range order. Do not import or call raw `getLogs`, `watchContractEvent`, or component-owned RPC transports; use pagination or a host indexer for longer history.

Do not use:

- Direct wallet APIs such as `window.ethereum`, injected wallet providers such as `web3.currentProvider`, EIP-6963 provider discovery, wallet-client/account signing utilities, or raw provider `request` / `send` / signing / transaction RPC methods.
- Direct browser-global member access such as `window.*`, `document.*`, or `navigator.*`, except safe `window.setTimeout` / `window.clearTimeout` / `window.setInterval` / `window.clearInterval` timers and reviewed explorer-only `window.open` calls.
- Arbitrary `window.open` or bare `open(...)`. `window.open` may be used only for current-chain explorer `/address/` or `/tx/` URLs derived from `context.explorerBaseUrl`, and must include `noopener` or `noreferrer`.
- `eval`, string-based timer callbacks, the `Function` constructor, constructor-based scope escapes, raw iframe, `srcDoc`, script injection including `document.write` / `document.writeln` / `document.open` / `document.close`, direct HTML replacement such as `innerHTML` / `outerHTML` / `insertAdjacentHTML`, or `dangerouslySetInnerHTML`.
- Unsafe inline SVG JSX, including `script`, event attributes, `foreignObject`, `image`, `use`, external URLs, non-local `url(...)`, `style` `url(...)` / `@import`, `href` / `src` except static local fragments, spread attributes, or unsupported SVG/HTML nodes inside an `<svg>` subtree.
- Canvas flows that depend on browser-global DOM queries, workers, direct browser network/media APIs, `new Image()`, external assets, or full-screen whiteboard/editor behavior.
- CommonJS `require(...)`; use static ESM imports only.
- Dynamic imports inside Vault source.
- Direct browser network/media APIs such as `XMLHttpRequest`, `WebSocket`, `EventSource`, `navigator.sendBeacon`, or `new Image()`.
- Clipboard access or programmatic copy, including `navigator.clipboard`, `document.execCommand("copy")`, aliases, and computed property access. Use the host-owned `CopyButton` from `@/src/ui` for user-triggered copying. Direct clipboard access remains blocked.
- Browser storage, cookie, navigation, Worker, cross-context messaging including postMessage listeners, geolocation, permission, or notification APIs.
- External URLs outside approved explorer/link hosts, `ExternalLink`, `BinanceImage` on the exact `bin.bnbstatic.com` host, reviewed `manifest.externalFrames`, or a direct static `fetch(...)` covered by `manifest.endpoints`. Declaring a URL in `manifest.endpoints` does not authorize images or other non-fetch resources. Raw remote `<img>` and full gateway image URLs remain blocked; immutable Vault-specific images must use `IpfsImage cid` or `IpfsBackground cid`, and Vault UI and Mini App audio must be packaged as reviewed local top-level audio assets.
- More than one `ReviewedFrame`, or external frames unless declared in `manifest.externalFrames` and rendered through `ReviewedFrame` with static string literal props that exactly match the declaration.
- Dynamic hosts/paths, relative, HTTP, credentialed, or undeclared `fetch(...)` targets. Use the documented FSI, taxed.fun, or [Binance token market data](sdk.md#binance-token-market-data) rules for encoded dynamic query values.
- Fixed contract targets outside `context.tokenAddress`, `context.vaultAddress`, `context.factoryAddress`, binding-scoped `tokenAddresses`/`vaultAddresses`, or `match.bindings[].externalContracts`.
- Arbitrary off-site navigation. Component-owned links should stay on the current chain explorer only; do not send users to other websites from a Vault package.
- Oracle config in `manifest.json`.
- Actions, media, fallback, id, owner, version, sdkVersion, or contracts in `manifest.json`.
- Undeclared hardcoded transaction target addresses in `Component.tsx`.
- Standard ERC20 ABI fragments in `VaultABI.ts`; use the SDK export unless the token has custom non-standard methods.
- Silent action removal when an action is unavailable. Show the panel with a clear disabled or unavailable state instead.
- Reimplementing token phase detection inside `Component.tsx`; use the host-provided `marketPhase`.
- Component-owned upload/pinning requests or fetching private token metadata inside `Component.tsx`; use runtime context values injected by the template preview host / production Flap host. An already-approved public data endpoint may return `bin.bnbstatic.com` image URLs for `BinanceImage`; other Vault-specific immutable media must use controlled `IpfsImage` (static or dynamic CID) or static-CID `IpfsBackground`.

### Vault-Specific Images

Use `context.tokenImageUrl`, `context.tokenName`, and `context.tokenSymbol` for host-owned token presentation. Outside the Binance logo exception below, use custom media only when it is Vault-specific, immutable, and already pinned outside the Vault UI package.

For individual stock/token logos returned by an approved data source, use `BinanceImage`. Static and API-returned dynamic `src` values are supported, and every runtime value is checked against the exact hostname. No `/images/web3-data/public/token/logos/` prefix is required:

```tsx
import { BinanceImage } from "@/src/ui";

<BinanceImage
  src={asset.logoUrl}
  alt={i18n.t("assets.logoAlt")}
  fallback={<span aria-hidden="true">{asset.symbol.slice(0, 2)}</span>}
  className="size-9 rounded-full object-cover"
/>
```

Do not replace it with raw `<img>`, CSS `url(...)`, or a generic remote-image wrapper. `http:`, credentials, alternate ports, subdomains such as `cdn.bin.bnbstatic.com`, and lookalike domains are rejected. Keep only the currently visible page or virtualized window mounted when the data set contains hundreds or thousands of logos.

For user-selected images or plain text, use `sdk.uploadImage(file)` or `sdk.uploadText(text)`. Both return `{ cid, uri, gatewayUrl }` for the uploaded file itself through the controlled Flap host; no token metadata extraction is required. See [Image and text uploads](media-upload.md) for limits, cancellation, errors, and host setup. Static decorative images must still be pinned before authoring and use static `IpfsImage` / `IpfsBackground` CIDs. The existing token-launch `create(file, meta)` API continues to return a metadata CID and is a separate flow.

When a user provides a known `imageCid`, render it through `IpfsImage` with a static string literal. For FSI, contract, or SDK upload results, pass the dynamic bare CID directly; do not convert it into a gateway URL:

```tsx
import { IpfsImage } from "@/src/ui";

<IpfsImage
  cid="bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq"
  alt={i18n.t("media.heroAlt")}
  className="aspect-[16/9] w-full rounded-md object-cover"
/>
```

Do not emit `imageUrl`, `<img src="https://.../ipfs/...">`, `ipfs://...`, CSS `url(...)`, or a metadata CID as the image input. Dynamic bare CID expressions are allowed and require review. If the upload flow returns a metadata CID, read it through `sdk.readIpfsText`, parse the expected JSON format, and extract the image CID and optional safe relative path first; Vault V2 tokenURI media should use `NftMetadataImage` instead. The Vault package must not implement its own upload or pinning flow; user-selected content may use the controlled SDK methods above.

For NFT previews with a known collection directory, keep the directory CID static and let the in-directory path depend on the NFT id:

```tsx
<IpfsImage
  cid="bafy...collection-directory-cid"
  path={`images/${tokenId.toString()}.png`}
  validationPath="images/1.png"
  alt={i18n.t("media.nftAlt")}
/>
```

`validationPath` must be a real static sample when `cid` is static and `path` is dynamic. A static `path` is validated directly and must not declare `validationPath`. Dynamic CID/path pairs are validated by the runtime and surfaced for review. Paths cannot contain traversal, schemes, query strings, hashes, encoded escapes, leading/trailing slashes, or empty segments. `IpfsBackground` remains static CID-only and does not accept `path`.

For a decorative full-area background, use `IpfsBackground` inside a positioned container instead of CSS `background-image`:

```tsx
import { IpfsBackground } from "@/src/ui";

<div className="relative overflow-hidden rounded-[18px]">
  <IpfsBackground cid="bafkreicllrojftwdwi7gukkpydxkimru55isnrngj5ggyuy2zbbqvmfyiq" overlayClassName="bg-black/45" />
  <div className="relative z-10">{/* Vault business UI */}</div>
</div>
```

`vault:check` validates every static `IpfsImage cid/path` or `IpfsBackground cid` syntactically. For a dynamic `path` below a static image CID, it requires a static `validationPath`; dynamic CID/path pairs use runtime validation and manual review. It does not probe every image over the network during source validation. If `media-policy/invalid-ipfs-image-cid` appears, pass a valid bare image/directory CID; dynamic image CIDs are validated by the runtime. If `media-policy/invalid-ipfs-image-path` appears, use a safe relative path and, for a static CID with dynamic path, add exactly one static validation sample. Package owners remain responsible for pinning readable image bytes.

For default Vault UI, risk status still controls visual order: if the image is a hero, preview, showcase, or other large visual block, place the required host-derived risk status before it. `manifest.mode: "mini-app"` skips only this risk-status tag requirement.

### Vault V2 NFT Metadata Images

Vault V2 image mode is resolved by the shared runtime and NFT contract, not by project-supplied image ABI or component-owned string concatenation:

```tsx
import { NftMetadataImage } from "@/src/ui";

<NftMetadataImage
  tokenId={tokenId}
  alt={i18n.t("media.nftAlt")}
  className="aspect-square w-full rounded-md object-cover"
/>
```

`NftMetadataImage` consumes the SDK provider internally, then calls `Vault.nft()` and `NFT.tokenURI(tokenId)` through runtime-owned minimal ABIs. It supports mode 0/1 `data:application/json` metadata and mode 2 final IPFS/HTTPS metadata URIs without exposing those URIs to component code. The host route `/api/runtime/nft-metadata` resolves external JSON/images, rejects private-network and credentialed targets, revalidates redirects, binds the HTTPS connection to a validated public DNS address, caps metadata at 512 KiB and images at 3,000,000 bytes, accepts only reviewed image MIME types, and rejects active/external SVG content. Pinata dedicated-gateway IPFS URLs are normalized to Pinata's public gateway by validated CID/path before fetching, so local DNS blocking of a developer gateway does not disable a valid IPFS asset. The component receives only a validated data image. Project `VaultABI.ts` remains necessary only for other Vault-specific business reads/writes used by the component.

Do not call `Vault.tokenURIFor`, derive URLs from `tokenURIBase`, or mount every token in a large collection at once. Use `ownedTokensOf(user)` only as the token-id source, then paginate or render the visible subset. A burn/sell flow must remove stale token ids and media after the transaction confirms because burned `tokenURI` reads can revert.

## Validation Loop

`vault:check` treats every TypeScript/TSX/JavaScript/JSX parse diagnostic as blocking. Fix `source-syntax/invalid-typescript` before E2E or packaging; the checker must never accept a partially recovered AST as buildable source.

All Vault commands are designed for Agent recovery. On failure, parse the JSON output:

- `ok: false`
- `code`
- `error`
- `fixHint`
- `agent.nextActions`

Do not retry the same command blindly. Apply `agent.nextActions` first, then rerun the failed command.

Run:

```bash
yarn vault:check {folder-name}
```

This command first fetches the official template ref and requires local `HEAD` to exactly match the latest `origin/main`; behind, ahead, or diverged branches fail with `template-freshness/behind`, `template-freshness/ahead`, or `template-freshness/diverged`. It then checks npm latest `@flapsdk/vault-runtime` against the local `package.json` version and verifies that the local git history contains the npm latest package's published `gitHead`. A stale checkout, for example local `0.1.0` when npm latest is `0.1.1`, fails with `template-freshness/npm-outdated`. A checkout with only the version string edited but not the source update fails with `template-freshness/npm-git-head-mismatch`.

The output is JSON and includes:

- `ok`
- `summary`
- `agent.verdict`
- `agent.nextActions`
- `issues`

If `summary.blocking` is greater than zero, fix those issues before doing anything else.
If `manual-review/action-stage-gating` appears, the component has a write path but does not reference `marketPhase` or `isActionAvailableForPhase`. This is blocking; add explicit stage gating and visible unavailable-state copy before packaging.
If `visual-policy/row-heavy-dashboard` appears, the component copied the old sample-dashboard shape. Rebuild it with the scaffold default surface / NiePan-style compact template: one primary business card, a small metric strip, one visible action panel, and lower runtime facts.
If `manifest-binding/mixed-binding-target` appears, one binding contains both `factoryAddress` and `vaultAddresses`. Choose one scope: factory-scoped UI uses `factoryAddress`; single-Vault UI omits `factoryAddress` and uses exactly one `vaultAddresses` entry.
If `manifest-binding/missing-test-token` appears, add the required package-proof token source. If `manifest-binding/invalid-test-token-suffix` appears, replace the offending `tokenAddresses` entry with a real deployed ERC20 token ending in `7777` or `8888`. This applies to factory bindings too; it is still not a production CA restriction.
If `manifest-binding/invalid-mini-app-binding`, `manifest-binding/invalid-mini-app-token`, or `manifest-binding/mixed-mini-app-token-suffixes` appears, use `manifest.mode: "mini-app"` only with token-scoped bindings that are all `7777` or all `8888`. Factory/Vault bindings, missing token addresses, and mixed suffixes are invalid.
If `mini-app-layout/missing-full-height-root` appears, add `min-h-[100vh]`, `min-h-screen`, `min-h-full`, or `h-full` to the outermost returned Mini App layout element.
If `media/invalid-mini-app-audio-asset` or `media/mini-app-audio-too-large` appears, keep audio files top-level, lowercase, with an allowed extension and within the size limits. These historical rule IDs apply to both ordinary Vault UI and Mini App. If `manual-review/mini-app-audio-asset` appears, keep it in `openItems` until Flap review approves source/license, play timing, controls, fallback, and mobile impact.
If `risk-status/missing-host-risk-state` appears, the default Vault UI component does not visibly render the current contract risk status from host Vault/TaxInfo context. Add `riskLevel` handling from `readTaxVaultHostContext(context.host)` and a prominent missing-risk warning before retrying. Token-scoped 7777 or 8888 Mini Apps use `manifest.mode: "mini-app"` and are exempt from this tag check.
If `risk-status/not-prominent-placement` appears, the component renders host risk status too low or after a large visual block. Move the risk badge, metric, or row within the first three visible Vault-specific business rows/blocks, before any preview, hero, banner, showcase, media, chart, or large visual block, before retrying.
If `risk-status/manual-low-risk-label` appears, the component renders `Low risk` / `低风险` copy without deriving it from host `riskLevel === 1`. Remove the manual label or move it into the explicit host-risk mapping branch before retrying.
If `contract-abi/human-readable-requires-parse-abi` appears, `VaultABI.ts` exports human-readable ABI signature strings without `parseAbi(...)`. Import `parseAbi` from `viem` and wrap the string array, or use full object ABI fragments.
If `contract-abi/multiple-outputs-require-tuple-read` appears, `Component.tsx` typed an ABI method with multiple return values as an object. Change the `readContract` generic to a tuple type and map indexes into the object state after the read.
If `contract-boundary/operator-method-exposed` appears, `Component.tsx` is trying to expose an operator/admin configuration method. Remove `setConfig`, `setSwapPath`, `setSplit`, or similar config setters from the Vault UI; ask the Vault contract to expose a user-facing view or public proxy action instead.

When changing the check script or Agent contract itself, also run:

```bash
yarn vault:check:selftest
```

That selftest creates temporary Vault fixtures and verifies the checker still blocks CA policy inside the UI manifest, missing manifest test tokens, non-`7777`/`8888` test tokens, mixed factory/Vault binding targets, malformed, zero, or reserved placeholder binding addresses, malformed or credentialed endpoint declarations, endpoint-prefix escapes, invalid or dynamic external frame usage, hidden host-relative/dynamic/credentialed fetches, clipboard access and computed copy bypasses, CommonJS `require(...)`, symlinks, browser-global escapes, unsafe `window.open`, document overwrite APIs, eval-like execution, direct wallet-provider/signing bypasses, browser storage/navigation/worker/permission APIs, SDK-like package imports, phishing-sensitive external navigation, disallowed contract targets, operator/admin config methods in `Component.tsx`, IPFS-style non-image resources, raw remote images, invalid `BinanceImage` hosts/props, full gateway image URLs, invalid `IpfsImage` / `IpfsBackground` CIDs, invalid folder names, raw human-readable ABI string arrays without `parseAbi(...)`, object-typed reads for multi-output ABI methods, and standard ERC20 ABI fragments in `VaultABI.ts`.

When it passes:

```bash
yarn vault:e2e {folder-name}
yarn vault:package {folder-name}
yarn vault:verify-package dist/{folder-name}.zip
```

The package command prints:

- `sourcePackagePath`
- `sourcePackageAbsolutePath`
- `packageMarkerFile`
- `packageKind`
- `runtimePackageGitHead`
- `sha256`
- `bytes`

`vault:e2e` writes `dist/e2e/{folder-name}/qa-report.json` and must cover PC / iPad / H5 for `default`, `internal-market`, `dex-listed`, and wrong-network states. This v2 gate is deterministic Playwright DOM/layout/state checking and must not depend on AI image judgment. Before browser checks, the runner verifies `/api/runtime/e2e-source` and records preview-source attestation proving that the preview server serves the same `Component.tsx`; stale or unrelated base URLs are rejected. The E2E proof must use a real deployed `7777`/`8888`-suffix test token declared in manifest `match.bindings[].tokenAddresses`; supported proof chains are BNB mainnet `56`, BNB Testnet `97`, Robinhood mainnet `4663`, and Robinhood Testnet `46630`. Local `--token 0x...` overrides are only for developer self-test and do not satisfy `vault:check` or Workbench intake.
First-time local machines, especially Windows machines, may need `yarn playwright install chromium` before Chromium can launch. If the browser is missing, `vault:e2e` must emit the JSON code `vault-e2e/playwright-browser-missing` with that fix hint. GitHub Actions uses `npx playwright install --with-deps chromium`.
Submit only the zip produced by this command. The zip contains format-version `6` `flap-vault-package.json`, E2E report v2, the packaged capability profile contract, and matching `e2e` summary fields. It records recursive required source/asset hashes, optional reviewed audio hashes, E2E proof hashes, plus npm latest `@flapsdk/vault-runtime` `gitHead` provenance. Workbench may read legacy format 5 only without `capabilities` and should reject hand-made zips without this marker, proof, profile contract, or matching hashes.
The package command's first step fetches the official template ref. If local `HEAD` is only behind `origin/main`, it automatically fast-forwards and then launches the latest package script while preserving non-conflicting local Vault work. Conflicting local changes and ahead/diverged checkouts stop with machine-readable freshness errors; local work is never discarded. The package script then runs the full git/npm freshness gate and rejects missing, failed, or stale E2E proof.
The verify command checks the same source package from the Workbench side: marker, current template/runtime provenance, current manifest schema, exact file list, metadata, E2E proof, and SHA-256 hashes. If it fails, read the JSON `code`, `fixHint`, and `agent.nextActions`, then regenerate the package instead of editing the zip by hand. `--self-contained` is only for historical package forensics and is not a handoff pass.
Do not describe a future write-UI tx hash as a strong local-origin proof. A local wallet trace or tx hash can prove a real transaction and target, but only a platform-controlled Playwright + wallet runner can strongly prove the UI path by replaying it in a trusted environment.

If you changed shared runtime surfaces such as `src/sdk/*`, `src/ui/*`, the runtime proxy, or the host-runtime package boundary, also run:

```bash
yarn runtime:package
yarn runtime:verify-package
```

That proves the shared runtime surface is still packable for Workbench / host reuse and that the generated `runtime-contract.json` stays in sync.
`yarn build` and `yarn runtime:package` also run the same exact-`origin/main` git freshness gate and npm latest version gate before producing local build outputs.

Before merge, validate the actual npm archive from the feature branch with the protected canary path:

```bash
yarn runtime:pack:canary
yarn runtime:test:canary dist/npm/<generated-package>.tgz --consumer /absolute/path/to/flap-artifact-workbench --script typecheck --script lint --script build
yarn runtime:test:canary dist/npm/<generated-package>.tgz --consumer /absolute/path/to/beta-multichain --script test --script lint --script build
```

`runtime:pack:canary` requires a clean committed worktree. It deliberately bypasses only the exact-`origin/main` release gate, changes the package version to a commit-bound `-canary.<gitHead>` prerelease, sets `private: true`, removes public publish configuration, verifies the package, and writes a SHA-256-addressed handoff result for the generated `.tgz`. It does not publish npm and is not release evidence. `runtime:test:canary` validates installation of that exact tarball in an isolated temporary directory, swaps only the consumer's installed runtime for the requested checks, and restores it afterward; it does not edit `package.json` or `yarn.lock`. After merge and the required version bump, rerun the release commands above from official `main` before publishing.

## Preview Loop

Start local preview:

```bash
yarn dev
```

Open:

```plain text
http://localhost:3000/{folder-name}
```

If this route returns 404, run `yarn vault:check {folder-name}`. A missing local preview registration is reported as `preview-registration/missing-vault-module`; fix it with `yarn vault:register {folder-name}`.

Use URL params when real runtime addresses are needed:

```plain text
http://localhost:3000/{folder-name}?chainId=56&vaultAddress=0x...&tokenAddress=0x...
```

Preview/runtime binding resolution is conservative. Prefer an exact `chainId + factoryAddress` match for factory-scoped UI, or `chainId + vaultAddress` plus optional `tokenAddress` for the core no-factory path. Manifest-provided no-factory token mappings can also match by `chainId + tokenAddress`. A partial hint such as `chainId` alone is only used when it resolves to one unambiguous binding. The first manifest binding is only a local-preview default when the route provides no runtime hints at all. When the preview host can read live token/Vault factory or Vault data from chain, the active runtime target must match `manifest.match.bindings`.

For real action-gating QA, first use a supported `chainId + tokenAddress` so the preview host reads the live Portal status and host context for that token. Use the right-side "Token phase self-test" panel only when you intentionally want to override that host context for isolated UI checks. In that panel, `Real` restores the live host phase, while `Internal` and `Listing` are explicit local overrides. `unknown` can still appear in runtime readout when host data is unavailable, but it is not a primary phase tab.

Token image/name/symbol are host-owned preview values. When the preview URL has a token address, the shell first asks the same-origin `/api/runtime/token-presentation` route for host presentation data, then falls back to ERC20 `symbol()` / `name()` from chain, and reads real host lifecycle/tax context on supported preview chains. `/logo.png` is now reserved for the neutral preview fixture only. This lets developers verify token media rendering and stage-gated behavior without adding private fetches to the Vault component.

The same preview host API is addressable by URL:

```plain text
http://localhost:3000/{folder-name}?tokenAddress=0x...&vaultAddress=0x...&factoryAddress=0x...&marketPhase=internal-market
http://localhost:3000/{folder-name}?tokenAddress=0x...&vaultAddress=0x...&factoryAddress=0x...&marketPhase=dex-listed
```

`marketPhase` is preferred for preview. Low-level `status=1` and `status=2` remain available when testing raw Portal status behavior.

If you need taxinfo/feeinfo host surfaces in preview, `taxInfo=1` plus a valid `tokenAddress` seeds an existing-token preview context only when real chain host data is unavailable or when you intentionally want fixture behavior. Add `marketPhase=internal-market` or `marketPhase=dex-listed` when the exact stage matters.

Built-in reference packages:

- `example`: reward/oracle pattern with approve, simulate, write, claim, and refetch.
- `dex-listed-example`: listed-only stage gate with visible disabled state before listing and approve -> write after `marketPhase=dex-listed`.
- `action-gallery-example`: richer action gallery showing internal-market, DEX-listed, both-stage, and read-only controls in one previewable Vault.
- `community-buyback-example`: Community Approved Buyback workflow example on BNB. Its manifest currently binds to the same shared neutral preview fixture factory/token as the other workflow examples.
- `flapixel-example`: FLAPixel NFT example on BNB with its own distinct reviewed binding.

Built-in examples use real `7777`/`8888`-suffix BNB token/factory bindings for package proof. `example`, `dex-listed-example`, `action-gallery-example`, and `community-buyback-example` currently share the neutral preview fixture binding and are workflow fixtures; `flapixel-example` uses a distinct reviewed host/runtime binding. Do not treat any example as a factory, token, Vault, or project endorsement. For local testing with a different reviewed Store factory or fixed Vault, pass real runtime values through URL params instead of committing additional addresses into a public template fixture.

Token image preview is also addressable by URL. `tokenImageUrl` is the direct override when a local preview needs a different mocked image:

```plain text
http://localhost:3000/{folder-name}?tokenAddress=0x...&tokenImageUrl=/logo.png
```

The manifest panel on the preview page is only a review aid. It is not part of the packaged Vault UI.
The same boundary applies to the shell header and frame around the Vault body. The packaged Vault source should contain only the business UI that renders below the shell-owned frame.

## Done Criteria

A generated Vault UI is done only when:

- `yarn vault:check {folder-name}` reports zero blocking issues.
- The local template package version is at least npm latest `@flapsdk/vault-runtime`.
- `manifest.artifactId` exists, matches `vaultui_<folder-name>_<ULID>`, and is unique in this repo.
- The manifest includes at least one valid real deployed `7777`/`8888`-suffix `match.bindings[].tokenAddresses` entry for Workbench/E2E test coverage.
- `yarn vault:e2e {folder-name}` succeeds and writes a current `dist/e2e/{folder-name}/qa-report.json`.
- `yarn vault:package {folder-name}` succeeds and prints the package path.
- `yarn vault:verify-package dist/{folder-name}.zip` succeeds.
- The zip contains the script-generated `flap-vault-package.json` marker, `qa/e2e-report.json`, and matching `e2e` summary metadata.
- The folder name is registered and previewable at `/{folder-name}`.
- All user-facing copy used by `Component.tsx` exists in every locale declared by `manifest.i18n`; `Component.tsx` itself does not hardcode locale text, countdown units, preview fallback names, labels, notices, or button text.
- The component uses runtime context addresses for reads and writes.
- Stage-gated actions were previewed with both `marketPhase=internal-market` and `marketPhase=dex-listed`, and unavailable buttons remain visible with clear copy.
- Default Vault UI shows current contract risk status from host `riskLevel`, and the missing-risk state shows a prominent warning/danger message. `manifest.mode: "mini-app"` is the only exception.
- Default Vault UI host risk status appears within the first three visible Vault-specific business rows/blocks and before any preview, hero, banner, showcase, media, chart, or large visual block.
- Default Vault UI has no `Low risk` / `低风险` label or reassuring low-risk copy unless it is selected from the host-derived `riskLevel === 1` branch.
- Any write-capable flow was also previewed in a wrong-network state, and the component rendered a clear switch-network path instead of attempting the write.

## Done Report

After `vault:verify-package` succeeds, produce a structured handoff summary for the user. The required fields are defined in `agent-contract.json` under `doneReport`. Include at minimum:

- `folderName` and `artifactId`
- `sourcePackagePath` and `sha256` from `vault:package` output
- `e2eReportPath`, `chainId`, `tokenAddress`, viewport count, phase list, and layout blocking count from `vault:e2e`
- `checkSummary` blocking and warning counts
- `previewUrl` (`http://localhost:3000/{folder-name}`)
- `actionAvailabilityStage` and `selectedPatterns`
- `locales` validated by `vault:check`
- `openItems` — any oracle IDs pending Flap provisioning, endpoint declarations pending Flap review, or unresolved assumptions

Use this Markdown shape so handoffs stay comparable across agents:

```plain text
Summary
folderName: ...
artifactId: ...
actionAvailabilityStage: ...
selectedPatterns: ...
locales: ...

Package
sourcePackagePath: ...
sha256: ...

Validation
vault:check: blocking=0 warning=N info=N
vault:verify-package: passed

Preview
previewUrl: http://localhost:3000/{folder-name}
phase checks: internal-market ..., dex-listed ...
wrong-network check: ...

Open Items
- none
```

Build `openItems` from the final `vault:check` output and the work you actually skipped or could not prove. Include every `manual-review/oracle-usage` oracle id, every `manual-review/external-endpoint` endpoint URL, missing ABI/preview address assumptions, skipped phase or wrong-network preview, endpoint approval, oracle provisioning, registry binding, and runtime publish approval. If there are no open items, write `none`; do not omit the section.

## Reviewed NFT account withdrawal

See [reviewed NFT account withdrawal](./nft-account-withdrawal.md) for the restricted NULL profile and host approval rules.

## Reviewed dynamic targets

Use [resolvedContracts v1](resolved-contracts.md) for approved factory-owned dynamic modules. Use the dedicated SDK profile for its restricted NULL withdrawal guarantees. A manifest-declared `execute` signature may instead use a genuine reviewed resolved handle; review nested targets/calldata and contract-enforced permissions explicitly. Use genuine handles from `await sdk.resolveContract`, declare exact allowed signatures and fixed checks, and have the host review the artifact and upgrade authority. Raw derived-write warnings must be resolved before production strict rollout. VaultRuntimeProvider belongs to the host entrypoint only.

### FSI query exception

The platform query allowlist contains `https://fsi.taxed.fun/fsi/v1`, the legacy mainnet `https://bsc-debug.butterfly.army/fsi/v1`, and BSC Testnet `https://bsc-testnet-debug.butterfly.army/fsi/v1` (each exact HTTPS origin and `/fsi/v1` or its child paths). Declare the root prefix you intend to use in `manifest.endpoints`, as a string or array, for human review. `sdk.readFsi(relativePath, params)` uses the declared host. If multiple FSI roots are declared, selection follows `fsi.taxed.fun`, then `bsc-debug.butterfly.army`, then `bsc-testnet-debug.butterfly.army`, regardless of array order. Selection does not depend on `chainId`; testnet packages should declare only the testnet FSI root. Failed requests never fall back to another host. Every direct FSI `fetch` (static or templated) must declare literal `method: "GET"`, `credentials: "omit"`, `redirect: "error"` and `referrerPolicy: "no-referrer"` options without spreads or overrides; optional `cache: "no-store"` is allowed. Fixed-path templates may interpolate only query values wrapped in the global `encodeURIComponent(value)` after a literal `?`. Use `sdk.readFsi(relativePath, params)` for dynamic paths and parameter objects. Raw and encoded dot segments and encoded separators are rejected before URL normalization. Other origins and paths retain the static-fetch policy unless covered by the separate taxed.fun subdomain exception below. This FSI exception does not authorize images, navigation, frames, `/fsi/versions`, or emitter-specific manifest fields. Review output retains dynamic path/query expressions.
See [SDK FSI queries](sdk.md) for usage and runtime rollout requirements.

### taxed.fun subdomain query exception

All HTTPS `taxed.fun` subdomains, including multi-level subdomains, support fixed-host/path native `fetch` with encoded dynamic query values. Declare the concrete origin/path without a fixed query in `manifest.endpoints` for dynamic requests. Use the global `encodeURIComponent` for every query interpolation. Static and templated requests require literal GET/omit/error options and `referrerPolicy: "no-referrer"` by default. Root `taxed.fun`, lookalike hosts, dynamic hosts/paths/keys, credentials, alternate ports, fragments and path traversal are outside this exception. Do not reassign the global encoder in any artifact source module. Keep endpoint review warnings; media/navigation/frame permissions and `sdk.readFsi` routing are unchanged. Deploy matching template and Workbench checkers. See [taxed.fun queries](taxed-endpoints.md).

Only requests to the literal `https://quotes.taxed.fun/v2/curve-signature` may also use `referrerPolicy: "origin"`. Match the URL exactly before the query string. Explicit ports, subpaths, escapes and dot segments do not qualify. Query restrictions and the ban on custom headers still apply. Passing validation does not guarantee approval or service availability.

### Controlled dynamic IPFS content

The `0.1.37` source adds controlled dynamic IPFS content. Upgrade both Workbench
and the main host to the published runtime, including the matching Workbench
checker policy, before accepting components that use it. `0.1.36` lacks the text
API/component. See [release and upgrade notes](releases/0.1.37.md).

`IpfsImage` accepts static or dynamic bare image/directory CIDs. Use
`sdk.readIpfsText(cid, path?)` for UTF-8 text or JSON and `IpfsText cid={cid}` for
escaped plain-text display. Dynamic CID sources and text reads require human
review. Runtime owns gateways and validates every CID/path; raw URLs, caller
gateways and HTML injection remain blocked. `IpfsBackground` stays static
CID-only. See [dynamic IPFS content](ipfs-content.md).


## Routing test source packages

For a Workbench explicitly pinned to the published routing beta, standalone Apps may use `FLAP_TEMPLATE_CHANNEL=routing yarn app:*`; read [the dedicated workflow](mini-app-routing-source-packages.md). Default main/latest and Runtime release gates are unchanged. Preserve exact published provenance and protected inputs; never hand-edit ZIP metadata.
