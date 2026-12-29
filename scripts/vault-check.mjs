#!/usr/bin/env node
import { checkResolvedContractDeclarations, checkResolvedContractSource, collectResolvedContractReview, collectResolvedHandles } from "./resolved-contract-policy.mjs";
import { dynamicFsiQueryPrefix, collectFsiReadIssues, fsiFetchSafetyIssue, isFsiFetchTarget } from "./fsi-endpoint-policy.mjs";
import { binanceFetchSafetyIssue, collectBinanceReadIssues, dynamicBinanceQueryPrefix, isBinanceFetchTarget } from "./binance-endpoint-policy.mjs";
import { collectDeclaredFetchUrls, isDeclaredUrl, normalizeManifestEndpoints, parseUrl } from "./endpoint-declarations.mjs";
import { dynamicTaxedQueryPrefix, taxedFetchSafetyIssue, isTaxedFetchTarget, queryFreeDeclarations, collectQueryEncoderMutationIssues } from "./taxed-endpoint-policy.mjs";
import { collectIpfsContentIssues } from "./ipfs-content-policy.mjs";
import { collectMiniAppRoutingIssues } from "./mini-app-routing-policy.mjs";
import { collectCardImageMediaUsage } from "./card-image-media-policy.mjs";
import { collectCopyTextSourceRanges, collectDataPropertySchemeOffsets, collectReviewedAgentInstructionRanges, isCopyTextDataProperty, isReviewedAgentRpcUrl } from "./copy-text-source-policy.mjs";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import ts from "typescript";
import { checkStandaloneWalletManifest, checkStandaloneWalletSource } from "./standalone-wallet-policy.mjs";
import { isStandaloneTarget } from "./template-release-channel.mjs";
import { isStandaloneApp } from "./standalone-app.mjs";

import { checkNftAccountDeclarations, checkNftAccountSource, collectNftAccountReview } from "./nft-account-policy.mjs";
import { assertTemplateFresh } from "./check-template-fresh.mjs";
import {
  MINI_APP_AUDIO_ASSET_EXTENSIONS,
  MINI_APP_AUDIO_MAX_BYTES,
  MINI_APP_AUDIO_TOTAL_MAX_BYTES,
  isMiniAppAudioAssetName,
} from "./e2e-report-utils.mjs";
import { collectManifestErc20TokenIssues, hasRequiredTestTokenSuffix, REQUIRED_TEST_TOKEN_SUFFIX } from "./erc20-token-validation.mjs";
import {
  THREE_R3F_PROFILE_ID,
  capabilityFileExtensions,
  isCapabilityImportAllowed,
  isThreeR3FArtifact,
  isThreeR3FMiniApp,
  isThreeR3FVaultUI,
  loadMiniAppCapabilityConfig,
  manifestCapabilityIds,
  threeR3FProfile,
} from "./mini-app-capabilities.mjs";

const ROOT = process.env.VAULT_CHECK_ROOT ? path.resolve(process.env.VAULT_CHECK_ROOT) : process.cwd();
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const RESERVED_PLACEHOLDER_ADDRESSES = new Map([
  ["0x1000000000000000000000000000000000000001", "template factory placeholder"],
  ["0x2000000000000000000000000000000000000002", "template token placeholder"],
  ["0x2000000000000000000000000000000000000005", "template token placeholder"],
]);
const FOLDER_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FOLDER_NAME_MIN_LENGTH = 3;
const FOLDER_NAME_MAX_LENGTH = 64;
const ARTIFACT_ID_RE = /^vaultui_([a-z0-9]+(?:-[a-z0-9]+)*)_([0-9A-HJKMNPQRSTVWXYZ]{26})$/;
const FORBIDDEN_NAMES = new Set(["node_modules", ".git", ".vercel", ".env", ".env.local", "package-lock.json", "pnpm-lock.yaml"]);
const REQUIRED_FILES = ["Component.tsx", "manifest.json", "VaultABI.ts", "i18n.json"];
const OPTIONAL_SURFACE_FILES = ["LaunchConfig.tsx"];
const ALLOWED_VAULT_FILES = new Set([...REQUIRED_FILES, ...OPTIONAL_SURFACE_FILES]);
const ALLOWED_RELATIVE_IMPORTS = new Set(["./VaultABI", "./LaunchConfig"]);
const ALLOWED_MANIFEST_KEYS = new Set(["artifactId", "name", "displayTitle", "match", "i18n", "mode", "layout", "endpoints", "externalFrames", "capabilities", "surfaces", "schemaVersion", "appModel", "slug", "walletChains", "walletContracts", "localVaultActions"]);
const LOCAL_VAULT_ACTION_KINDS = new Set(["shield", "exit", "draw", "settle", "claim", "redraw"]);
const ALLOWED_MATCH_KEYS = new Set(["bindings"]);
const ALLOWED_BINDING_ENTRY_KEYS = new Set(["chainId", "factoryAddress", "vaultAddresses", "tokenAddresses", "externalContracts", "nftAccountWithdrawals", "resolvedContracts"]);
const FULLSCREEN_LAYOUT = "fullscreen";
const MINI_APP_MODE = "mini-app";
const MINI_APP_TOKEN_SUFFIXES = ["7777", "8888"];
const ARTIFACT_SURFACES = new Set(["vault-ui", "launch-config"]);
const LAUNCH_CONFIG_SURFACE = "launch-config";
const VAULT_UI_3D_TOKEN_SUFFIX = "7777";
const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
const LATIN_RE = /[A-Za-z]/u;
const MINI_APP_FULL_HEIGHT_CLASS_RE = /(?:^|[\s"'`{])(?:min-h-(?:screen|dvh|svh|lvh|full|\[100(?:vh|dvh|svh|lvh|%)\])|h-(?:screen|dvh|svh|lvh|full|\[100(?:vh|dvh|svh|lvh|%)\]))(?=$|[\s"'`}])/;
const MINI_APP_FULL_HEIGHT_STYLE_RE = /\b(?:minHeight|height)\s*:\s*["'`](?:100vh|100dvh|100svh|100lvh|100%)["'`]/;
const FRAME_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRAME_ID_MIN_LENGTH = 3;
const FRAME_ID_MAX_LENGTH = 64;
const MAX_REVIEWED_FRAMES_PER_VAULT = 1;
const FRAME_PROVIDER_POLICIES = {
  tradingview: {
    label: "TradingView",
    origins: new Set(["https://www.tradingview.com", "https://s.tradingview.com"]),
  },
  dexscreener: {
    label: "DexScreener",
    origins: new Set(["https://dexscreener.com"]),
  },
  "coingecko-terminal": {
    label: "CoinGecko Terminal",
    origins: new Set(["https://www.geckoterminal.com"]),
  },
};
const STANDARD_ERC20_METHODS = ["balanceOf", "allowance", "approve", "decimals", "symbol", "transfer", "transferFrom"];
const TX_BUTTON_STATES = new Set(["idle", "validating", "approving", "approval_confirming", "simulating", "writing", "confirming", "success", "failed"]);
const TX_BUTTON_STATE_LIST = [...TX_BUTTON_STATES].join(", ");
const ALLOWED_IMPORTS = [
  "react",
  "viem",
  "decimal.js",
  "lucide-react",
  "@/src/sdk",
  "@/src/ui",
];
const SHARED_RUNTIME_IMPORTS = new Set(["@/src/sdk", "@/src/ui"]);
const FORBIDDEN_IMPORTS = [
  "wagmi",
  "@wagmi/core",
  "@rainbow-me/rainbowkit",
  "ethers",
  "axios",
  "next/image",
  "next/script",
  "framer-motion",
  "recharts",
  "viem/accounts",
];
const APPROVED_EXPLORER_ORIGINS = new Set([
  "https://bscscan.com",
  "https://testnet.bscscan.com",
  "https://robinhoodchain.blockscout.com",
  "https://explorer.testnet.chain.robinhood.com",
]);
// Registrable domains allowed as user-facing external links (href / window.open /
// URL literals), but NOT as fetch/data endpoints. Matches the apex and any
// subdomain over HTTPS without credentials. x.com covers the official Flap/X (Twitter) links.
const APPROVED_EXTERNAL_LINK_HOST_SUFFIXES = ["x.com"];
const BINANCE_IMAGE_HOSTNAME = "bin.bnbstatic.com";
const DEFAULT_ALLOWED_URL_PREFIXES = [];
const APPROVED_CONTRACT_LABEL_RE = /\b(?:vault|token|nft)\b/i;
const APPROVED_CONTRACT_ADDRESS_KEYWORD_RE =
  /(paymenttoken|quotetoken|dividendtoken|rewardtoken|staketoken|taxtoken|targettoken|targetasset|approvedbuybacktoken|proposedtoken|nftaddress|nft|lptoken|assettoken|underlyingtoken|buybacktoken|feevaultaddress|feevault|wrappednativetoken|wrappednative|nativetoken|basetoken)/i;
const FORBIDDEN_CONTRACT_ADDRESS_KEYWORD_RE = /(router|bridge|oracle|aggregator|pair|amm|treasury|governor)/i;
const CONTRACT_INTERACTION_METHODS = ["readContract", "simulateContract", "writeContract", "getContractEvents", "watchContractEvent", "createContractEventFilter", "getLogs", "estimateContractGas"];
const CONTRACT_LABEL_REQUIRED_METHODS = new Set(["readContract", "simulateContract", "writeContract"]);
const FORBIDDEN_UI_OPERATOR_FUNCTION_NAMES = new Set(["setConfig", "setSwapPath", "setSplit"]);
const CONTRACT_INTERACTION_METHOD_RE = new RegExp(`^(?:${CONTRACT_INTERACTION_METHODS.join("|")})\\b`, "u");
const RUNTIME_ORACLE_REGISTRY_ENV = "FLAP_RUNTIME_ORACLE_REGISTRY";
const ORACLE_ID_RE = /^[a-zA-Z0-9._:-]{1,96}$/;
const BUILTIN_RUNTIME_ORACLE_PROVISIONS = new Map([
  [
    "example-reward-oracle",
    {
      source: "built-in",
      endpoints: [],
      allowedParams: [],
      fixedParams: {},
    },
  ],
  [
    "bnb-usd-price",
    {
      source: "built-in",
      endpoints: ["https://api.binance.com/api/v3/avgPrice?symbol=BNBUSDT"],
      allowedParams: [],
      fixedParams: {},
    },
  ],
  [
    "v2-pool-reserves",
    {
      source: "built-in",
      endpoints: ["https://oracle.taxed.fun/v2-pool-reserves", "https://oracle-testnet.taxed.fun/v2-pool-reserves"],
      allowedParams: ["pool"],
      fixedParams: {},
    },
  ],
  [
    "x-verifier",
    {
      source: "built-in",
      endpoints: ["https://x-verifier.taxvault.info/submit"],
      allowedParams: ["tax_token", "tweet_id"],
      fixedParams: {},
    },
  ],
]);
const RISK_STATUS_DISPLAY_RE = /<(?:StatusBadge|DetailTile|Metric|DataRow|InfoRow)\b(?=[^>]*\b(?:riskLabel|riskLevel|riskTone)\b)|<StatusBadge\b[^>]*>\s*{?\s*(?:riskLabel|riskLevel|riskTone)\b/;
const RISK_STATUS_TOP_OFFSET_LIMIT = 1400;
const RISK_STATUS_MAX_BUSINESS_ROWS_BEFORE = 2;
const RISK_STATUS_PRECEDING_BUSINESS_ROW_RE = /<(?:StatusBadge|DetailTile|Metric|DataRow|InfoRow|TxButton)\b/g;
const RISK_STATUS_PRECEDING_LARGE_VISUAL_RE = /<(?:img|video|canvas)\b|<(?:VideoSessionPlayer|BinanceImage|CardImage|ReviewedFrame|IpfsImage|IpfsBackground|NftMetadataImage)\b|<[A-Z][A-Za-z0-9]*(?:Preview|Hero|Banner|Showcase|Media|Visual|Artwork|Illustration|Gallery)\b/;
const VISUAL_REFERENCE_EXAMPLE_FOLDERS = new Set([
  "example",
  "dex-listed-example",
  "action-gallery-example",
  "community-buyback-example",
  "flapixel-example",
]);
const VISUAL_BUSINESS_TILE_RE = /<(?:Metric|DetailTile|DataRow)\b/g;
const VISUAL_CARD_RE = /<Card\b/g;
const VISUAL_ACTION_RE = /<(?:TxButton|Button)\b/g;
const ALLOWED_BROWSER_GLOBAL_MEMBERS = new Map([
  ["window", new Set(["setTimeout", "clearTimeout", "setInterval", "clearInterval", "open"])],
]);
const CJK_VISIBLE_COPY_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;

const BLOCKING = "blocking";
const WARNING = "warning";
const INFO = "info";
const TYPE_BINDING_KEYS = new Set(["vault" + "Type", "vault" + "Types"]);
const UNSAFE_RESOURCE_SCHEMES = ["ipfs://", "ar://", "data:", "javascript:"];
const ALLOWED_INLINE_SVG_TAGS = new Set([
  "svg",
  "g",
  "defs",
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
  "linearGradient",
  "radialGradient",
  "stop",
  "clipPath",
  "mask",
  "title",
  "desc",
]);
const INLINE_SVG_LOCAL_REF_RE = /^#[A-Za-z0-9_.:-]+$/;

const FIX_HINTS = {
  "manifest-schema/invalid-local-vault-actions": "List unique reviewed Vault action kinds in localVaultActions. Use this declaration only in ordinary Vault UI manifests.",
  "security/undeclared-local-vault-action": "Declare the required action kinds in manifest.localVaultActions and obtain Flap host approval for the deployment.",
  "security/local-vault-proof-preview-only": "Use the host-mediated executeLocalVaultAction() entry point declared for this Vault UI.",
  "manual-review/local-vault-actions": "Review the requested action kinds, artifact, and precise deployment before granting the Flap host capability.",
  "nft-account/invalid-declaration": "Declare only policyId and the supported profile on a factory binding.",
  "nft-account/host-only-provider": "Use named component-facing SDK APIs; never construct a runtime provider inside an artifact.",
  "nft-account/use-restricted-entry": "Use a genuine resolved handle with an explicitly declared, human-reviewed execute signature, or sdk.withdrawNftAccount for restricted NULL withdrawal.",
  "manual-review/nft-account-withdrawal": "Review deployment pins and upgrade authority; declaration does not grant host authorization.",
  "cli/missing-folder-name": "Run yarn vault:check <folder-name> with a registered Vault folder name.",
  "cli/missing-slug": "Run yarn vault:check <slug> with a registered Vault slug.",
  "cli/invalid-folder-name": "Use a 3-64 character lowercase kebab-case folder name, for example my-vault.",
  "package-structure/missing-vault-dir": "Create the package with yarn vault:scaffold <folder-name> --chain 97 --factory 0xTestnetFactory --token 0xReal7777TestToken --chain 56 --factory 0xMainnetFactory or yarn vault:scaffold <folder-name> --chain 56 --vault 0x... --token 0x..., or add src/vaults/<folder-name>.",
  "package-structure/missing-required-file": "Keep Component.tsx, manifest.json, VaultABI.ts, and i18n.json in the Vault folder. Vault UI and Mini App may additionally include reviewed top-level audio assets.",
  "package-structure/disallowed-vault-file": "Move helpers, nested components, docs, sample data, and non-audio assets outside src/vaults/<folder-name> or inline small code in Component.tsx. Vault UI and Mini App may include only reviewed top-level audio files.",
  "preview-registration/missing-vault-module": "Register the folder name in src/vaults/index.ts with loadComponent, loadManifest, and loadI18n entries.",
  "forbidden-files/disallowed-entry": "Remove environment, dependency, git, or build output files from the Vault package.",
  "forbidden-files/symlink": "Replace symlinks with real files inside the Vault package. Symlinks are not allowed.",
  "source-syntax/invalid-typescript": "Fix the reported TypeScript/TSX syntax error before running vault:check, vault:e2e, or vault:package again.",
  "manifest-schema/invalid-json": "Fix JSON syntax in manifest.json.",
  "manifest-schema/disallowed-field": "Remove internal runtime fields. Developer manifest fields are artifactId, name, displayTitle for Mini App only, match, i18n, optional mode, layout, endpoints, and optional reviewed externalFrames. chain IDs are declared inside match.bindings entries.",
  "manifest-schema/invalid-mode": 'Remove manifest.mode for the default Vault UI, or set it exactly to "mini-app" for a token-scoped 7777 or 8888 Mini App with match.bindings[].tokenAddresses.',
  "manifest-schema/invalid-layout": "Remove manifest.layout, or set it exactly to fullscreen when Flap explicitly asks for a full-screen Vault body.",
  "manifest-schema/missing-field": "Add the required manifest field.",
  "manifest-schema/invalid-artifact-id": "Use artifactId format vaultui_<folder-name>_<26-char ULID>, for example vaultui_my-vault_01HZY7J4S9D0W5XJ8H2Q3K4M5N.",
  "manifest-schema/artifact-id-folder-name-mismatch": "Make the artifactId folder-name segment match the src/vaults/<folder-name> folder name.",
  "manifest-schema/duplicate-artifact-id": "Generate a new artifactId; each Vault package in the repo must have a unique artifactId.",
  "manifest-schema/invalid-name": "Set manifest.name to a human-readable string with at least two characters.",
  "manifest-schema/display-title-mini-app-only": "Use manifest.displayTitle only for Mini App artifacts, or remove it from the default Vault UI manifest.",
  "manifest-schema/mini-app-display-title-requires-bilingual": 'Set Mini App manifest.displayTitle to separate Chinese and English values, for example {"zh":"蝴蝶农场","en":"Butterfly Farm"}.',
  "manifest-schema/invalid-match": "Set manifest.match to an object with bindings (array of factory-scoped, single-Vault, or token-scoped binding entries).",
  "manifest-schema/disallowed-match-field": "Keep match limited to bindings. Use match.bindings[].tokenAddresses for test tokens or no-factory token-scoped bindings only; production CA restriction belongs in Workbench/registry configuration.",
  "manifest-binding/missing-bindings": "Add match.bindings as a non-empty array. Each entry needs chainId plus a non-zero factoryAddress, exactly one vaultAddresses entry, or one or more tokenAddresses.",
  "manifest-binding/missing-binding-target": "Add a non-zero factoryAddress, exactly one vaultAddresses entry, or one or more tokenAddresses to this binding.",
  "manifest-binding/duplicate-binding": "Remove duplicate match.bindings entries with the same runtime target. Merge any binding-scoped reference lists into one entry.",
  "manifest-binding/invalid-binding-entry": "Each match.bindings entry must be an object with chainId plus factoryAddress, vaultAddresses, or tokenAddresses.",
  "manifest-binding/disallowed-binding-field": "Binding entries may only contain chainId, factoryAddress, optional vaultAddresses, optional tokenAddresses, and optional externalContracts.",
  "manifest-binding/invalid-chain-id": "chainId must be a positive integer, for example 56 for BNB Chain or 97 for BNB Testnet.",
  "manifest-binding/invalid-address": "Use a full 20-byte EVM address matching 0x plus 40 hex characters.",
  "manifest-binding/placeholder-address": "Replace the template placeholder with a real deployment address. If the factory or Vault is not deployed yet, leave the package unpublished and do not use a placeholder binding.",
  "manifest-binding/zero-factory-address": "Omit factoryAddress for no-factory mode, or use the real deployed non-zero factory contract address for factory mode.",
  "manifest-binding/mixed-binding-target": "Use factoryAddress for a factory-scoped UI, or omit factoryAddress for Vault/token-scoped no-factory UI.",
  "manifest-binding/mixed-chain-scope": "Do not split one chain into factory and no-factory bindings. Put tokenAddresses on the factory binding, or remove the factory binding for no-factory mode.",
  "manifest-binding/duplicate-address": "Remove duplicate addresses from the binding-scoped reference list.",
  "manifest-binding/ca-policy-not-in-manifest": "Remove global CA policy fields. Use match.bindings[].tokenAddresses only for test tokens or no-factory token-scoped bindings; production CA restriction belongs in Workbench/registry caRestrictionMode configuration.",
  "manifest-binding/invalid-mini-app-binding": "Mini App mode is token-address-bound. Use only token-scoped 7777 or 8888 tokenAddresses; omit factoryAddress and vaultAddresses.",
  "manifest-binding/invalid-mini-app-token": "Mini App mode must provide bound tokenAddresses entries ending consistently in either 7777 or 8888. Omit mode for default Vault UI packages.",
  "manifest-binding/mixed-mini-app-token-suffixes": "Use only 7777 tokens or only 8888 tokens in one Mini App artifact. Split mixed token families into separate artifacts.",
  "manifest-binding/invalid-vault-ui-3d-token": "A mode-less three-r3f-v1 Vault UI must declare only 7777-suffix proof tokens. Remove 8888 tokens or use the existing token-scoped Mini App contract.",
  "mini-app-layout/missing-full-height-root": "Add min-h-[100vh], min-h-screen, min-h-full, or h-full to the outermost returned Mini App layout element.",
  "manifest-binding/missing-test-token": "Declare at least one real deployed ERC20 test token ending in 7777 or 8888 in match.bindings[].tokenAddresses. Workbench vault:check does not accept local-only vault:e2e --token overrides as package proof. Keep the final real mainnet factoryAddress in its own production binding.",
  "manifest-binding/invalid-test-token-suffix": "Use a real deployed ERC20 test token address ending in 7777 or 8888. Non-7777/8888 tokenAddresses are not accepted as package proof.",
  "manifest-binding/invalid-erc20-token": "Use a real deployed ERC20 token contract on the declared chain. The checker must read bytecode plus standard ERC20 metadata before packaging.",
  "manifest-binding/invalid-vault-address-list": "Use a non-empty array of valid non-zero EVM addresses. No-factory Vault bindings may contain exactly one Vault address.",
  "manifest-binding/invalid-token-address-list": "Use a non-empty array of valid non-zero EVM addresses, or omit it when no token CA list is needed.",
  "manifest-binding/invalid-external-contract-list": "Use a non-empty externalContracts array only when this binding needs fixed non-token/non-Vault/non-factory contract targets.",
  "manifest-binding/invalid-external-contract-entry": "Each externalContracts entry must be an object with address and label only.",
  "manifest-binding/no-type-based-binding": "Remove vaultType/vaultTypes from manifest matching. Binding intent must use chain and factory targets.",
  "i18n-policy/manifest-locales": "Declare at least one locale in manifest.i18n, using locale strings with at least two characters.",
  "i18n-policy/duplicate-manifest-locale": "Remove duplicate locale entries from manifest.i18n.",
  "i18n-policy/invalid-json": "Fix JSON syntax in i18n.json.",
  "i18n-policy/missing-locale": "Add the locale object to i18n.json or remove that locale from manifest.i18n.",
  "i18n-policy/missing-locale-key": "Add the missing key to each locale declared by manifest.i18n.",
  "i18n-policy/used-key-missing-locale": "Every key used by t(...) or i18n.t(...) must exist in each declared locale.",
  "i18n-policy/hardcoded-visible-copy": "Move user-facing copy out of Component.tsx and into i18n.json, then render it with t(...) or i18n.t(...).",
  "endpoint-policy/invalid-endpoints": "Set manifest.endpoints to a single HTTPS URL string, a non-empty array of HTTPS URL strings, or remove it when no endpoint is needed.",
  "endpoint-policy/invalid-endpoint-declaration": "Endpoint declarations must be valid absolute HTTPS URL strings only.",
  "endpoint-policy/https-required": "Use an HTTPS endpoint URL string, or remove the endpoint.",
  "endpoint-policy/no-credentials": "Remove username/password credentials from endpoint URLs. Workbench endpoint declarations must be bearerless HTTPS URLs.",
  "endpoint-policy/undeclared-url": "Remove the URL. manifest.endpoints authorizes only direct static HTTPS fetch(...) targets; use approved runtime media, ExternalLink, or a reviewed externalFrame for other URL uses.",
  "endpoint-policy/relative-endpoint": "Do not call host-relative endpoints from Vault source. Use SDK/on-chain reads or declare an approved https endpoint.",
  "endpoint-policy/direct-fetch": "Use sdk.readFsi for FSI or the corresponding Binance token market SDK method. Direct fetch supports encoded query values with literal GET/omit/error/no-referrer options on reviewed FSI, taxed.fun and Binance endpoints. Other fetch targets must be static absolute HTTPS URLs declared in manifest.endpoints without credentials. Only https://quotes.taxed.fun/v2/curve-signature also permits referrerPolicy origin.",
  "endpoint-policy/binance-declaration-required": "Add the exact query-free Binance token market endpoint to manifest.endpoints for review.",
  "manual-review/external-endpoint": "Prefer removing the endpoint. If it is unavoidable, keep the declaration for Flap review.",
  "manual-review/external-contract": "Fixed extra contract targets are review candidates only. Confirm the address, role, write/approval/value exposure, and deployment provenance before publish.",
  "manual-review/external-link": "ExternalLink third-party destinations are not blocking, but each one is listed for Flap human review before publish. Keep the destination on a trusted host and expect the reviewer to inspect it.",
  "frame-policy/invalid-frames": "Set manifest.externalFrames to a non-empty array of reviewed frame declarations, or remove it.",
  "frame-policy/invalid-frame-declaration": "Each externalFrames entry must include id, provider, src, and title only.",
  "frame-policy/duplicate-frame-id": "Use a unique lowercase kebab-case id for each external frame declaration.",
  "frame-policy/unsupported-provider": "Use provider tradingview, dexscreener, or coingecko-terminal.",
  "frame-policy/unsupported-origin": "Use only the exact reviewed provider origins: TradingView, DexScreener, or GeckoTerminal.",
  "frame-policy/https-required": "Use a static absolute HTTPS frame URL without credentials.",
  "frame-policy/fixed-query-required": "Declare the complete frame URL with a fixed non-empty query string. Do not derive query params at runtime.",
  "frame-policy/invalid-reviewed-frame-usage": "Use ReviewedFrame with static string literal frameId, provider, src, and title props.",
  "frame-policy/dynamic-frame-src": "Use a static string literal src prop on ReviewedFrame. Do not compose frame URLs dynamically.",
  "frame-policy/undeclared-frame-src": "Declare the exact static ReviewedFrame src in manifest.externalFrames with the same provider and frameId.",
  "frame-policy/too-many-reviewed-frames": "Use at most one ReviewedFrame and one manifest.externalFrames entry per Vault UI.",
  "manual-review/external-frame": "External frames are review candidates only. Keep the frame display-only and wait for Flap review approval before publish.",
  "manual-review/fullscreen-layout": "Fullscreen layout is an internal-review candidate. Keep host-owned token/header constraints in flap.sh and complete the extra fullscreen review before publish.",
  "manual-review/oracle-usage": `Do not add oracle config to manifest. Source packages may use only built-in runtime oracle ids before packaging; ${RUNTIME_ORACLE_REGISTRY_ENV} is for host/runtime preview diagnostics and does not make a custom oracle id packageable. Built-in oracle ids still require review.oracles[] endpoint and params review before publish.`,
  "manual-review/action-stage-gating": "Add context.host?.marketPhase and isActionAvailableForPhase(...) for internal-market vs DEX-listed button gating. Preview both marketPhase=internal-market and marketPhase=dex-listed.",
  "visual-policy/row-heavy-dashboard": "Use the scaffold default surface / NiePan-style compact template: one primary business card, a small metric strip, one visible primary action panel, and compact runtime facts lower in the card.",
  "risk-status/missing-host-risk-state": "Read the current contract risk level from context.host via readTaxVaultHostContext(context.host), render it prominently, and show a clear danger/warning notice when the host risk level is unavailable.",
  "risk-status/manual-low-risk-label": "Do not hardcode or unconditionally render Low risk / 低风险 labels. A low-risk label is allowed only when selected from the host-derived riskLevel === 1 branch.",
  "risk-status/not-prominent-placement": "Place the contract risk status within the first three Vault business rows, before any preview, hero, banner, showcase, media, chart, or large visual block.",
  "forbidden-api/direct-window-ethereum": "Use sdk.wallet and SDK contract methods instead of direct wallet/provider APIs. Do not call injected provider request, send, signing, or transaction methods.",
  "forbidden-api/eval": "Remove eval and implement the logic as normal TypeScript.",
  "forbidden-api/function-constructor": "Remove Function constructor usage and implement the logic as normal TypeScript.",
  "forbidden-api/iframe": "Do not embed raw iframe UI inside a Vault component. Use ReviewedFrame only for manifest.externalFrames review candidates.",
  "forbidden-api/script": "Do not inject scripts inside a Vault component.",
  "forbidden-api/dangerously-set-inner-html": "Render structured React content instead of raw HTML.",
  "forbidden-api/remote-import": "Remove runtime remote imports. Use only approved local package imports.",
  "forbidden-api/clipboard": "Do not access the clipboard or trigger programmatic copy from a Vault component. Use the host-owned CopyButton from @/src/ui for user-triggered copying; direct clipboard access remains blocked.",
  "forbidden-api/browser-global-escape": "Use explicit Flap SDK/runtime APIs instead of computed browser-global access.",
  "forbidden-api/browser-network": "Use Flap SDK/readOracle, or a static absolute HTTPS fetch target declared in manifest.endpoints.",
  "forbidden-api/browser-storage": "Use local React state or Flap-provided runtime state instead of browser storage APIs.",
  "forbidden-api/browser-navigation": "Do not navigate, open windows, or mutate browser history from a Vault component. The host owns routing.",
  "forbidden-api/browser-worker": "Do not spawn workers or service workers from a Vault component.",
  "forbidden-api/cross-context-messaging": "Do not use cross-context messaging from a Vault component.",
  "forbidden-api/browser-permission": "Do not request browser permissions from a Vault component. The host/runtime owns permissioned browser capabilities.",
  "svg-policy/unsafe-inline-svg": "Prefer CSS/HTML card shapes or lucide-react icons. If inline SVG JSX is necessary, keep it to static pure graphic nodes, local fragment refs such as url(#gradient), and no script/event/image/use/foreignObject/external URL/style url()/@import.",
  "imports-and-dependencies/disallowed-relative-import": "Inline small helpers in Component.tsx or use @/src/sdk and @/src/ui. The only local relative import is ./VaultABI.",
  "imports-and-dependencies/deep-shared-runtime-import": "Import shared runtime helpers from the @/src/sdk or @/src/ui barrel. Do not import @/src/sdk/* or @/src/ui/* deep paths.",
  "imports-and-dependencies/forbidden-import": "Use Flap SDK/UI primitives instead of host wallet, app, or heavy UI dependencies.",
  "imports-and-dependencies/external-sdk-package": "Do not introduce additional SDK packages. Use only the shared @/src/sdk and @/src/ui runtime surfaces.",
  "imports-and-dependencies/require-call": "Use static ESM imports only. CommonJS require() is not allowed in Vault source.",
  "imports-and-dependencies/unreviewed-import": "Remove the dependency unless Flap explicitly approves it.",
  "imports-and-dependencies/dynamic-import": "Use static imports only.",
  "media/local-asset": "Move local media outside the Vault package. Vault UI and Mini App may include reviewed top-level audio assets.",
  "media/invalid-mini-app-audio-asset": `Use top-level lowercase Vault UI and Mini App audio files with one of these extensions only: ${MINI_APP_AUDIO_ASSET_EXTENSIONS.join(", ")}.`,
  "media/mini-app-audio-too-large": `Keep each Vault UI and Mini App audio file at or below ${Math.round(MINI_APP_AUDIO_MAX_BYTES / 1024 / 1024)} MiB and total Vault UI and Mini App audio at or below ${Math.round(MINI_APP_AUDIO_TOTAL_MAX_BYTES / 1024 / 1024)} MiB.`,
  "manual-review/mini-app-audio-asset": "Vault UI and Mini App audio files require Flap human review for source/license, play timing, visible mute/pause control, fallback, and mobile impact before publish.",
  "media-policy/remote-media": "Remove remote media URLs. Use host-provided token media, controlled IpfsImage cid/path for immutable Vault/NFT images, or CID-only IpfsBackground.",
  "media-policy/invalid-ipfs-image-cid": "Pass a bare file/directory CID to IpfsImage or IpfsText. Dynamic CIDs are runtime-validated; IpfsBackground remains static. URLs and ipfs:// values are blocked.",
  "media-policy/invalid-ipfs-image-path": "Use a safe relative IPFS path. Dynamic paths under static image CIDs require a static validationPath sample. Dynamic CID/path pairs are runtime-validated.",
  "media-policy/invalid-nft-metadata-image": "Use NftMetadataImage only with tokenId and alt plus safe image presentation props. It consumes the shared SDK context internally; do not pass sdk, ABI, nftAddress, tokenURI, endpoint, src, imageUrl, cid, path, or spread props.",
  "media-policy/invalid-binance-image": "Import BinanceImage from @/src/ui and pass src plus localized alt without spread props, srcSet, referrerPolicy, loading, or decoding overrides. Static URLs must use HTTPS on the exact bin.bnbstatic.com host; any pathname is allowed.",
  "media-policy/invalid-card-image": "Use a named CardImage import from @/src/ui with explicit src and localized alt. Use a URL from the approved image directory.",
  "media-policy/invalid-card-bitmap": "Use a named useCardImageBitmap import from @/src/ui with one approved card image URL in a three-r3f-v1 artifact.",
  "security/hardcoded-address": "Use context.vaultAddress, context.tokenAddress, context.factoryAddress, or declare intentional fixed external contract targets under match.bindings[].externalContracts.",
  "navigation-policy/unapproved-external-navigation": "Do not navigate users to arbitrary external sites with raw links. Keep component-owned links on the current chain explorer or an approved external-link host, and wrap any other third-party link in the ExternalLink component from @/src/ui, which shows a risk confirmation before opening the destination.",
  "navigation-policy/invalid-external-link": "Use ExternalLink for third-party user navigation. Dynamic ExternalLink destinations are allowed; the runtime component opens only absolute HTTPS URLs without credentials.",
  "contract-boundary/missing-contract-label": "Add a human-readable contract label such as vault, token, or nft so review and static checks can classify the call target.",
  "contract-boundary/disallowed-contract-label": "Limit contract labels to vault/token/nft-related targets. Do not interact with routers, bridges, aggregators, or unrelated app contracts from a Vault package.",
  "contract-boundary/disallowed-contract-address-source": "Keep contract targets on context.vaultAddress, context.tokenAddress, context.factoryAddress, token/NFT-related runtime addresses, or declared externalContracts only.",
  "contract-boundary/undeclared-contract-address": "Use runtime context addresses for Vault/token/factory targets. If this is an intentional fixed external contract, declare it under match.bindings[].externalContracts.",
  "contract-boundary/operator-method-exposed": "Do not expose operator/admin configuration methods from Component.tsx. Keep public UI actions on Vault user-facing methods such as resolve/claim/deposit flows, and leave config changes to reviewed operator tooling.",
  "performance/refetch-too-fast": "Use a refetch interval of at least 5000ms unless Flap approves a faster polling path.",
  "contract-abi/number-bigint": "Keep token amounts as bigint/Decimal and avoid Number(...) for transaction math.",
  "contract-abi/human-readable-requires-parse-abi": "Wrap human-readable ABI string arrays with parseAbi([...]) from viem, or use full object ABI fragments. Do not export raw function/event signature strings as the runtime ABI.",
  "contract-abi/multiple-outputs-require-tuple-read": "Read ABI methods with multiple return values as tuple/array results, then map indexes into object-shaped UI state. Do not type sdk.readContract for multi-output methods as an object.",
  "contract-abi/standard-erc20-in-vault-abi": "Use erc20Abi or standardErc20Abi from @/src/sdk for standard ERC20 methods. Add token ABI fragments to VaultABI.ts only for custom token mechanics.",
  "ui/invalid-tx-button-state": `Use a valid TxButtonState: ${TX_BUTTON_STATE_LIST}. Replace legacy pending with writing or confirming, and error with failed.`,
};

function issue(severity, ruleId, message, extra = {}) {
  return { severity, ruleId, message, fixHint: FIX_HINTS[ruleId], ...extra };
}

function defaultComponentSlice(content) {
  const directDefault = content.search(/\bexport\s+default\s+(?:function\b|\()/);
  if (directDefault >= 0) return content.slice(directDefault);
  const namedDefault = /\bexport\s+default\s+([A-Za-z_$][\w$]*)\b/.exec(content);
  if (!namedDefault) return content;
  const declaration = new RegExp(`\\b(?:function|const|let|var)\\s+${namedDefault[1]}\\b`).exec(content);
  return declaration ? content.slice(declaration.index) : content.slice(namedDefault.index);
}

function hasMiniAppFullHeightRoot(content) {
  const match = /\breturn\s*(?:\(\s*)?<([A-Za-z][\w.:]*)\b([^>]*)>/s.exec(defaultComponentSlice(content));
  const attrs = match?.[2] ?? "";
  return MINI_APP_FULL_HEIGHT_CLASS_RE.test(attrs) || MINI_APP_FULL_HEIGHT_STYLE_RE.test(attrs);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function sharedRuntimeImportRoot(spec) {
  for (const allowed of SHARED_RUNTIME_IMPORTS) {
    if (spec.startsWith(`${allowed}/`)) return allowed;
  }
  return null;
}

function isAllowedPackageImport(spec) {
  if (SHARED_RUNTIME_IMPORTS.has(spec)) return true;
  if (sharedRuntimeImportRoot(spec)) return false;
  return ALLOWED_IMPORTS.some((allowed) => spec === allowed || spec.startsWith(`${allowed}/`));
}

function isRuntimeOracleProvision(value) {
  if (typeof value === "string") return value.trim().length > 0;
  return Boolean(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !Object.prototype.hasOwnProperty.call(value, "headers") &&
      typeof value.endpoint === "string" &&
      value.endpoint.trim(),
  );
}

function normalizeStringArray(value) {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()) : [];
}

function normalizeStringRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry) => typeof entry[0] === "string" && typeof entry[1] === "string")
      .map(([key, item]) => [key.trim(), item.trim()])
      .filter(([key]) => key.length > 0),
  );
}

function normalizeRuntimeOracleProvisionDetails(value) {
  if (typeof value === "string") {
    const endpoint = value.trim();
    return endpoint
      ? {
          source: "runtime-registry",
          endpoints: [endpoint],
          allowedParams: [],
          fixedParams: {},
        }
      : null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const endpoint = typeof value.endpoint === "string" ? value.endpoint.trim() : "";
  if (!endpoint) return null;
  return {
    source: "runtime-registry",
    endpoints: [endpoint],
    allowedParams: normalizeStringArray(value.allowedParams),
    fixedParams: normalizeStringRecord(value.fixedParams),
  };
}

function readRuntimeOracleRegistryDetails(raw = process.env[RUNTIME_ORACLE_REGISTRY_ENV]) {
  if (!raw?.trim()) return new Map();
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    return new Map(
      Object.entries(parsed)
        .filter(([oracleId, provision]) => ORACLE_ID_RE.test(oracleId) && isRuntimeOracleProvision(provision))
        .map(([oracleId, provision]) => [oracleId, normalizeRuntimeOracleProvisionDetails(provision)])
        .filter((entry) => Boolean(entry[1])),
    );
  } catch {
    return new Map();
  }
}

function getRuntimeOracleProvisionDetails() {
  return new Map([...BUILTIN_RUNTIME_ORACLE_PROVISIONS, ...readRuntimeOracleRegistryDetails()]);
}

function walk(dir, files = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      files.push({ path: full, name, isDirectory: false, isSymlink: true });
      continue;
    }
    if (stat.isDirectory()) {
      files.push({ path: full, name, isDirectory: true, isSymlink: false });
      walk(full, files);
    } else {
      files.push({ path: full, name, isDirectory: false, isSymlink: false });
    }
  }
  return files;
}

function lineFor(content, pattern) {
  const index = content.search(pattern);
  if (index < 0) return undefined;
  return content.slice(0, index).split("\n").length;
}

function lineForIndex(content, index) {
  if (typeof index !== "number" || index < 0) return undefined;
  return content.slice(0, index).split("\n").length;
}

function normalizeManifestExternalFrames(externalFrames) {
  if (externalFrames === undefined) return [];
  if (Array.isArray(externalFrames)) return externalFrames;
  return null;
}

function collectDeclaredFrames(manifest) {
  const frames = new Map();
  const normalized = normalizeManifestExternalFrames(manifest.externalFrames);
  if (!normalized) return frames;
  for (const frame of normalized) {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) continue;
    if (!isNonEmptyString(frame.id) || !isNonEmptyString(frame.provider) || !isNonEmptyString(frame.src)) continue;
    const src = normalizeFrameSrc(frame.src);
    if (!src) continue;
    frames.set(frame.id, {
      id: frame.id,
      provider: frame.provider,
      src,
    });
  }
  return frames;
}

function queryParamsForUrl(url) {
  const parsed = parseUrl(url);
  if (!parsed) return {};
  return Object.fromEntries(parsed.searchParams.entries());
}

function normalizeFrameSrc(value) {
  if (typeof value !== "string") return null;
  const parsed = parseUrl(value);
  if (!parsed) return null;
  return parsed.href;
}

function isDeclaredExternalFrameUrl(url, declaredFrames) {
  const src = normalizeFrameSrc(url);
  if (!src) return false;
  for (const frame of declaredFrames.values()) {
    if (frame.src === src) return true;
  }
  return false;
}

function staticStringLiteral(rawExpression) {
  const trimmed = rawExpression.trim();
  const quote = trimmed[0];
  if (quote !== "\"" && quote !== "'" && quote !== "`") return null;

  let escaped = false;
  let value = "";
  for (let index = 1; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (escaped) {
      value += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === quote) {
      if (quote === "`" && value.includes("${")) return null;
      return value;
    }
    value += char;
  }

  return null;
}

function splitTopLevelArgs(argsText) {
  const args = [];
  let start = 0;
  let quote = null;
  let escaped = false;
  let depth = 0;
  for (let index = 0; index < argsText.length; index += 1) {
    const char = argsText[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "(" || char === "{" || char === "[") {
      depth += 1;
      continue;
    }
    if (char === ")" || char === "}" || char === "]") {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (char === "," && depth === 0) {
      args.push(argsText.slice(start, index).trim());
      start = index + 1;
    }
  }
  const last = argsText.slice(start).trim();
  if (last) args.push(last);
  return args;
}

function staticObjectStringParams(expression) {
  const trimmed = expression?.trim();
  if (!trimmed?.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  const body = trimmed.slice(1, -1);
  const params = {};
  const propertyRegex = /(?:^|,)\s*(?:(["'`])([^"'`]+)\1|([A-Za-z_$][\w$]*))\s*:\s*(["'`])((?:\\.|(?!\4)[\s\S])*?)\4/g;
  for (const match of body.matchAll(propertyRegex)) {
    const key = match[2] || match[3];
    if (!key) continue;
    params[key] = match[5];
  }
  return Object.keys(params).length ? params : undefined;
}

function collectReadOracleUsages(content, file) {
  const usages = [];
  const oracleCallRegex = /\breadOracle(?:<[^>]+>)?\s*\(/g;
  for (const match of content.matchAll(oracleCallRegex)) {
    const openParenIndex = content.indexOf("(", match.index ?? 0);
    if (openParenIndex < 0) continue;
    const closeParenIndex = findMatchingDelimiter(content, openParenIndex, "(", ")");
    if (closeParenIndex < 0) continue;
    const args = splitTopLevelArgs(content.slice(openParenIndex + 1, closeParenIndex));
    const oracleId = staticStringLiteral(stripExpressionDecorators(args[0] ?? ""));
    if (!oracleId) continue;
    const paramsExpression = args[1]?.trim();
    usages.push({
      oracleId,
      file,
      line: lineForIndex(content, match.index ?? -1),
      params: staticObjectStringParams(paramsExpression),
      paramsExpression,
    });
  }
  return usages;
}

function hasUnparsedHumanReadableAbi(content) {
  if (/\bparseAbi\s*\(/.test(content)) return false;
  return /["'`]\s*(?:function|event|error)\s+[A-Za-z_$][\w$]*\s*\(|["'`]\s*(?:constructor|fallback|receive)\s*\(/.test(content);
}

function hasRiskStatusIntegration(content) {
  const usesHostAccessor = /\breadTaxVaultHostContext\s*\(\s*(?:context|sdk\.context)\.host\s*\)/.test(content);
  const derivesHostRiskLevel =
    /\briskLevel\b\s*=\s*[\s\S]{0,260}(?:vaultInfo\?\.\s*riskLevel|taxInfo\?\.\s*vaultInfo\?\.\s*riskLevel)/.test(content);
  const displaysRiskStatus = RISK_STATUS_DISPLAY_RE.test(content);
  const displaysMissingRiskWarning =
    /\briskLevel\b\s*(?:===|==)\s*(?:null|undefined)[\s\S]{0,400}<Alert\b/.test(content) ||
    /\briskLevel\b\s*(?:!==|!=)\s*(?:null|undefined)[\s\S]{0,400}[:{(]\s*<Alert\b/.test(content) ||
    /[{(]\s*!\s*riskLevel\b[\s\S]{0,400}<Alert\b/.test(content) ||
    /<Alert\b[\s\S]{0,400}\briskLevel\b[\s\S]{0,100}(?:null|undefined)/.test(content);

  return usesHostAccessor && derivesHostRiskLevel && displaysRiskStatus && displaysMissingRiskWarning;
}

function lastReturnIndexBefore(content, index) {
  let lastIndex = -1;
  for (const match of content.slice(0, index).matchAll(/\breturn\s*(?:\(|<)/g)) {
    lastIndex = match.index ?? lastIndex;
  }
  return lastIndex;
}

function hasProminentRiskStatusPlacement(content, imageTagStarts) {
  const displayRegex = new RegExp(RISK_STATUS_DISPLAY_RE.source, "g");
  for (const match of content.matchAll(displayRegex)) {
    const index = match.index ?? 0;
    const returnIndex = lastReturnIndexBefore(content, index);
    if (returnIndex < 0 || index - returnIndex > RISK_STATUS_TOP_OFFSET_LIMIT) continue;

    const leadingSegment = content.slice(returnIndex, index);
    if (RISK_STATUS_PRECEDING_LARGE_VISUAL_RE.test(leadingSegment) ||
        imageTagStarts.some(start => start >= returnIndex && start < index)) continue;

    const precedingBusinessRows = [...leadingSegment.matchAll(RISK_STATUS_PRECEDING_BUSINESS_ROW_RE)].length;
    if (precedingBusinessRows <= RISK_STATUS_MAX_BUSINESS_ROWS_BEFORE) return true;
  }
  return false;
}

function countMatches(content, regex) {
  return [...content.matchAll(regex)].length;
}

function collectRowHeavyDashboardIssues(content, rel, folderName) {
  if (VISUAL_REFERENCE_EXAMPLE_FOLDERS.has(folderName)) return [];

  const cardCount = countMatches(content, new RegExp(VISUAL_CARD_RE.source, "g"));
  const tileCount = countMatches(content, new RegExp(VISUAL_BUSINESS_TILE_RE.source, "g"));
  const firstAction = content.search(VISUAL_ACTION_RE);
  const tilesBeforeAction = firstAction >= 0 ? countMatches(content.slice(0, firstAction), new RegExp(VISUAL_BUSINESS_TILE_RE.source, "g")) : tileCount;
  const looksRowHeavy = (cardCount >= 3 && tileCount >= 6) || (tileCount >= 10 && tilesBeforeAction >= 8) || (cardCount >= 2 && tilesBeforeAction >= 6);

  if (!looksRowHeavy) return [];
  return [
    issue(
      BLOCKING,
      "visual-policy/row-heavy-dashboard",
      "Component has a row-heavy dashboard shape. New Vault UIs must use the scaffold default surface / NiePan-style compact template instead of stacked sample cards.",
      { file: rel, cardCount, tileCount, tilesBeforeAction },
    ),
  ];
}

function hasManualLowRiskCopy(value) {
  if (typeof value !== "string") return false;
  return /\blow\s*risk\b/i.test(value) || value.replaceAll("中低风险", "").includes("低风险");
}

function collectLowRiskI18nKeys(i18n, manifestLocales) {
  const keys = new Set();
  for (const locale of manifestLocales) {
    const dictionary = i18n?.[locale];
    if (!dictionary || typeof dictionary !== "object" || Array.isArray(dictionary)) continue;
    for (const [key, value] of Object.entries(dictionary)) {
      if (hasManualLowRiskCopy(value)) keys.add(key);
    }
  }
  return keys;
}

function isRiskLevelOneGuarded(content, index) {
  const before = content.slice(Math.max(0, index - 520), index);
  const after = content.slice(index, Math.min(content.length, index + 260));
  const around = `${before}${after}`;
  if (/\briskLevel\b\s*={2,3}\s*1\b|\b1\b\s*={2,3}\s*\briskLevel\b/.test(around)) return true;
  return /\bswitch\s*\(\s*riskLevel\s*\)/.test(before) && /\bcase\s+1\s*:/.test(around);
}

function collectManualLowRiskLabelIssues(content, i18n, manifestLocales, rel) {
  const issues = [];
  const stringLiteralRegex = /(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const match of content.matchAll(stringLiteralRegex)) {
    if (!hasManualLowRiskCopy(match[2])) continue;
    const index = match.index ?? 0;
    if (isRiskLevelOneGuarded(content, index)) continue;
    issues.push(
      issue(
        BLOCKING,
        "risk-status/manual-low-risk-label",
        "Component contains Low risk / 低风险 copy that is not selected from the host-derived riskLevel === 1 branch.",
        { file: rel, line: lineForIndex(content, index) },
      ),
    );
  }

  const lowRiskI18nKeys = collectLowRiskI18nKeys(i18n, manifestLocales);
  if (!lowRiskI18nKeys.size) return issues;
  const i18nCallRegex = /(?:^|[^\w.])(?:t|i18n\.t)\(\s*["'`]([^"'`]+)["'`]/g;
  for (const match of content.matchAll(i18nCallRegex)) {
    const key = match[1];
    if (!lowRiskI18nKeys.has(key)) continue;
    const index = match.index ?? 0;
    if (isRiskLevelOneGuarded(content, index)) continue;
    issues.push(
      issue(
        BLOCKING,
        "risk-status/manual-low-risk-label",
        `Component renders low-risk i18n key ${key} without deriving it from host riskLevel === 1.`,
        { file: rel, line: lineForIndex(content, index), key },
      ),
    );
  }
  return issues;
}

function hasTypeBasedBinding(value) {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.some((item) => hasTypeBasedBinding(item));
  return Object.entries(value).some(([key, item]) => TYPE_BINDING_KEYS.has(key) || hasTypeBasedBinding(item));
}

function normalizeRelativeImport(spec) {
  return spec.replace(/\.(tsx?|jsx?|mjs|cjs)$/, "");
}

function isMiniAppAudioImportSpec(spec) {
  if (!spec.startsWith("./")) return false;
  const localName = spec.slice(2);
  return !localName.includes("/") && isMiniAppAudioAssetName(localName);
}

function readManifestForStructure(vaultDir) {
  try {
    return readJson(path.join(vaultDir, "manifest.json"));
  } catch {
    return {};
  }
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isMiniAppDisplayTitle(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    isNonEmptyString(value.zh) &&
    isNonEmptyString(value.en) &&
    CJK_RE.test(value.zh) &&
    LATIN_RE.test(value.en)
  );
}

function sanitizeUrlLiteral(value) {
  return value.replace(/[),.;\]}]+$/, "");
}

function normalizeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function matchesAllowlistPrefix(url, prefixes) {
  for (const prefix of prefixes) {
    const normalized = prefix.replace(/\/+$/, "");
    if (url === normalized) return true;
    if (url.startsWith(`${normalized}/`) || url.startsWith(`${normalized}?`) || url.startsWith(`${normalized}#`)) return true;
  }
  return false;
}

function isApprovedExternalLinkUrl(url) {
  const parsed = parseUrl(url);
  if (!parsed) return false;
  if (parsed.protocol !== "https:") return false;
  if (parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase();
  return APPROVED_EXTERNAL_LINK_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function isApprovedNavigationUrl(url) {
  const origin = normalizeOrigin(url);
  if (origin && APPROVED_EXPLORER_ORIGINS.has(origin)) return true;
  return isApprovedExternalLinkUrl(url);
}

function isAllowedBrowserGlobalMember(globalName, memberName, manifest) {
  if (ALLOWED_BROWSER_GLOBAL_MEMBERS.get(globalName)?.has(memberName)) return true;
  if (!isThreeR3FArtifact(manifest)) return false;
  return (threeR3FProfile(ROOT).safeBrowserMembers?.[globalName] || []).includes(memberName);
}

function collectBrowserGlobalMemberIssues(content, file, manifest) {
  const issues = [];
  const memberRegex = /\b(window|globalThis|global|self|navigator|document)\s*(?:\?\.|\.)\s*([A-Za-z_$][\w$]*)/g;
  for (const match of content.matchAll(memberRegex)) {
    const globalName = match[1];
    const memberName = match[2];
    if (isAllowedBrowserGlobalMember(globalName, memberName, manifest)) continue;
    const isClipboard = globalName === "navigator" && memberName === "clipboard";
    issues.push(
      issue(
        BLOCKING,
        isClipboard ? "forbidden-api/clipboard" : "forbidden-api/browser-global-escape",
        isClipboard
          ? "Clipboard access and programmatic copy are not allowed inside Vault components. Use the host-owned CopyButton from @/src/ui for user-triggered copying; direct clipboard access remains blocked."
          : `${globalName}.${memberName} access is not allowed inside Vault components. Use Flap SDK/runtime APIs instead.`,
        { file, line: lineForIndex(content, match.index ?? -1) },
      ),
    );
  }
  return issues;
}

function isExplorerBaseUrlExpression(expressionText) {
  const compact = expressionText.replace(/\s+/g, "");
  return (
    /(?:^|[^.\w$])(?:context|sdk\.context)\.explorerBaseUrl\b/.test(compact) &&
    /\/(?:address|tx)\//.test(expressionText)
  );
}

function hasNoOpenerFeature(callText) {
  return /["'`][^"'`]*(?:noopener|noreferrer)[^"'`]*["'`]/i.test(callText);
}

function isApprovedWindowOpenTarget(expressionText) {
  const expression = stripExpressionDecorators(expressionText);
  const staticTarget = staticStringLiteral(expression);
  if (staticTarget !== null) return isApprovedNavigationUrl(staticTarget);
  return isExplorerBaseUrlExpression(expression);
}

function collectWindowOpenIssues(content, file) {
  const issues = [];
  const openRegex = /\bwindow\s*(?:\?\.|\.)\s*open\s*\(/g;
  for (const match of content.matchAll(openRegex)) {
    const openParenIndex = content.indexOf("(", match.index ?? 0);
    if (openParenIndex < 0) continue;
    const callEnd = findMatchingDelimiter(content, openParenIndex, "(", ")");
    if (callEnd < 0) continue;
    const targetStart = skipWhitespace(content, openParenIndex + 1);
    const targetEnd = findExpressionEnd(content, targetStart);
    const targetExpression = content.slice(targetStart, targetEnd).trim();
    const callText = content.slice(openParenIndex, callEnd + 1);
    if (isApprovedWindowOpenTarget(targetExpression) && hasNoOpenerFeature(callText)) continue;
    issues.push(
      issue(
        BLOCKING,
        "forbidden-api/browser-navigation",
        "window.open is allowed only for current-chain explorer address/tx URLs and must include noopener or noreferrer.",
        { file, line: lineForIndex(content, match.index ?? -1) },
      ),
    );
  }
  return issues;
}

function jsxTagNameText(tagName) {
  if (ts.isIdentifier(tagName)) return tagName.text;
  if (ts.isJsxNamespacedName(tagName)) return `${tagName.namespace.text}:${tagName.name.text}`;
  return null;
}

function jsxAttributeNameText(attributeName) {
  if (ts.isIdentifier(attributeName)) return attributeName.text;
  if (ts.isJsxNamespacedName(attributeName)) return `${attributeName.namespace.text}:${attributeName.name.text}`;
  return null;
}

function jsxAttributeStaticStringValue(attribute) {
  const initializer = attribute.initializer;
  if (!initializer) return "";
  if (ts.isStringLiteral(initializer)) return initializer.text;
  if (!ts.isJsxExpression(initializer) || !initializer.expression) return null;
  return tsStaticStringValue(initializer.expression);
}

function isLocalSvgRef(value) {
  return INLINE_SVG_LOCAL_REF_RE.test(value.trim());
}

function hasUnsafeSvgUrlFunction(value) {
  if (!/\burl\s*\(/i.test(value)) return false;
  const urlRegex = /\burl\s*\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi;
  let found = false;
  for (const match of value.matchAll(urlRegex)) {
    found = true;
    const target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (!isLocalSvgRef(target)) return true;
  }
  return !found;
}

function hasUnsafeSvgLiteral(value, { allowLocalUrlRefs = true, blockAnyCssUrl = false } = {}) {
  if (!value) return false;
  if (/@import/i.test(value)) return true;
  if (/(?:https?:|wss?:|ipfs:|ar:|data:|javascript:|vbscript:)/i.test(value)) return true;
  if (/(?:^|[\s"'(])\/\//.test(value)) return true;
  if (/\burl\s*\(/i.test(value)) {
    if (blockAnyCssUrl) return true;
    return !allowLocalUrlRefs || hasUnsafeSvgUrlFunction(value);
  }
  return false;
}

function collectInlineSvgAttributeIssues(attributes, tagName, content, sourceFile, file) {
  const issues = [];
  for (const property of attributes.properties) {
    if (ts.isJsxSpreadAttribute(property)) {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          "Inline SVG JSX cannot use spread attributes because they can smuggle event handlers, hrefs, or external resources.",
          { file, line: lineForIndex(content, property.getStart(sourceFile)) },
        ),
      );
      continue;
    }

    const attributeName = jsxAttributeNameText(property.name);
    if (!attributeName) {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          "Inline SVG JSX uses an unsupported attribute name. Keep inline SVG attributes explicit and static.",
          { file, line: lineForIndex(content, property.getStart(sourceFile)) },
        ),
      );
      continue;
    }

    const normalizedName = attributeName.toLowerCase();
    if (normalizedName.startsWith("on")) {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          `Inline SVG event attribute ${attributeName} is not allowed.`,
          { file, line: lineForIndex(content, property.getStart(sourceFile)), tag: tagName, attribute: attributeName },
        ),
      );
    }

    if (normalizedName === "dangerouslysetinnerhtml") {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          "Inline SVG cannot use dangerouslySetInnerHTML.",
          { file, line: lineForIndex(content, property.getStart(sourceFile)), tag: tagName, attribute: attributeName },
        ),
      );
    }

    if (normalizedName === "style") {
      const styleText = property.initializer?.getText(sourceFile) ?? "";
      if (hasUnsafeSvgLiteral(styleText, { blockAnyCssUrl: true })) {
        issues.push(
          issue(
            BLOCKING,
            "svg-policy/unsafe-inline-svg",
            "Inline SVG style attributes cannot contain url(...) or @import.",
            { file, line: lineForIndex(content, property.getStart(sourceFile)), tag: tagName, attribute: attributeName },
          ),
        );
      }
    }

    if (normalizedName === "href" || normalizedName === "xlinkhref" || normalizedName === "xlink:href" || normalizedName === "src") {
      const staticValue = jsxAttributeStaticStringValue(property);
      if (!staticValue || !isLocalSvgRef(staticValue)) {
        issues.push(
          issue(
            BLOCKING,
            "svg-policy/unsafe-inline-svg",
            `Inline SVG attribute ${attributeName} may only reference a local fragment such as #gradient.`,
            { file, line: lineForIndex(content, property.getStart(sourceFile)), tag: tagName, attribute: attributeName },
          ),
        );
      }
    }

    const attributeText = property.initializer?.getText(sourceFile) ?? "";
    if (hasUnsafeSvgLiteral(attributeText, { allowLocalUrlRefs: true })) {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          `Inline SVG attribute ${attributeName} contains an external URL, unsafe scheme, @import, or non-local url(...).`,
          { file, line: lineForIndex(content, property.getStart(sourceFile)), tag: tagName, attribute: attributeName },
        ),
      );
    }
  }
  return issues;
}

function collectInlineSvgIssues(content, file) {
  const issues = [];
  const sourceFile = createTsSourceFile(file, content);

  function checkSvgElement(tagName, attributes, node) {
    if (!tagName || !ALLOWED_INLINE_SVG_TAGS.has(tagName)) {
      issues.push(
        issue(
          BLOCKING,
          "svg-policy/unsafe-inline-svg",
          `Inline SVG JSX may contain only static pure graphic nodes. Tag ${tagName ?? node.getText(sourceFile)} is not allowed.`,
          { file, line: lineForIndex(content, node.getStart(sourceFile)), tag: tagName },
        ),
      );
      return;
    }
    issues.push(...collectInlineSvgAttributeIssues(attributes, tagName, content, sourceFile, file));
  }

  function visit(node, insideSvg = false) {
    if (ts.isJsxElement(node)) {
      const tagName = jsxTagNameText(node.openingElement.tagName);
      const nextInsideSvg = insideSvg || tagName === "svg";
      if (nextInsideSvg) {
        checkSvgElement(tagName, node.openingElement.attributes, node.openingElement);
      }
      for (const child of node.children) visit(child, nextInsideSvg);
      return;
    }

    if (ts.isJsxSelfClosingElement(node)) {
      const tagName = jsxTagNameText(node.tagName);
      const nextInsideSvg = insideSvg || tagName === "svg";
      if (nextInsideSvg) {
        checkSvgElement(tagName, node.attributes, node);
      }
      return;
    }

    ts.forEachChild(node, (child) => visit(child, insideSvg));
  }

  visit(sourceFile);
  return issues;
}

function hardcodedCopyExcerpt(value) {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= 80) return compact;
  return `${compact.slice(0, 77)}...`;
}

function collectHardcodedVisibleCopyIssues(scanContent, file, copyTextRanges) {
  const issues = [];
  if (copyTextRanges.length) {
    let cursor = 0;
    const segments = [];
    for (const [start, end] of copyTextRanges) {
      segments.push(scanContent.slice(cursor, start), blankPreservingNewlines(scanContent.slice(start, end)));
      cursor = end;
    }
    segments.push(scanContent.slice(cursor));
    scanContent = segments.join("");
  }
  const stringLiteralRegex = /(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
  for (const match of scanContent.matchAll(stringLiteralRegex)) {
    const value = match[2] ?? "";
    if (!CJK_VISIBLE_COPY_RE.test(value)) continue;
    issues.push(
      issue(
        BLOCKING,
        "i18n-policy/hardcoded-visible-copy",
        `Component.tsx contains hardcoded visible copy "${hardcodedCopyExcerpt(value)}". Keep all user-facing Vault component copy in i18n.json and render it through i18n.t(...).`,
        { file, line: lineForIndex(scanContent, match.index ?? -1), text: hardcodedCopyExcerpt(value) },
      ),
    );
  }
  return issues;
}

function isAllowlistedExternalUrl(url, declaredFrames = new Map()) {
  return isDeclaredExternalFrameUrl(url, declaredFrames) || isApprovedExternalLinkUrl(url) || matchesAllowlistPrefix(url, DEFAULT_ALLOWED_URL_PREFIXES);
}

function collectLexicalBindings(sourceFile) {
  const bindings = new Map();

  function addBinding(name, node, scope, initializer = null, isConst = false) {
    if (!name || !scope) return;
    const entries = bindings.get(name) ?? [];
    entries.push({ node, scope, initializer, isConst });
    bindings.set(name, entries);
  }

  function bindingNames(name) {
    if (ts.isIdentifier(name)) return [name.text];
    if (!ts.isObjectBindingPattern(name) && !ts.isArrayBindingPattern(name)) return [];
    const names = [];
    for (const element of name.elements) {
      if (!ts.isBindingElement(element)) continue;
      names.push(...bindingNames(element.name));
    }
    return names;
  }

  function nearestScope(node, variableFlags = null) {
    let current = node.parent;
    if (variableFlags !== null && !(variableFlags & ts.NodeFlags.BlockScoped)) {
      while (current && !ts.isFunctionLike(current) && !ts.isClassStaticBlockDeclaration(current) && !ts.isSourceFile(current)) current = current.parent;
      return current ?? sourceFile;
    }
    while (
      current &&
      !ts.isBlock(current) &&
      !ts.isSourceFile(current) &&
      !ts.isModuleBlock(current) &&
      !ts.isCaseBlock(current) &&
      !ts.isForStatement(current) &&
      !ts.isForInStatement(current) &&
      !ts.isForOfStatement(current) &&
      !ts.isFunctionLike(current) &&
      !ts.isCatchClause(current)
    ) {
      current = current.parent;
    }
    return current ?? sourceFile;
  }

  const visit = (node) => {
    // Ambient declarations are erased and never create runtime bindings.
    if (node.flags & ts.NodeFlags.Ambient) return;
    if (ts.isVariableDeclaration(node)) {
      const declarationList = ts.isVariableDeclarationList(node.parent) ? node.parent : null;
      const flags = declarationList?.flags ?? ts.NodeFlags.None;
      const scope = nearestScope(node, flags);
      const names = bindingNames(node.name);
      for (const name of names) {
        addBinding(name, node, scope, ts.isIdentifier(node.name) ? node.initializer ?? null : null, Boolean(flags & ts.NodeFlags.Const));
      }
    } else if (ts.isParameter(node)) {
      const scope = nearestScope(node);
      for (const name of bindingNames(node.name)) addBinding(name, node, scope);
    } else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
      addBinding(node.name.text, node, nearestScope(node));
    } else if (ts.isFunctionExpression(node) && node.name) {
      addBinding(node.name.text, node, node);
    } else if (ts.isImportClause(node)) {
      if (node.name) addBinding(node.name.text, node, sourceFile);
    } else if (ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) {
      addBinding(node.name.text, node, sourceFile);
    } else if (ts.isCatchClause(node) && node.variableDeclaration) {
      for (const name of bindingNames(node.variableDeclaration.name)) addBinding(name, node.variableDeclaration, node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return bindings;
}

function hasVisibleLexicalBinding(identifier, sourceFile, bindings) {
  const referenceStart = tsNodeStart(identifier, sourceFile);
  return (bindings.get(identifier.text) ?? []).some(({ scope }) =>
    scope.getStart(sourceFile) <= referenceStart && referenceStart < scope.end);
}

function resolveVisibleLexicalBinding(identifier, sourceFile, bindings) {
  const candidates = bindings.get(identifier.text) ?? [];
  const referenceStart = tsNodeStart(identifier, sourceFile);
  const visible = candidates.filter(({ scope }) => {
    const scopeStart = scope.getStart(sourceFile);
    return scopeStart <= referenceStart && referenceStart < scope.end;
  });
  if (visible.length === 0) return null;
  visible.sort((left, right) => {
    const leftSpan = left.scope.end - left.scope.getStart(sourceFile);
    const rightSpan = right.scope.end - right.scope.getStart(sourceFile);
    if (leftSpan !== rightSpan) return leftSpan - rightSpan;
    return tsNodeStart(right.node, sourceFile) - tsNodeStart(left.node, sourceFile);
  });
  const nearest = visible[0];
  const nearestScope = nearest.scope;
  if (visible.some((candidate, index) => index > 0 && candidate.scope === nearestScope)) return null;
  return nearest;
}

function resolveLexicalStaticString(expression, sourceFile, bindings, seen = new Set()) {
  if (!expression) return null;
  const current = unwrapTsExpression(expression);
  if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text;
  if (ts.isIdentifier(current)) {
    const binding = resolveVisibleLexicalBinding(current, sourceFile, bindings);
    if (!binding?.isConst || !binding.initializer || seen.has(binding.node)) return null;
    const nextSeen = new Set(seen);
    nextSeen.add(binding.node);
    return resolveLexicalStaticString(binding.initializer, sourceFile, bindings, nextSeen);
  }
  if (ts.isTemplateExpression(current)) {
    let value = current.head.text;
    for (const span of current.templateSpans) {
      const resolved = resolveLexicalStaticString(span.expression, sourceFile, bindings, seen);
      if (resolved === null) return null;
      value += resolved + span.literal.text;
    }
    return value;
  }
  if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = resolveLexicalStaticString(current.left, sourceFile, bindings, seen);
    const right = resolveLexicalStaticString(current.right, sourceFile, bindings, seen);
    return left === null || right === null ? null : left + right;
  }
  return null;
}

function collectStaticImgSrcUrls(content, file) {
  const urls = [];
  const sourceFile = createTsSourceFile(file, content);
  const bindings = collectLexicalBindings(sourceFile);
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (jsxTagNameText(node.tagName) === "img") {
        for (const property of node.attributes.properties) {
          if (!ts.isJsxAttribute(property) || jsxAttributeNameText(property.name) !== "src") continue;
          let value = null;
          const initializer = property.initializer;
          if (initializer && ts.isStringLiteral(initializer)) {
            value = initializer.text;
          } else if (initializer && ts.isJsxExpression(initializer) && initializer.expression) {
            value = resolveLexicalStaticString(initializer.expression, sourceFile, bindings);
          }
          if (!value) continue;
          urls.push({
            url: sanitizeUrlLiteral(value),
            file,
            line: lineForIndex(content, tsNodeStart(property, sourceFile)),
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return urls;
}

function isAllowedBinanceImageUrl(value) {
  if (typeof value !== "string" || !value || value !== value.trim() || /[\u0000-\u001F\u007F]/u.test(value)) return false;
  const parsed = parseUrl(value);
  return Boolean(
    parsed &&
      parsed.protocol === "https:" &&
      parsed.hostname.toLowerCase() === BINANCE_IMAGE_HOSTNAME &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port,
  );
}

function importDeclarationForNode(node) {
  let current = node;
  while (current && !ts.isSourceFile(current)) {
    if (ts.isImportDeclaration(current)) return current;
    current = current.parent;
  }
  return null;
}

function isBinanceImageImportBinding(binding) {
  const specifier = binding?.node;
  if (!specifier || !ts.isImportSpecifier(specifier)) return false;
  const importedName = specifier.propertyName?.text ?? specifier.name.text;
  const declaration = importDeclarationForNode(specifier);
  return Boolean(
    importedName === "BinanceImage" &&
      declaration &&
      ts.isStringLiteral(declaration.moduleSpecifier) &&
      declaration.moduleSpecifier.text === "@/src/ui",
  );
}

function collectBinanceImageImportNames(sourceFile) {
  const names = new Set();
  const visit = (node) => {
    if (ts.isImportSpecifier(node)) {
      const importedName = node.propertyName?.text ?? node.name.text;
      const declaration = importDeclarationForNode(node);
      if (importedName === "BinanceImage" && declaration && ts.isStringLiteral(declaration.moduleSpecifier) && declaration.moduleSpecifier.text === "@/src/ui") {
        names.add(node.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

function collectReferencedExpressionRanges(expression, sourceFile, bindings, seen = new Set()) {
  if (!expression) return [];
  const current = unwrapTsExpression(expression);
  if (ts.isIdentifier(current)) {
    const binding = resolveVisibleLexicalBinding(current, sourceFile, bindings);
    if (!binding?.isConst || !binding.initializer || seen.has(binding.node)) return [];
    const nextSeen = new Set(seen);
    nextSeen.add(binding.node);
    return collectReferencedExpressionRanges(binding.initializer, sourceFile, bindings, nextSeen);
  }
  return [[tsNodeStart(current, sourceFile), current.end]];
}

function collectBinanceImageUsageAnalysis(content, file) {
  const issues = [];
  const allowedUrlRanges = [];
  let sourceFile;
  try {
    sourceFile = createTsSourceFile(file, content);
  } catch {
    return { issues, allowedUrlRanges };
  }

  const bindings = collectLexicalBindings(sourceFile);
  const binanceImageImportNames = collectBinanceImageImportNames(sourceFile);
  const urlRegex = /\bhttps?:\/\/[^\s"'`<>)]+/g;
  const forbiddenProps = new Set(["srcSet", "referrerPolicy", "loading", "decoding"]);

  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (!ts.isIdentifier(node.tagName)) {
        if (ts.isPropertyAccessExpression(node.tagName) && node.tagName.name.text === "BinanceImage") {
          issues.push(
            issue(
              BLOCKING,
              "media-policy/invalid-binance-image",
              "Import BinanceImage as a named import from @/src/ui; namespace or member-expression access is not allowed.",
              { file, line: lineForIndex(content, tsNodeStart(node, sourceFile)), importedFromSharedUi: false },
            ),
          );
        }
        ts.forEachChild(node, visit);
        return;
      }
      const binding = resolveVisibleLexicalBinding(node.tagName, sourceFile, bindings);
      const isApprovedComponent = isBinanceImageImportBinding(binding);
      const isBinanceImageName = node.tagName.text === "BinanceImage" || binanceImageImportNames.has(node.tagName.text);
      if (!isApprovedComponent && !isBinanceImageName) {
        ts.forEachChild(node, visit);
        return;
      }

      const tagStart = tsNodeStart(node, sourceFile);
      const tagEnd = node.end;
      const attributes = node.attributes.properties;
      const srcAttribute = attributes.find((attribute) => ts.isJsxAttribute(attribute) && jsxAttributeNameText(attribute.name) === "src");
      const hasAlt = attributes.some((attribute) => ts.isJsxAttribute(attribute) && jsxAttributeNameText(attribute.name) === "alt");
      const presentForbiddenProps = attributes
        .filter((attribute) => ts.isJsxAttribute(attribute) && forbiddenProps.has(jsxAttributeNameText(attribute.name)))
        .map((attribute) => jsxAttributeNameText(attribute.name));
      const hasSpreadProps = attributes.some((attribute) => ts.isJsxSpreadAttribute(attribute));
      let sourceExpression = null;
      if (srcAttribute && ts.isJsxAttribute(srcAttribute)) {
        if (srcAttribute.initializer && ts.isStringLiteral(srcAttribute.initializer)) sourceExpression = srcAttribute.initializer;
        else if (srcAttribute.initializer && ts.isJsxExpression(srcAttribute.initializer)) sourceExpression = srcAttribute.initializer.expression;
      }
      const staticSource = sourceExpression ? resolveLexicalStaticString(sourceExpression, sourceFile, bindings) : null;
      const sourceRanges = collectReferencedExpressionRanges(sourceExpression, sourceFile, bindings);
      const invalidEmbeddedUrls = [];
      for (const [start, end] of sourceRanges) {
        const sourceText = content.slice(start, end);
        for (const match of sourceText.matchAll(urlRegex)) {
          const url = sanitizeUrlLiteral(match[0]);
          if (!isAllowedBinanceImageUrl(url)) invalidEmbeddedUrls.push(url);
        }
      }
      const invalidStaticSource = staticSource !== null && !isAllowedBinanceImageUrl(staticSource);
      const isInvalid =
        !isApprovedComponent ||
        !srcAttribute ||
        !sourceExpression ||
        !hasAlt ||
        hasSpreadProps ||
        presentForbiddenProps.length > 0 ||
        invalidStaticSource ||
        invalidEmbeddedUrls.length > 0;

      if (isInvalid) {
        issues.push(
          issue(
            BLOCKING,
            "media-policy/invalid-binance-image",
            "BinanceImage must be imported from @/src/ui and receive src plus localized alt without spread props or image-loading/security overrides. Static URLs must use HTTPS on the exact bin.bnbstatic.com host; paths are unrestricted.",
            {
              file,
              line: lineForIndex(content, tagStart),
              importedFromSharedUi: isApprovedComponent,
              missingProps: [!srcAttribute || !sourceExpression ? "src" : null, !hasAlt ? "alt" : null].filter(Boolean),
              forbiddenProps: presentForbiddenProps,
              hasSpreadProps,
              invalidUrl: invalidStaticSource ? staticSource : invalidEmbeddedUrls[0] ?? null,
            },
          ),
        );
      }

      if (isApprovedComponent) {
        allowedUrlRanges.push([tagStart, tagEnd], ...sourceRanges);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { issues, allowedUrlRanges };
}

function collectDirectFetchUsages(content, file, declaredFetchUrls, declaredEndpoints) {
  const usages = [];
  const sourceFile = createTsSourceFile(file, content);
  const bindings = collectLexicalBindings(sourceFile);
  const isGlobalEncoder = (encoder) => !hasVisibleLexicalBinding(encoder, sourceFile, bindings);
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = unwrapTsExpression(node.expression);
      if (ts.isIdentifier(callee) && callee.text === "fetch") {
        const isGlobalFetch = !hasVisibleLexicalBinding(callee, sourceFile, bindings);
        const target = node.arguments[0] ?? null;
        const dynamicQueryPrefix = dynamicFsiQueryPrefix(target, ts, queryFreeDeclarations(declaredFetchUrls), isDeclaredUrl)
          ?? dynamicTaxedQueryPrefix(target, ts, declaredFetchUrls, isDeclaredUrl)
          ?? dynamicBinanceQueryPrefix(target, ts, declaredEndpoints);
        const staticTarget = (target ? tsStaticStringValue(target) : null) ?? dynamicQueryPrefix;
        const parsedTarget = staticTarget ? parseUrl(staticTarget) : null;
        let fetchSafetyIssue = null;
        if (isFsiFetchTarget(parsedTarget)) {
          fetchSafetyIssue = fsiFetchSafetyIssue(target, node.arguments[1], staticTarget, ts, isGlobalEncoder);
        } else if (isTaxedFetchTarget(parsedTarget)) {
          fetchSafetyIssue = taxedFetchSafetyIssue(target, node.arguments[1], staticTarget, ts, isGlobalEncoder);
        } else if (isBinanceFetchTarget(parsedTarget, staticTarget)) {
          fetchSafetyIssue = binanceFetchSafetyIssue(target, node.arguments[1], staticTarget, ts, isGlobalEncoder, declaredEndpoints);
        }
        const allowed = Boolean(
          isGlobalFetch &&
            !fetchSafetyIssue &&
            staticTarget &&
            parsedTarget &&
            parsedTarget.protocol === "https:" &&
            !parsedTarget.username &&
            !parsedTarget.password &&
            isDeclaredUrl(staticTarget, declaredFetchUrls),
        );
        usages.push({
          allowed,
          isGlobalFetch,
          staticTarget,
          dynamicQuery: Boolean(dynamicQueryPrefix),
          fetchSafetyIssue,
          targetExpression: target?.getText(sourceFile),
          parsedTarget,
          file,
          line: lineForIndex(content, tsNodeStart(node, sourceFile)),
          targetRange: target ? [tsNodeStart(target, sourceFile), target.end] : null,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return usages;
}

function staticJsxStringAttribute(tag, attributeName) {
  const attrRegex = new RegExp(`\\b${attributeName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(["'\`])((?:\\\\.|(?!\\3)[\\s\\S])*?)\\3\\s*\\})`);
  const match = attrRegex.exec(tag);
  if (!match) return undefined;
  return match[1] ?? match[2] ?? match[4] ?? null;
}

function collectNftMetadataImageUsageIssues(content, file) {
  const issues = [];
  const tagRegex = /<NftMetadataImage\b[^>]*>/g;
  const requiredProps = ["tokenId", "alt"];
  const forbiddenProps = ["sdk", "abi", "nftAddress", "src", "srcSet", "tokenUri", "tokenURI", "endpoint", "imageUrl", "cid", "path", "validationPath"];
  for (const tagMatch of content.matchAll(tagRegex)) {
    const tag = tagMatch[0];
    const missingProps = requiredProps.filter((prop) => !new RegExp(`\\b${prop}\\s*=`).test(tag));
    const presentForbiddenProps = forbiddenProps.filter((prop) => new RegExp(`\\b${prop}\\s*=`).test(tag));
    const hasSpreadProps = /\{\s*\.\.\./.test(tag);
    if (missingProps.length || presentForbiddenProps.length || hasSpreadProps) {
      issues.push(
        issue(
          BLOCKING,
          "media-policy/invalid-nft-metadata-image",
          "NftMetadataImage must receive only tokenId, alt, and safe image presentation props. It consumes the shared SDK context internally, and the runtime owns the Vault V2 nft() and NFT tokenURI() ABIs; caller-supplied sdk, ABI, nftAddress, tokenURI, endpoint, src, imageUrl, CID/path, and spread props are not allowed.",
          {
            file,
            line: lineForIndex(content, tagMatch.index ?? 0),
            missingProps,
            forbiddenProps: presentForbiddenProps,
            hasSpreadProps,
          },
        ),
      );
    }
  }
  return issues;
}

// The ExternalLink component from @/src/ui is the sanctioned way to send a user to
// a non-allowlisted external site: it intercepts navigation and shows a risk
// confirmation before opening the destination. Collect its usages so URL literals
// used only for ExternalLink navigation are not double-reported as endpoints.
function collectExternalLinkUsages(content, file) {
  const usages = [];
  const tagRegex = /<ExternalLink\b[^>]*>/g;
  for (const tagMatch of content.matchAll(tagRegex)) {
    const tag = tagMatch[0];
    const tagStart = tagMatch.index ?? 0;
    const url = staticJsxStringAttribute(tag, "url");
    const expressionMatch = /\burl\s*=\s*\{([\s\S]*?)\}/u.exec(tag);
    usages.push({
      url: typeof url === "string" ? url.trim() : url,
      urlExpression: expressionMatch ? expressionMatch[1].trim() : null,
      tagStart,
      tagEnd: tagStart + tag.length,
      file,
      line: lineForIndex(content, tagStart),
    });
  }
  return usages;
}

function collectExternalLinkI18nKeys(usages) {
  const keys = new Set();
  for (const usage of usages) {
    if (!usage.urlExpression) continue;
    const translationCallRegex = /(?:\bi18n\s*\.\s*)?\bt\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
    for (const match of usage.urlExpression.matchAll(translationCallRegex)) {
      if (match[2]) keys.add(match[2]);
    }
  }
  return keys;
}

function isIndexWithinRanges(index, ranges = []) {
  return ranges.some(([start, end]) => index >= start && index < end);
}

function isValidFolderName(folderName) {
  return (
    typeof folderName === "string" &&
    folderName.length >= FOLDER_NAME_MIN_LENGTH &&
    folderName.length <= FOLDER_NAME_MAX_LENGTH &&
    FOLDER_NAME_RE.test(folderName)
  );
}

function getManifestLocales(manifest) {
  if (!Array.isArray(manifest.i18n)) return [];
  return manifest.i18n.filter((locale) => typeof locale === "string" && locale.trim().length >= 2).map((locale) => locale.trim());
}

function isFolderNameRegistered(folderName) {
  const indexPath = path.join(ROOT, "src", "vaults", "index.ts");
  if (!fs.existsSync(indexPath)) return false;
  const content = fs.readFileSync(indexPath, "utf8");
  return content.includes(`./${folderName}/Component`) && content.includes(`./${folderName}/manifest.json`) && content.includes(`./${folderName}/i18n.json`);
}

function normalizeContractAddressExpression(expressionText) {
  return expressionText.replace(/\s+/g, "").toLowerCase();
}

function skipQuoted(content, index) {
  const quote = content[index];
  let escaped = false;
  for (let cursor = index + 1; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === quote) return cursor + 1;
  }
  return content.length;
}

function skipLineComment(content, index) {
  const end = content.indexOf("\n", index + 2);
  return end < 0 ? content.length : end + 1;
}

function skipBlockComment(content, index) {
  const end = content.indexOf("*/", index + 2);
  return end < 0 ? content.length : end + 2;
}

function blankPreservingNewlines(value) {
  return value.replace(/[^\n]/g, " ");
}

function stripCommentsForScanning(content) {
  let output = "";
  for (let cursor = 0; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      const end = skipQuoted(content, cursor);
      output += content.slice(cursor, end);
      cursor = end - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      const end = skipLineComment(content, cursor);
      output += blankPreservingNewlines(content.slice(cursor, end));
      cursor = end - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = skipBlockComment(content, cursor);
      output += blankPreservingNewlines(content.slice(cursor, end));
      cursor = end - 1;
      continue;
    }
    output += char;
  }
  return output;
}

function isIdentifierStart(char) {
  return /[$A-Z_a-z]/.test(char || "");
}

function isIdentifierPart(char) {
  return /[$\w]/.test(char || "");
}

function skipWhitespace(content, index) {
  let cursor = index;
  while (cursor < content.length) {
    const char = content[cursor];
    if (/\s/.test(char)) {
      cursor += 1;
      continue;
    }
    if (char === "/" && content[cursor + 1] === "/") {
      cursor = skipLineComment(content, cursor);
      continue;
    }
    if (char === "/" && content[cursor + 1] === "*") {
      cursor = skipBlockComment(content, cursor);
      continue;
    }
    break;
  }
  return cursor;
}

function findMatchingDelimiter(content, openIndex, openChar, closeChar) {
  let depth = 0;
  for (let cursor = openIndex; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }
    if (char === openChar) {
      depth += 1;
    } else if (char === closeChar) {
      depth -= 1;
      if (depth === 0) return cursor;
    }
  }
  return -1;
}

function findExpressionEnd(content, startIndex) {
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  for (let cursor = startIndex; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }
    if (char === "(") parenDepth += 1;
    if (char === ")") {
      if (parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) return cursor;
      parenDepth = Math.max(0, parenDepth - 1);
    }
    if (char === "{") braceDepth += 1;
    if (char === "}") {
      if (braceDepth === 0 && parenDepth === 0 && bracketDepth === 0) return cursor;
      braceDepth = Math.max(0, braceDepth - 1);
    }
    if (char === "[") bracketDepth += 1;
    if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if ((char === "," || char === ";") && parenDepth === 0 && braceDepth === 0 && bracketDepth === 0) return cursor;
  }
  return content.length;
}

function parseStaticStringLiteral(expressionText) {
  const trimmed = expressionText.trim();
  const quote = trimmed[0];
  if (quote !== "\"" && quote !== "'" && quote !== "`") return null;

  let escaped = false;
  let value = "";
  for (let cursor = 1; cursor < trimmed.length; cursor += 1) {
    const char = trimmed[cursor];
    if (escaped) {
      value += char;
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === quote) {
      if (quote === "`" && value.includes("${")) return null;
      return value;
    }
    value += char;
  }
  return null;
}

function splitTopLevelPlus(value) {
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let cursor = 0; cursor < value.length; cursor += 1) {
    const char = value[cursor];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(value, cursor) - 1;
      continue;
    }
    if (char === "(") parenDepth += 1;
    if (char === ")") parenDepth = Math.max(0, parenDepth - 1);
    if (char === "[") bracketDepth += 1;
    if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (char === "+" && parenDepth === 0 && bracketDepth === 0) {
      parts.push(value.slice(start, cursor));
      start = cursor + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

// Parse a single string literal only when it spans the entire trimmed text, so
// `"12".repeat(2)` or `"a" + b` are rejected rather than silently truncated to
// their first literal.
function parseWholeStringLiteral(expressionText) {
  const trimmed = stripExpressionDecorators(expressionText).trim();
  const value = parseStaticStringLiteral(trimmed);
  if (value === null) return null;
  const quote = trimmed[0];
  if (trimmed.length < 2 || trimmed[trimmed.length - 1] !== quote) return null;
  return value;
}

// Fold a string-concatenation expression such as `"0x" + "12" + "34"` into its
// literal value. Returns null if any operand is not a static string literal.
// This closes the "split a hardcoded value across `+` to dodge the single-literal
// regex" class of bypasses. Single literals fall through to parseWholeStringLiteral.
function foldConcatenatedStringText(expressionText) {
  const parts = splitTopLevelPlus(expressionText);
  if (parts.length === 1) return parseWholeStringLiteral(expressionText);
  let value = "";
  for (const part of parts) {
    const literal = parseWholeStringLiteral(part);
    if (literal === null) return null;
    value += literal;
  }
  return value;
}

function createTsSourceFile(file, content) {
  const scriptKind = file.endsWith(".tsx") || file.endsWith(".jsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind);
}

function collectSourceSyntaxIssues(file, content) {
  const sourceFile = createTsSourceFile(file, content);
  const seen = new Set();
  const issues = [];
  for (const diagnostic of sourceFile.parseDiagnostics) {
    const start = diagnostic.start ?? 0;
    const position = sourceFile.getLineAndCharacterOfPosition(start);
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    const key = `${diagnostic.code}:${start}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push(
      issue(BLOCKING, "source-syntax/invalid-typescript", `TypeScript/TSX syntax error TS${diagnostic.code}: ${message}`, {
        file,
        line: position.line + 1,
        column: position.character + 1,
        diagnosticCode: diagnostic.code,
      }),
    );
  }
  return issues;
}

function unwrapTsExpression(node) {
  if (!node) return node;
  let current = node;
  while (current) {
    if (
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isTypeAssertionExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
  return node;
}

function tsPropertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function tsStaticStringValue(expression) {
  if (!expression) return null;
  const unwrapped = unwrapTsExpression(expression);
  if (ts.isStringLiteral(unwrapped) || ts.isNoSubstitutionTemplateLiteral(unwrapped)) return unwrapped.text;
  return null;
}

function tsObjectPropertyInitializer(objectLiteral, propertyName) {
  for (const property of objectLiteral.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    if (tsPropertyNameText(property.name) === propertyName) return property.initializer;
  }
  return null;
}

function tsArrayLiteralFromExpression(expression) {
  if (!expression) return null;
  const unwrapped = unwrapTsExpression(expression);
  return ts.isArrayLiteralExpression(unwrapped) ? unwrapped : null;
}

function tsIdentifierText(expression) {
  if (!expression) return null;
  const unwrapped = unwrapTsExpression(expression);
  return ts.isIdentifier(unwrapped) ? unwrapped.text : null;
}

function splitTopLevelCommaSeparated(value) {
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let cursor = 0; cursor < value.length; cursor += 1) {
    const char = value[cursor];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(value, cursor) - 1;
      continue;
    }
    if (char === "(") parenDepth += 1;
    if (char === ")") parenDepth = Math.max(0, parenDepth - 1);
    if (char === "[") bracketDepth += 1;
    if (char === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    if (char === "," && parenDepth === 0 && bracketDepth === 0) {
      const part = value.slice(start, cursor).trim();
      if (part) parts.push(part);
      start = cursor + 1;
    }
  }
  const tail = value.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseHumanReadableFunctionOutputs(signature) {
  const nameMatch = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/u.exec(signature);
  if (!nameMatch) return null;
  const returnsMatch = /\breturns\s*\(/u.exec(signature);
  if (!returnsMatch) return { functionName: nameMatch[1], outputCount: 0 };
  const openIndex = returnsMatch.index + returnsMatch[0].length - 1;
  const closeIndex = findMatchingDelimiter(signature, openIndex, "(", ")");
  if (closeIndex < 0) return null;
  const outputText = signature.slice(openIndex + 1, closeIndex).trim();
  return {
    functionName: nameMatch[1],
    outputCount: outputText ? splitTopLevelCommaSeparated(outputText).length : 0,
  };
}

function objectAbiFunctionOutputCount(objectLiteral) {
  const typeValue = tsStaticStringValue(tsObjectPropertyInitializer(objectLiteral, "type") ?? objectLiteral);
  const functionName = tsStaticStringValue(tsObjectPropertyInitializer(objectLiteral, "name") ?? objectLiteral);
  if (typeValue !== "function" || !functionName) return null;
  const outputs = tsArrayLiteralFromExpression(tsObjectPropertyInitializer(objectLiteral, "outputs") ?? objectLiteral);
  return { functionName, outputCount: outputs ? outputs.elements.length : 0 };
}

function collectAbiFunctionOutputCounts(vaultDir) {
  const abiPath = path.join(vaultDir, "VaultABI.ts");
  const byAbiVariable = new Map();
  if (!fs.existsSync(abiPath)) return byAbiVariable;
  const content = fs.readFileSync(abiPath, "utf8");
  const source = createTsSourceFile("VaultABI.ts", content);

  function record(abiName, functionName, outputCount) {
    if (!abiName || !functionName || typeof outputCount !== "number") return;
    const byFunction = byAbiVariable.get(abiName) ?? new Map();
    byFunction.set(functionName, outputCount);
    byAbiVariable.set(abiName, byFunction);
  }

  function abiArrayFromInitializer(initializer) {
    const unwrapped = unwrapTsExpression(initializer);
    if (ts.isArrayLiteralExpression(unwrapped)) return unwrapped;
    if (ts.isCallExpression(unwrapped) && tsIdentifierText(unwrapped.expression) === "parseAbi") {
      return tsArrayLiteralFromExpression(unwrapped.arguments[0]);
    }
    return null;
  }

  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const abiArray = abiArrayFromInitializer(node.initializer);
      if (abiArray) {
        for (const element of abiArray.elements) {
          const entry = unwrapTsExpression(element);
          if (ts.isStringLiteral(entry) || ts.isNoSubstitutionTemplateLiteral(entry)) {
            const parsed = parseHumanReadableFunctionOutputs(entry.text);
            if (parsed) record(node.name.text, parsed.functionName, parsed.outputCount);
          } else if (ts.isObjectLiteralExpression(entry)) {
            const parsed = objectAbiFunctionOutputCount(entry);
            if (parsed) record(node.name.text, parsed.functionName, parsed.outputCount);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return byAbiVariable;
}

function typeReferenceNameText(typeNode) {
  if (!typeNode) return null;
  if (!ts.isTypeReferenceNode(typeNode)) return null;
  const typeName = typeNode.typeName;
  if (ts.isIdentifier(typeName)) return typeName.text;
  return typeName.getText();
}

function unwrapTsTypeNode(typeNode) {
  let current = typeNode;
  while (current) {
    if (ts.isParenthesizedTypeNode(current)) {
      current = current.type;
      continue;
    }
    return current;
  }
  return typeNode;
}

function isObjectResultTypeNode(typeNode, objectTypeNames) {
  const current = unwrapTsTypeNode(typeNode);
  if (!current) return false;
  if (ts.isTypeLiteralNode(current)) return true;
  if (ts.isTupleTypeNode(current) || ts.isArrayTypeNode(current)) return false;
  if (ts.isTypeOperatorNode(current)) return isObjectResultTypeNode(current.type, objectTypeNames);
  if (ts.isUnionTypeNode(current) || ts.isIntersectionTypeNode(current)) {
    return current.types.some((item) => isObjectResultTypeNode(item, objectTypeNames));
  }
  if (ts.isTypeReferenceNode(current)) {
    const name = typeReferenceNameText(current);
    if (name && objectTypeNames.has(name)) return true;
    if (name === "Record") return true;
    if (["Readonly", "Partial", "Required"].includes(name || "")) {
      return Boolean(current.typeArguments?.some((item) => isObjectResultTypeNode(item, objectTypeNames)));
    }
  }
  return false;
}

function collectObjectResultTypeNames(source) {
  const objectTypeNames = new Set();
  const aliases = [];

  function visit(node) {
    if (ts.isInterfaceDeclaration(node)) {
      objectTypeNames.add(node.name.text);
    } else if (ts.isTypeAliasDeclaration(node)) {
      aliases.push(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(source);

  let changed = true;
  while (changed) {
    changed = false;
    for (const alias of aliases) {
      if (objectTypeNames.has(alias.name.text)) continue;
      if (isObjectResultTypeNode(alias.type, objectTypeNames)) {
        objectTypeNames.add(alias.name.text);
        changed = true;
      }
    }
  }

  return objectTypeNames;
}

function callExpressionMethodName(expression) {
  const unwrapped = unwrapTsExpression(expression);
  if (ts.isPropertyAccessExpression(unwrapped)) return unwrapped.name.text;
  if (ts.isIdentifier(unwrapped)) return unwrapped.text;
  return null;
}

function collectMultipleOutputObjectReadIssues(content, file, abiFunctionOutputCounts) {
  const issues = [];
  if (!abiFunctionOutputCounts.size) return issues;
  const source = createTsSourceFile(file, content);
  const objectTypeNames = collectObjectResultTypeNames(source);

  function visit(node) {
    if (ts.isCallExpression(node) && callExpressionMethodName(node.expression) === "readContract" && node.typeArguments?.length) {
      const resultType = node.typeArguments[0];
      if (!isObjectResultTypeNode(resultType, objectTypeNames)) {
        ts.forEachChild(node, visit);
        return;
      }
      const request = unwrapTsExpression(node.arguments[0]);
      if (!request || !ts.isObjectLiteralExpression(request)) {
        ts.forEachChild(node, visit);
        return;
      }
      const abiName = tsIdentifierText(tsObjectPropertyInitializer(request, "abi") ?? request);
      const functionName = tsStaticStringValue(tsObjectPropertyInitializer(request, "functionName") ?? request);
      const outputCount = abiName && functionName ? abiFunctionOutputCounts.get(abiName)?.get(functionName) : undefined;
      if (typeof outputCount === "number" && outputCount > 1) {
        issues.push(
          issue(
            BLOCKING,
            "contract-abi/multiple-outputs-require-tuple-read",
            `sdk.readContract<${resultType.getText(source)}> reads ${functionName} from ${abiName}, but that ABI method returns ${outputCount} values. viem returns a tuple array for multiple outputs; map tuple indexes into object state after the read.`,
            { file, line: lineForIndex(content, node.getStart(source)) },
          ),
        );
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(source);
  return issues;
}

function collectTxButtonStateIssues(content, file) {
  const issues = [];
  const source = createTsSourceFile(file, content);
  const setters = new Set();

  function report(value, node) {
    if (!value || TX_BUTTON_STATES.has(value)) return;
    issues.push(
      issue(
        BLOCKING,
        "ui/invalid-tx-button-state",
        `TxButtonState "${value}" is not supported. Use one of: ${TX_BUTTON_STATE_LIST}.`,
        { file, line: lineForIndex(content, node.getStart(source)), state: value },
      ),
    );
  }

  function jsxStateValue(initializer) {
    if (!initializer) return null;
    if (ts.isStringLiteral(initializer)) return initializer.text;
    if (ts.isJsxExpression(initializer)) return tsStaticStringValue(initializer.expression);
    return null;
  }

  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name) && node.initializer) {
      const initializer = unwrapTsExpression(node.initializer);
      if (ts.isCallExpression(initializer) && callExpressionMethodName(initializer.expression) === "useState" && typeReferenceNameText(initializer.typeArguments?.[0]) === "TxButtonState") {
        report(tsStaticStringValue(initializer.arguments[0]), initializer);
        const setter = node.name.elements[1]?.name;
        if (setter && ts.isIdentifier(setter)) setters.add(setter.text);
      }
    }

    if (ts.isCallExpression(node)) {
      const expression = unwrapTsExpression(node.expression);
      if (ts.isIdentifier(expression) && setters.has(expression.text)) {
        report(tsStaticStringValue(node.arguments[0]), node);
      }
    }

    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && jsxTagNameText(node.tagName)?.endsWith("TxButton")) {
      for (const attribute of node.attributes.properties) {
        if (ts.isJsxAttribute(attribute) && ts.isIdentifier(attribute.name) && attribute.name.text === "state") {
          report(jsxStateValue(attribute.initializer), attribute);
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(source);
  return issues;
}

function hasBalancedOuterParens(value) {
  if (!value.startsWith("(") || !value.endsWith(")")) return false;
  return findMatchingDelimiter(value, 0, "(", ")") === value.length - 1;
}

function stripExpressionDecorators(expressionText) {
  let current = expressionText.trim();
  let changed = true;
  while (changed) {
    changed = false;
    if (hasBalancedOuterParens(current)) {
      current = current.slice(1, -1).trim();
      changed = true;
    }
    const withoutNonNull = current.replace(/!\s*$/, "").trim();
    if (withoutNonNull !== current) {
      current = withoutNonNull;
      changed = true;
    }
    const withoutAsConst = current.replace(/\s+as\s+const\s*$/u, "").trim();
    if (withoutAsConst !== current) {
      current = withoutAsConst;
      changed = true;
    }
    const withoutAssertion = current.replace(/\s+(?:as|satisfies)\s+[^,;)}\]]+$/u, "").trim();
    if (withoutAssertion !== current) {
      current = withoutAssertion;
      changed = true;
    }
  }
  return current;
}

function collectAddressConstants(content) {
  const constants = new Map();

  for (let cursor = 0; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }
    const declaration = /^(?:const|let|var)\b/u.exec(content.slice(cursor));
    if (!declaration) continue;
    cursor += declaration[0].length;
    cursor = skipWhitespace(content, cursor);
    if (!isIdentifierStart(content[cursor])) continue;
    let nameEnd = cursor + 1;
    while (isIdentifierPart(content[nameEnd])) nameEnd += 1;
    const name = content.slice(cursor, nameEnd);
    cursor = skipWhitespace(content, nameEnd);
    if (content[cursor] === ":") {
      cursor = findExpressionEnd(content, cursor + 1);
      cursor = skipWhitespace(content, cursor);
    }
    if (content[cursor] !== "=") continue;
    const valueStart = skipWhitespace(content, cursor + 1);
    const valueEnd = findExpressionEnd(content, valueStart);
    const literal = foldConcatenatedStringText(stripExpressionDecorators(content.slice(valueStart, valueEnd)));
    const normalized = normalizeAddress(literal);
    if (normalized) constants.set(name, normalized);
    cursor = valueEnd;
  }

  return constants;
}

function resolveAddressExpressionText(expressionText, addressConstants) {
  const expression = stripExpressionDecorators(expressionText);
  const literal = foldConcatenatedStringText(expression);
  if (literal !== null) return normalizeAddress(literal);
  if (/^[$A-Z_a-z][$\w]*$/u.test(expression)) {
    return addressConstants.get(expression) ?? null;
  }
  return null;
}

function readObjectKey(content, index) {
  let cursor = skipWhitespace(content, index);
  const quote = content[cursor];
  if (quote === "\"" || quote === "'" || quote === "`") {
    const end = skipQuoted(content, cursor);
    const key = parseStaticStringLiteral(content.slice(cursor, end));
    return { key, end };
  }
  if (!isIdentifierStart(content[cursor])) return null;
  const start = cursor;
  cursor += 1;
  while (isIdentifierPart(content[cursor])) cursor += 1;
  return { key: content.slice(start, cursor), end: cursor };
}

function extractObjectPropertyExpression(objectText, propertyName) {
  let cursor = objectText[0] === "{" ? 1 : 0;
  const objectEnd = objectText[0] === "{" ? objectText.length - 1 : objectText.length;

  while (cursor < objectEnd) {
    cursor = skipWhitespace(objectText, cursor);
    if (objectText[cursor] === ",") {
      cursor += 1;
      continue;
    }
    const parsedKey = readObjectKey(objectText, cursor);
    if (!parsedKey) {
      cursor += 1;
      continue;
    }
    cursor = skipWhitespace(objectText, parsedKey.end);
    if (objectText[cursor] !== ":") {
      cursor += 1;
      continue;
    }
    const valueStart = skipWhitespace(objectText, cursor + 1);
    const valueEnd = findExpressionEnd(objectText, valueStart);
    if (parsedKey.key === propertyName) {
      return {
        text: objectText.slice(valueStart, valueEnd).trim(),
        index: valueStart,
      };
    }
    cursor = valueEnd;
  }

  return null;
}

function skipTypeArguments(content, index) {
  let cursor = skipWhitespace(content, index);
  if (content[cursor] !== "<") return cursor;
  let depth = 0;
  for (; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }
    if (char === "<") depth += 1;
    if (char === ">") {
      depth -= 1;
      if (depth === 0) return cursor + 1;
    }
  }
  return index;
}

function findSdkContractCalls(content) {
  const calls = [];

  for (let cursor = 0; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }

    const methodMatch = CONTRACT_INTERACTION_METHOD_RE.exec(content.slice(cursor));
    if (!methodMatch) continue;
    const before = content[cursor - 1];
    if (isIdentifierPart(before)) continue;

    const methodName = methodMatch[0];
    let callCursor = skipTypeArguments(content, cursor + methodName.length);
    callCursor = skipWhitespace(content, callCursor);
    if (content[callCursor] !== "(") continue;
    const argumentStart = skipWhitespace(content, callCursor + 1);
    if (content[argumentStart] !== "{") continue;
    const objectEnd = findMatchingDelimiter(content, argumentStart, "{", "}");
    if (objectEnd < 0) continue;
    calls.push({
      methodName,
      objectStart: argumentStart,
      objectText: content.slice(argumentStart, objectEnd + 1),
    });
    cursor = objectEnd;
  }

  return calls;
}

function collectDynamicImportIssues(content, file) {
  const issues = [];
  for (let cursor = 0; cursor < content.length; cursor += 1) {
    const char = content[cursor];
    const next = content[cursor + 1];
    if (char === "\"" || char === "'" || char === "`") {
      cursor = skipQuoted(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "/") {
      cursor = skipLineComment(content, cursor) - 1;
      continue;
    }
    if (char === "/" && next === "*") {
      cursor = skipBlockComment(content, cursor) - 1;
      continue;
    }
    if (content.startsWith("import", cursor)) {
      const before = content[cursor - 1];
      const after = content[cursor + "import".length];
      if (isIdentifierPart(before) || isIdentifierPart(after)) continue;
      const openParenIndex = skipWhitespace(content, cursor + "import".length);
      if (content[openParenIndex] === "(") {
        const targetStart = skipWhitespace(content, openParenIndex + 1);
        const targetEnd = findExpressionEnd(content, targetStart);
        const specifier = content.slice(targetStart, targetEnd).trim() || "<dynamic>";
        issues.push(
          issue(BLOCKING, "imports-and-dependencies/dynamic-import", `Dynamic import ${specifier} is not allowed inside a Vault package.`, {
            file,
            line: lineForIndex(content, cursor),
          }),
        );
      }
    }
  }

  return issues;
}

function extractStaticJsxStringProp(tagText, propName) {
  const staticPropRegex = new RegExp(
    String.raw`\b${propName}\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\})`,
    "u",
  );
  const match = staticPropRegex.exec(tagText);
  if (match) {
    return {
      value: match.slice(1).find((item) => item !== undefined) ?? "",
      dynamic: false,
      present: true,
    };
  }
  const propRegex = new RegExp(String.raw`\b${propName}\s*=`, "u");
  return propRegex.test(tagText) ? { value: null, dynamic: true, present: true } : { value: null, dynamic: false, present: false };
}

function collectReviewedFrameIssues(content, file, declaredFrames) {
  const issues = [];
  const tagRegex = /<ReviewedFrame\b[\s\S]*?(?:\/>|>)/g;
  const matches = [...content.matchAll(tagRegex)];
  if (matches.length > MAX_REVIEWED_FRAMES_PER_VAULT) {
    issues.push(
      issue(
        BLOCKING,
        "frame-policy/too-many-reviewed-frames",
        "A Vault UI may render at most one ReviewedFrame.",
        { file, line: lineForIndex(content, matches[MAX_REVIEWED_FRAMES_PER_VAULT].index ?? -1) },
      ),
    );
  }
  for (const match of matches) {
    const tagText = match[0];
    const line = lineForIndex(content, match.index ?? -1);
    const frameId = extractStaticJsxStringProp(tagText, "frameId");
    const provider = extractStaticJsxStringProp(tagText, "provider");
    const src = extractStaticJsxStringProp(tagText, "src");
    const title = extractStaticJsxStringProp(tagText, "title");

    if (/\bsrcDoc\s*=/.test(tagText)) {
      issues.push(
        issue(
          BLOCKING,
          "frame-policy/invalid-reviewed-frame-usage",
          "ReviewedFrame must use a reviewed provider src URL and must not use srcDoc.",
          { file, line },
        ),
      );
      continue;
    }
    if (!frameId.present || frameId.dynamic || !provider.present || provider.dynamic || !title.present || title.dynamic) {
      issues.push(
        issue(
          BLOCKING,
          "frame-policy/invalid-reviewed-frame-usage",
          "ReviewedFrame must include static string literal frameId, provider, and title props.",
          { file, line },
        ),
      );
      continue;
    }
    if (!src.present || src.dynamic) {
      issues.push(
        issue(
          BLOCKING,
          "frame-policy/dynamic-frame-src",
          "ReviewedFrame src must be a complete static string literal. Do not compose provider, path, or query params at runtime.",
          { file, line },
        ),
      );
      continue;
    }

    const normalizedSrc = normalizeFrameSrc(src.value);
    const declaredFrame = declaredFrames.get(frameId.value);
    if (!normalizedSrc || !declaredFrame || declaredFrame.provider !== provider.value || declaredFrame.src !== normalizedSrc) {
      issues.push(
        issue(
          BLOCKING,
          "frame-policy/undeclared-frame-src",
          `ReviewedFrame ${frameId.value || "<missing>"} src must exactly match manifest.externalFrames with the same frameId and provider.`,
          { file, line },
        ),
      );
    }
  }
  return issues;
}

function isApprovedContractAddressExpression(expressionText) {
  const normalized = normalizeContractAddressExpression(expressionText);
  if (!normalized) return false;
  if (FORBIDDEN_CONTRACT_ADDRESS_KEYWORD_RE.test(normalized)) return false;
  if (normalized.includes("context.vaultaddress") || normalized.includes("context.tokenaddress") || normalized.includes("context.factoryaddress")) return true;
  if (normalized.includes("sdk.context.vaultaddress") || normalized.includes("sdk.context.tokenaddress") || normalized.includes("sdk.context.factoryaddress")) return true;
  return APPROVED_CONTRACT_ADDRESS_KEYWORD_RE.test(normalized);
}

function collectContractInteractionIssues(content, file, contractPolicy) {
  const issues = [];
  const addressConstants = collectAddressConstants(content);
  const resolvedHandles = collectResolvedHandles(content, file);

  for (const call of findSdkContractCalls(content)) {
    const contractProperty = extractObjectPropertyExpression(call.objectText, "contract");
    const addressProperty = extractObjectPropertyExpression(call.objectText, "address");
    const functionNameProperty = extractObjectPropertyExpression(call.objectText, "functionName");
    const functionName = functionNameProperty ? parseStaticStringLiteral(stripExpressionDecorators(functionNameProperty.text)) : null;
    const resolvedAddress = addressProperty ? resolveAddressExpressionText(addressProperty.text, addressConstants) : null;
    const isDeclaredExternalAddress = Boolean(resolvedAddress && contractPolicy.external.has(resolvedAddress));

    if (functionName && FORBIDDEN_UI_OPERATOR_FUNCTION_NAMES.has(functionName)) {
      issues.push(
        issue(
          BLOCKING,
          "contract-boundary/operator-method-exposed",
          `${call.methodName} exposes operator/admin method ${functionName}. Custom Vault UI must not expose config methods such as setConfig, setSwapPath, or setSplit.`,
          {
            file,
            line: lineForIndex(content, call.objectStart + functionNameProperty.index),
            functionName,
          },
        ),
      );
    }

    if (contractProperty && resolvedHandles.has(contractProperty.text.trim())) continue;
    if (contractPolicy.app && contractProperty && !addressProperty) continue;
    if (contractProperty) {
      const contractLabel = parseStaticStringLiteral(stripExpressionDecorators(contractProperty.text));
      if (contractLabel === null) {
        issues.push(
          issue(BLOCKING, "contract-boundary/disallowed-contract-label", `${call.methodName} contract label must be a simple string literal classified as vault/token/nft.`, {
            file,
            line: lineForIndex(content, call.objectStart + contractProperty.index),
          }),
        );
      } else if (!isDeclaredExternalAddress && !APPROVED_CONTRACT_LABEL_RE.test(contractLabel)) {
        issues.push(
          issue(BLOCKING, "contract-boundary/disallowed-contract-label", `${call.methodName} target "${contractLabel}" is outside the allowed vault/token/nft boundary.`, {
            file,
            line: lineForIndex(content, call.objectStart + contractProperty.index),
          }),
        );
      }
    } else if (!contractPolicy.app && CONTRACT_LABEL_REQUIRED_METHODS.has(call.methodName)) {
      issues.push(
        issue(BLOCKING, "contract-boundary/missing-contract-label", `${call.methodName} call is missing a contract label.`, {
          file,
          line: lineForIndex(content, call.objectStart),
        }),
      );
    }

    if (!addressProperty) continue;
    if (resolvedAddress) {
      if (!contractPolicy.all.has(resolvedAddress)) {
        issues.push(
          issue(
            BLOCKING,
            "contract-boundary/undeclared-contract-address",
            `${call.methodName} uses fixed contract address ${resolvedAddress}, but it is not a runtime Vault/token/factory address and is not declared in manifest match.bindings[].externalContracts.`,
            {
              file,
              line: lineForIndex(content, call.objectStart + addressProperty.index),
            },
          ),
        );
      }
    } else {
      if (["simulateContract", "writeContract"].includes(call.methodName) && !/\bcontext\.(?:vaultAddress|tokenAddress|factoryAddress)\b/.test(addressProperty.text)) {
        issues.push(issue("warning", "manual-review/legacy-derived-write-target", "Raw derived write target must migrate to a reviewed resolvedContracts handle before strict production rollout.", { file, line: lineForIndex(content, call.objectStart), addressSource: addressProperty.text }));
      }
      if (!isApprovedContractAddressExpression(addressProperty.text)) {
      issues.push(
        issue(
          BLOCKING,
          "contract-boundary/undeclared-contract-address",
          `${call.methodName} address source ${addressProperty.text} is outside the allowed Vault/token/factory runtime boundary. Fixed external contract targets must be declared in manifest match.bindings[].externalContracts.`,
          {
            file,
            line: lineForIndex(content, call.objectStart + addressProperty.index),
          },
        ),
      );
      }
    }
  }

  return issues;
}

const INJECTED_WALLET_GLOBAL_IDENTIFIERS = new Set([
  "ethereum",
  "BinanceChain",
  "tronWeb",
  "okxwallet",
  "trustwallet",
  "coinbaseWalletExtension",
]);
const BROWSER_GLOBAL_ROOTS = new Set(["window", "globalThis", "global", "self", "document", "navigator"]);

function tsNodeStart(node, sourceFile) {
  try {
    return node.getStart(sourceFile);
  } catch {
    return node.pos;
  }
}

function isValueReferenceIdentifier(node) {
  const parent = node.parent;
  if (!parent) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isQualifiedName(parent) && parent.right === node) return false;
  if (ts.isTypeReferenceNode(parent) && parent.typeName === node) return false;
  if (ts.isTypeQueryNode(parent)) return false;
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node
  ) {
    return false;
  }
  if (ts.isBindingElement(parent) && (parent.name === node || parent.propertyName === node)) return false;
  if ((ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent)) && parent.name === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isNamespaceImport(parent) || ts.isImportClause(parent)) return false;
  return true;
}

function collectIdentifierNamesFromText(text) {
  const names = new Set();
  if (typeof text !== "string") return names;
  for (const match of text.matchAll(/\b[$A-Z_a-z][$\w]*\b/g)) names.add(match[0]);
  return names;
}

function collectValueIdentifierNames(node) {
  const names = new Set();
  const visit = (current) => {
    if (ts.isIdentifier(current) && isValueReferenceIdentifier(current)) names.add(current.text);
    ts.forEachChild(current, visit);
  };
  if (node) visit(node);
  return names;
}

function collectVariableDeclarations(sourceFile) {
  const declarations = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && !declarations.has(node.name.text)) {
      declarations.set(node.name.text, node.initializer);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return declarations;
}

function collectExternalLinkUrlSourceRanges(content, file, usages) {
  const pending = [];
  for (const usage of usages) {
    if (usage.urlExpression) pending.push(...collectIdentifierNamesFromText(usage.urlExpression));
  }
  if (pending.length === 0) return [];

  let sourceFile;
  try {
    sourceFile = createTsSourceFile(file, content);
  } catch {
    return [];
  }

  const declarations = collectVariableDeclarations(sourceFile);
  const ranges = [];
  const seen = new Set();
  while (pending.length > 0) {
    const name = pending.pop();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const initializer = declarations.get(name);
    if (!initializer) continue;
    ranges.push([tsNodeStart(initializer, sourceFile), initializer.end]);
    for (const dependency of collectValueIdentifierNames(initializer)) {
      if (!seen.has(dependency)) pending.push(dependency);
    }
  }
  return ranges;
}

// Fold a static string expression using the TypeScript AST. Handles single
// literals, template literals with only static spans, `+` concatenation,
// Array.join / String.concat / String.fromCharCode, and (with varMap) simple
// const-bound string identifiers. Returns null when any part is not static.
function foldTsStaticString(node, varMap) {
  if (!node) return null;
  const current = unwrapTsExpression(node);
  if (ts.isStringLiteral(current) || ts.isNoSubstitutionTemplateLiteral(current)) return current.text;
  if (ts.isIdentifier(current)) return varMap && varMap.has(current.text) ? varMap.get(current.text) : null;
  if (ts.isTemplateExpression(current)) {
    let out = current.head.text;
    for (const span of current.templateSpans) {
      const value = foldTsStaticString(span.expression, varMap);
      if (value === null) return null;
      out += value + span.literal.text;
    }
    return out;
  }
  if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = foldTsStaticString(current.left, varMap);
    const right = foldTsStaticString(current.right, varMap);
    if (left === null || right === null) return null;
    return left + right;
  }
  if (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
    const method = current.expression.name.text;
    if (method === "join") {
      const array = unwrapTsExpression(current.expression.expression);
      if (ts.isArrayLiteralExpression(array)) {
        const separator = current.arguments.length === 0 ? "," : foldTsStaticString(current.arguments[0], varMap);
        if (separator === null) return null;
        const parts = [];
        for (const element of array.elements) {
          const value = foldTsStaticString(element, varMap);
          if (value === null) return null;
          parts.push(value);
        }
        return parts.join(separator);
      }
    } else if (method === "concat") {
      const base = foldTsStaticString(current.expression.expression, varMap);
      if (base === null) return null;
      let out = base;
      for (const argument of current.arguments) {
        const value = foldTsStaticString(argument, varMap);
        if (value === null) return null;
        out += value;
      }
      return out;
    } else if (method === "fromCharCode") {
      const object = unwrapTsExpression(current.expression.expression);
      if (ts.isIdentifier(object) && object.text === "String") {
        let out = "";
        for (const argument of current.arguments) {
          const unwrapped = unwrapTsExpression(argument);
          if (ts.isNumericLiteral(unwrapped)) out += String.fromCharCode(Number(unwrapped.text));
          else return null;
        }
        return out;
      }
    }
  }
  return null;
}

function collectStaticStringVarMap(sourceFile) {
  const map = new Map();
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name && ts.isIdentifier(node.name) && node.initializer) {
      const value = foldTsStaticString(node.initializer, null);
      if (value !== null && !map.has(node.name.text)) map.set(node.name.text, value);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return map;
}

function getStaticBrowserMemberPath(node, varMap, browserAliases = new Map()) {
  if (!node) return null;
  const current = unwrapTsExpression(node);
  if (ts.isIdentifier(current)) {
    if (BROWSER_GLOBAL_ROOTS.has(current.text)) return [current.text];
    return browserAliases.get(current.text) ?? null;
  }
  if (ts.isConditionalExpression(current)) {
    return getStaticBrowserMemberPath(current.whenTrue, varMap, browserAliases) ?? getStaticBrowserMemberPath(current.whenFalse, varMap, browserAliases);
  }
  if (ts.isPropertyAccessExpression(current)) {
    const parentPath = getStaticBrowserMemberPath(current.expression, varMap, browserAliases);
    return parentPath ? [...parentPath, current.name.text] : null;
  }
  if (ts.isElementAccessExpression(current)) {
    const parentPath = getStaticBrowserMemberPath(current.expression, varMap, browserAliases);
    const key = foldTsStaticString(current.argumentExpression, varMap);
    return parentPath && key !== null ? [...parentPath, key] : null;
  }
  return null;
}

function collectStaticBrowserAliases(sourceFile, varMap) {
  const aliases = new Map();
  for (let pass = 0; pass < 4; pass += 1) {
    let changed = false;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && !aliases.has(node.name.text)) {
        const path = getStaticBrowserMemberPath(node.initializer, varMap, aliases);
        if (path) {
          aliases.set(node.name.text, path);
          changed = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    if (!changed) break;
  }
  return aliases;
}

function isClipboardMemberPath(memberPath) {
  const navigatorIndex = memberPath?.indexOf("navigator") ?? -1;
  return navigatorIndex >= 0 && memberPath[navigatorIndex + 1] === "clipboard";
}

// Inspect a fully resolved string value for a hardcoded address, unsafe scheme,
// or undeclared external URL. Shared by the AST composite-string scan and the
// i18n.json value scan so obfuscated payloads are caught wherever they resolve.
function scanResolvedStringForResources(value, ctx, copyText = false) {
  if (typeof value !== "string" || !value) return null;
  const addressMatch = copyText ? null : /0x[a-fA-F0-9]{40}\b/.exec(value);
  if (addressMatch) {
    const normalized = normalizeAddress(addressMatch[0]);
    if (!normalized || !ctx.contractPolicy.all.has(normalized)) {
      return {
        ruleId: "security/hardcoded-address",
        message: `Hardcoded address ${addressMatch[0]} assembled from string fragments is not allowed. Use runtime context addresses or declare external contract targets in manifest match.bindings[].externalContracts.`,
      };
    }
  }
  for (const schemeMatch of value.matchAll(/(?:javascript|vbscript|data):/gi)) {
    if (copyText && schemeMatch[0].toLowerCase() === "data:" && isCopyTextDataProperty(value, schemeMatch.index)) continue;
    return {
      ruleId: "endpoint-policy/undeclared-url",
      message: `Unsafe ${schemeMatch[0]} resource assembled from string fragments is not allowed inside Vault source.`,
    };
  }
  const urlMatch = copyText ? null : /(?:https?:\/\/|wss?:\/\/|ipfs:\/\/|ar:\/\/)[^\s"'`<>)]+/i.exec(value);
  if (urlMatch) {
    const url = sanitizeUrlLiteral(urlMatch[0]);
    if (!isAllowlistedExternalUrl(url, ctx.declaredFrames)) {
      return {
        ruleId: "endpoint-policy/undeclared-url",
        message: `URL ${url} assembled from string fragments is not an approved non-fetch resource. manifest.endpoints authorizes only direct static HTTPS fetch(...) targets.`,
      };
    }
  }
  return null;
}

// AST-based obfuscation-resistant security pass. Complements the line-regex
// checks by folding constant expressions and inspecting semantic node shapes,
// so aliasing, comma-operator, computed-member, and string-concatenation
// bypasses of the regex layer are still caught.
function collectAstSecurityIssues(content, file, ctx) {
  const issues = [];
  let sourceFile;
  try {
    sourceFile = createTsSourceFile(file, content);
  } catch {
    return issues;
  }
  const varMap = collectStaticStringVarMap(sourceFile);
  const browserAliases = collectStaticBrowserAliases(sourceFile, varMap);
  const seen = new Set();
  const add = (ruleId, message, node) => {
    const line = lineForIndex(content, tsNodeStart(node, sourceFile));
    const key = `${ruleId}:${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    issues.push(issue(BLOCKING, ruleId, message, { file, line }));
  };

  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const memberPath = getStaticBrowserMemberPath(node, varMap, browserAliases);
      if (isClipboardMemberPath(memberPath)) {
        add("forbidden-api/clipboard", "Clipboard access and programmatic copy are not allowed inside Vault components, including aliased or computed browser-global access.", node);
      }
    }

    if (ts.isIdentifier(node) && isValueReferenceIdentifier(node)) {
      if (node.text === "eval") {
        add("forbidden-api/eval", "eval is not allowed inside Vault components, including aliased or indirect (0, eval) usage.", node);
      } else if (INJECTED_WALLET_GLOBAL_IDENTIFIERS.has(node.text)) {
        add("forbidden-api/direct-window-ethereum", `Direct injected wallet provider reference (${node.text}) is not allowed inside Vault components.`, node);
      } else if (node.text === "Function") {
        const parent = node.parent;
        const directConstruct = (ts.isNewExpression(parent) && parent.expression === node) || (ts.isCallExpression(parent) && parent.expression === node);
        if (!directConstruct) {
          add("forbidden-api/function-constructor", "Referencing the Function constructor as a value is not allowed inside Vault components.", node);
        }
      }
    }

    if (ts.isElementAccessExpression(node)) {
      const key = foldTsStaticString(node.argumentExpression, varMap);
      if (key === "constructor") {
        add("forbidden-api/function-constructor", "Computed .constructor access is a Function-constructor escape and is not allowed.", node);
      } else if (key === "innerHTML" || key === "outerHTML" || key === "insertAdjacentHTML") {
        add("forbidden-api/script", "Computed HTML injection member access is not allowed inside Vault components.", node);
      } else if (key !== null && INJECTED_WALLET_GLOBAL_IDENTIFIERS.has(key)) {
        add("forbidden-api/direct-window-ethereum", "Computed injected wallet provider access is not allowed inside Vault components.", node);
      }
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "constructor" &&
      ts.isCallExpression(node.parent) &&
      node.parent.expression === node
    ) {
      add("forbidden-api/function-constructor", "Calling .constructor(...) as a Function-constructor escape is not allowed.", node);
    }

    if (ts.isCallExpression(node)) {
      const callee = unwrapTsExpression(node.expression);
      const calleePath = getStaticBrowserMemberPath(callee, varMap, browserAliases);
      if (
        calleePath?.length >= 2 &&
        calleePath[calleePath.length - 2] === "document" &&
        calleePath[calleePath.length - 1] === "execCommand" &&
        foldTsStaticString(node.arguments[0], varMap)?.toLowerCase() === "copy"
      ) {
        add("forbidden-api/clipboard", "document.execCommand(\"copy\") is not allowed inside Vault components.", node);
      }
      let calleeName = null;
      if (ts.isIdentifier(callee)) {
        calleeName = callee.text;
      } else if (ts.isPropertyAccessExpression(callee)) {
        calleeName = callee.name.text;
        const object = unwrapTsExpression(callee.expression);
        if (ts.isIdentifier(object) && object.text === "Reflect" && (callee.name.text === "construct" || callee.name.text === "apply")) {
          add("forbidden-api/function-constructor", "Reflection-based invocation (Reflect.construct/apply) is not allowed inside Vault components.", node);
        }
      }
      if (calleeName === "createElement") {
        const tag = foldTsStaticString(node.arguments[0], varMap);
        if (tag && /^(?:iframe|script|object|embed)$/i.test(tag.trim())) {
          add(/iframe/i.test(tag) ? "forbidden-api/iframe" : "forbidden-api/script", `Dynamic createElement("${tag.trim()}") is not allowed inside Vault components.`, node);
        }
      }
      if ((calleeName === "setTimeout" || calleeName === "setInterval" || calleeName === "setImmediate") && node.arguments.length > 0) {
        if (foldTsStaticString(node.arguments[0], varMap) !== null) {
          add("forbidden-api/eval", "String-based timer callbacks are eval-like and are not allowed inside Vault components.", node);
        }
      }
    }

    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initializer = unwrapTsExpression(node.initializer);
      if (ts.isIdentifier(initializer) && BROWSER_GLOBAL_ROOTS.has(initializer.text)) {
        add("forbidden-api/browser-global-escape", `Aliasing browser global ${initializer.text} is not allowed inside Vault components.`, node);
      }
    }

    const isCompositeString =
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) ||
      ts.isTemplateExpression(node) ||
      (ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        (node.expression.name.text === "join" || node.expression.name.text === "concat" || node.expression.name.text === "fromCharCode"));
    if (isCompositeString) {
      const parent = node.parent;
      const parentIsPlus = parent && ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken;
      const start = tsNodeStart(node, sourceFile);
      if (ts.isTemplateExpression(node) && ctx.copyTextTemplateStarts.has(start)) {
        // The complete string is copied as text. Its interpolated values still
        // follow the normal resource checks, including after static folding.
        const folded = foldTsStaticString(node, varMap);
        const unsafeScheme = scanResolvedStringForResources(folded, ctx, true);
        if (unsafeScheme) add(unsafeScheme.ruleId, unsafeScheme.message, node);
        else if (scanResolvedStringForResources(folded, ctx)) ctx.recordCopyText(start);
        for (const { expression } of node.templateSpans) {
          const finding = scanResolvedStringForResources(foldTsStaticString(expression, varMap), ctx);
          if (finding) add(finding.ruleId, finding.message, expression);
        }
      } else if (!parentIsPlus && !isIndexWithinRanges(start, ctx.externalLinkUrlSourceRanges)) {
        const folded = foldTsStaticString(node, varMap);
        const finding = scanResolvedStringForResources(folded, ctx);
        if (finding) add(finding.ruleId, finding.message, node);
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return issues;
}

function checkStructure(vaultDir) {
  const issues = [];
  const manifest = readManifestForStructure(vaultDir);
  const has3D = isThreeR3FArtifact(manifest);
  const profile = has3D ? threeR3FProfile(ROOT) : null;
  const allowedCapabilityExtensions = has3D ? capabilityFileExtensions(manifest, ROOT) : new Set();
  const fontExtensions = new Set(profile?.fontExtensions || []);
  let miniAppAudioBytes = 0;
  let capabilityAssetBytes = 0;
  let capabilityFontBytes = 0;
  let capabilityFileCount = 0;
  const caseFoldedPaths = new Map();
  for (const file of REQUIRED_FILES) {
    if (!fs.existsSync(path.join(vaultDir, file))) {
      issues.push(issue(BLOCKING, "package-structure/missing-required-file", `Missing ${file}.`, { file }));
    }
  }
  for (const item of walk(vaultDir)) {
    const rel = path.relative(ROOT, item.path);
    const relToVault = path.relative(vaultDir, item.path);
    const portableRel = relToVault.split(path.sep).join("/");
    const folded = portableRel.toLowerCase();
    if (caseFoldedPaths.has(folded) && caseFoldedPaths.get(folded) !== portableRel) {
      issues.push(issue(BLOCKING, "package-structure/case-conflict", `Paths ${caseFoldedPaths.get(folded)} and ${portableRel} differ only by case.`, { file: rel }));
    } else {
      caseFoldedPaths.set(folded, portableRel);
    }
    if (item.isSymlink) {
      issues.push(issue(BLOCKING, "forbidden-files/symlink", `Symlink ${item.name} is not allowed inside a Vault package.`, { file: rel }));
      continue;
    }
    if (FORBIDDEN_NAMES.has(item.name) || item.name.startsWith(".")) {
      issues.push(issue(BLOCKING, "forbidden-files/disallowed-entry", `Forbidden or hidden entry ${portableRel} found.`, { file: rel }));
      continue;
    }
    if (item.isDirectory) {
      if (!has3D) {
        issues.push(issue(BLOCKING, "package-structure/disallowed-vault-file", `Vault folder may not contain nested folders. Move ${relToVault} outside src/vaults/${path.basename(vaultDir)}.`, { file: rel }));
      }
      continue;
    }
    if (relToVault.includes(path.sep) && !has3D) {
      issues.push(issue(BLOCKING, "package-structure/disallowed-vault-file", `Vault folder may not contain nested folders or nested files. Move ${relToVault} outside src/vaults/${path.basename(vaultDir)}.`, { file: rel }));
      continue;
    }
    if (!ALLOWED_VAULT_FILES.has(item.name)) {
      const isAudioExtension = MINI_APP_AUDIO_ASSET_EXTENSIONS.some((extension) => item.name.toLowerCase().endsWith(extension));
      if (isAudioExtension) {
        if (relToVault.includes(path.sep)) {
          issues.push(issue(BLOCKING, "media/invalid-mini-app-audio-asset", `Vault UI and Mini App audio asset ${portableRel} must remain top-level.`, { file: rel }));
          continue;
        }
        if (!isMiniAppAudioAssetName(item.name)) {
          issues.push(issue(BLOCKING, "media/invalid-mini-app-audio-asset", `Vault UI and Mini App audio asset ${item.name} must be a top-level lowercase file with an allowed extension.`, { file: rel }));
          continue;
        }
        const bytes = fs.statSync(item.path).size;
        miniAppAudioBytes += bytes;
        if (bytes <= 0 || bytes > MINI_APP_AUDIO_MAX_BYTES) {
          issues.push(issue(BLOCKING, "media/mini-app-audio-too-large", `Vault UI and Mini App audio asset ${item.name} is ${bytes} bytes and must be between 1 byte and ${MINI_APP_AUDIO_MAX_BYTES} bytes.`, { file: rel, bytes, maxBytes: MINI_APP_AUDIO_MAX_BYTES }));
          continue;
        }
        issues.push(
          issue(WARNING, "manual-review/mini-app-audio-asset", `Vault UI and Mini App audio asset ${item.name} is packaged and requires Flap human review before publish.`, {
            file: rel,
            asset: item.name,
            bytes,
          }),
        );
        continue;
      }
      const extension = path.extname(item.name).toLowerCase();
      if (has3D && allowedCapabilityExtensions.has(extension)) {
        const bytes = fs.statSync(item.path).size;
        capabilityFileCount += 1;
        if (!profile.sourceExtensions.includes(extension) && !profile.shaderExtensions.includes(extension)) {
          capabilityAssetBytes += bytes;
          if (bytes > profile.limits.maxAssetBytes) {
            issues.push(issue(BLOCKING, "capability-assets/asset-too-large", `${portableRel} is ${bytes} bytes and exceeds the ${profile.limits.maxAssetBytes} byte per-resource limit.`, { file: rel, bytes, maxBytes: profile.limits.maxAssetBytes }));
          }
          if (fontExtensions.has(extension)) {
            capabilityFontBytes += bytes;
            if (bytes > profile.limits.maxFontBytes) {
              issues.push(issue(BLOCKING, "capability-assets/font-too-large", `${portableRel} is ${bytes} bytes and exceeds the ${profile.limits.maxFontBytes} byte per-font limit.`, { file: rel, bytes, maxBytes: profile.limits.maxFontBytes }));
            }
            issues.push(issue(WARNING, "manual-review/mini-app-3d-font", `Local font ${portableRel} requires source and license review.`, { file: rel, asset: portableRel, bytes }));
          }
        }
        continue;
      }
      issues.push(issue(BLOCKING, "package-structure/disallowed-vault-file", `Vault folder may contain only ${[...REQUIRED_FILES, ...OPTIONAL_SURFACE_FILES].join(", ")} plus reviewed top-level audio assets. Move ${item.name} outside src/vaults/${path.basename(vaultDir)}.`, { file: rel }));
      continue;
    }
    if (!item.isDirectory && item.name.match(/\.(png|jpe?g|gif|webp|svg)$/i)) {
      issues.push(issue(BLOCKING, "media/local-asset", `Local media asset ${item.name} is not part of the Vault package. Keep media controlled by Flap Artifact Workbench/runtime policy.`, { file: rel }));
    }
  }
  if (has3D && capabilityFileCount + REQUIRED_FILES.length > profile.limits.maxFiles) {
    issues.push(issue(BLOCKING, "capability-assets/too-many-files", `3D Mini App has ${capabilityFileCount + REQUIRED_FILES.length} files; the ${THREE_R3F_PROFILE_ID} limit is ${profile.limits.maxFiles}.`, { file: `src/vaults/${path.basename(vaultDir)}` }));
  }
  if (has3D && capabilityAssetBytes > profile.limits.maxAssetTotalBytes) {
    issues.push(issue(BLOCKING, "capability-assets/assets-too-large", `3D assets total ${capabilityAssetBytes} bytes and exceed ${profile.limits.maxAssetTotalBytes} bytes.`, { file: `src/vaults/${path.basename(vaultDir)}` }));
  }
  if (has3D && capabilityFontBytes > profile.limits.maxFontTotalBytes) {
    issues.push(issue(BLOCKING, "capability-assets/fonts-too-large", `Fonts total ${capabilityFontBytes} bytes and exceed ${profile.limits.maxFontTotalBytes} bytes.`, { file: `src/vaults/${path.basename(vaultDir)}` }));
  }
  if (miniAppAudioBytes > MINI_APP_AUDIO_TOTAL_MAX_BYTES) {
    issues.push(
      issue(
        BLOCKING,
        "media/mini-app-audio-too-large",
        `Vault UI and Mini App audio assets total ${miniAppAudioBytes} bytes and must not exceed ${MINI_APP_AUDIO_TOTAL_MAX_BYTES} bytes.`,
        { file: `src/vaults/${path.basename(vaultDir)}`, bytes: miniAppAudioBytes, maxBytes: MINI_APP_AUDIO_TOTAL_MAX_BYTES },
      ),
    );
  }
  return issues;
}

function checkArtifactIdUniqueness(folderName, artifactId) {
  const issues = [];
  if (!artifactId || typeof artifactId !== "string") return issues;
  const vaultsDir = path.join(ROOT, "src", "vaults");
  if (!fs.existsSync(vaultsDir)) return issues;
  for (const entry of fs.readdirSync(vaultsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === folderName) continue;
    const manifestPath = path.join(vaultsDir, entry.name, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;
    try {
      const otherManifest = readJson(manifestPath);
      if (otherManifest.artifactId === artifactId) {
        issues.push(
          issue(
            BLOCKING,
            "manifest-schema/duplicate-artifact-id",
            `artifactId ${artifactId} is already used by src/vaults/${entry.name}/manifest.json.`,
            { field: "artifactId", file: `src/vaults/${entry.name}/manifest.json` },
          ),
        );
      }
    } catch {
      // The checked folder should report JSON errors for itself. Ignore broken sibling manifests here.
    }
  }
  return issues;
}

function checkAddressListDuplicates(addresses, field) {
  const issues = [];
  const seen = new Map();
  for (const [index, addr] of addresses.entries()) {
    if (!ADDRESS_RE.test(addr)) continue;
    const normalized = addr.toLowerCase();
    const firstIndex = seen.get(normalized);
    if (firstIndex !== undefined) {
      issues.push(issue(BLOCKING, "manifest-binding/duplicate-address", `${field}[${index}] duplicates ${field}[${firstIndex}].`, { field: `${field}[${index}]` }));
    } else {
      seen.set(normalized, index);
    }
  }
  return issues;
}

function normalizeAddress(value) {
  if (typeof value !== "string" || !ADDRESS_RE.test(value)) return null;
  return value.toLowerCase();
}

function isZeroAddress(value) {
  return normalizeAddress(value) === ZERO_ADDRESS;
}

function placeholderAddressLabel(value) {
  const normalized = normalizeAddress(value);
  return normalized ? RESERVED_PLACEHOLDER_ADDRESSES.get(normalized) : undefined;
}

function placeholderAddressIssue(field, value) {
  const label = placeholderAddressLabel(value) || "template placeholder";
  return issue(
    BLOCKING,
    "manifest-binding/placeholder-address",
    `${field} uses reserved ${label} ${value}. Replace it with the real reviewed deployment address before packaging or Workbench publish.`,
    { field, address: value },
  );
}

function isNonZeroAddress(value) {
  return ADDRESS_RE.test(value || "") && !isZeroAddress(value);
}

function bindingIdentityKeys(bindingEntry) {
  if (!Number.isInteger(bindingEntry?.chainId) || bindingEntry.chainId <= 0) return null;
  if (isNonZeroAddress(bindingEntry.factoryAddress)) {
    return [`factory:${bindingEntry.chainId}:${bindingEntry.factoryAddress.toLowerCase()}`];
  }
  if (!bindingEntry.factoryAddress && Array.isArray(bindingEntry.vaultAddresses) && bindingEntry.vaultAddresses.length === 1 && isNonZeroAddress(bindingEntry.vaultAddresses[0])) {
    const vaultKey = `vault:${bindingEntry.chainId}:${bindingEntry.vaultAddresses[0].toLowerCase()}`;
    if (Array.isArray(bindingEntry.tokenAddresses) && bindingEntry.tokenAddresses.length > 0) {
      return bindingEntry.tokenAddresses
        .filter((address) => isNonZeroAddress(address))
        .map((address) => `${vaultKey}:${address.toLowerCase()}`);
    }
    return [vaultKey];
  }
  if (!bindingEntry.factoryAddress && Array.isArray(bindingEntry.tokenAddresses) && bindingEntry.tokenAddresses.length > 0) {
    return bindingEntry.tokenAddresses
      .filter((address) => isNonZeroAddress(address))
      .map((address) => `token:${bindingEntry.chainId}:${address.toLowerCase()}`);
  }
  return [];
}

function collectManifestContractPolicy(manifest) {
  const builtIn = new Set();
  const external = new Set();
  const all = new Set();
  for (const bindingEntry of manifest?.match?.bindings || []) {
    const factoryAddress = normalizeAddress(bindingEntry?.factoryAddress);
    if (factoryAddress) builtIn.add(factoryAddress);
    for (const address of bindingEntry?.vaultAddresses || []) {
      const normalized = normalizeAddress(address);
      if (normalized) builtIn.add(normalized);
    }
    for (const address of bindingEntry?.tokenAddresses || []) {
      const normalized = normalizeAddress(address);
      if (normalized) builtIn.add(normalized);
    }
    for (const contractEntry of bindingEntry?.externalContracts || []) {
      const normalized = normalizeAddress(contractEntry?.address);
      if (normalized) external.add(normalized);
    }
  }
  if (isStandaloneApp(manifest)) for (const contract of manifest.walletContracts ?? []) {
    const normalized = normalizeAddress(contract?.address); if (normalized) external.add(normalized);
    for (const spender of contract?.approvalSpenders ?? []) { const address = normalizeAddress(spender); if (address) external.add(address); }
    for (const token of Array.isArray(contract?.erc20Approval?.allowlist) ? contract.erc20Approval.allowlist : []) {
      const address = normalizeAddress(token);
      if (address) external.add(address);
    }
    for (const resolved of contract?.resolvedContracts ?? []) for (const spender of resolved?.approvalSpenders ?? []) { const address = normalizeAddress(spender); if (address) external.add(address); }
  }
  for (const address of builtIn) all.add(address);
  for (const address of external) all.add(address);
  return { builtIn, external, all, app: isStandaloneApp(manifest) };
}

function checkExternalContracts(value, field, builtInAddresses = new Set(), bindingEntry = {}) {
  const issues = [];
  if (!Array.isArray(value) || value.length === 0) {
    issues.push(issue(BLOCKING, "manifest-binding/invalid-external-contract-list", `${field} must be a non-empty array when provided.`, { field }));
    return issues;
  }

  const seen = new Map();
  for (const [index, contractEntry] of value.entries()) {
    const entryField = `${field}[${index}]`;
    if (!contractEntry || typeof contractEntry !== "object" || Array.isArray(contractEntry)) {
      issues.push(issue(BLOCKING, "manifest-binding/invalid-external-contract-entry", `${entryField} must be an object with address and label.`, { field: entryField }));
      continue;
    }
    for (const key of Object.keys(contractEntry)) {
      if (key !== "address" && key !== "label") {
        issues.push(issue(BLOCKING, "manifest-binding/invalid-external-contract-entry", `${entryField}.${key} is not allowed.`, { field: `${entryField}.${key}` }));
      }
    }
    if (!ADDRESS_RE.test(contractEntry.address || "")) {
      issues.push(issue(BLOCKING, "manifest-binding/invalid-address", `${entryField}.address is not a valid 0x address.`, { field: `${entryField}.address` }));
    } else {
      const normalized = contractEntry.address.toLowerCase();
      const firstField = seen.get(normalized);
      if (placeholderAddressLabel(contractEntry.address)) {
        issues.push(placeholderAddressIssue(`${entryField}.address`, contractEntry.address));
      } else if (firstField) {
        issues.push(issue(BLOCKING, "manifest-binding/duplicate-address", `${entryField}.address duplicates ${firstField}.address.`, { field: `${entryField}.address` }));
      } else if (builtInAddresses.has(normalized)) {
        issues.push(issue(BLOCKING, "manifest-binding/duplicate-address", `${entryField}.address is already covered by this binding's factoryAddress, tokenAddresses, or vaultAddresses.`, { field: `${entryField}.address` }));
      } else {
        seen.set(normalized, entryField);
        issues.push(
          issue(
            WARNING,
            "manual-review/external-contract",
            `Declared external contract ${contractEntry.label || "<unlabeled>"} at ${contractEntry.address} requires Flap review before publish.`,
            {
              field: entryField,
              chainId: bindingEntry.chainId,
              address: contractEntry.address,
              label: contractEntry.label,
            },
          ),
        );
      }
    }
    if (!isNonEmptyString(contractEntry.label) || contractEntry.label.trim().length < 2) {
      issues.push(issue(BLOCKING, "manifest-binding/invalid-external-contract-entry", `${entryField}.label must be a human-readable label.`, { field: `${entryField}.label` }));
    }
  }
  return issues;
}

function isValidFrameId(value) {
  return (
    typeof value === "string" &&
    value.length >= FRAME_ID_MIN_LENGTH &&
    value.length <= FRAME_ID_MAX_LENGTH &&
    FRAME_ID_RE.test(value)
  );
}

function checkExternalFrameDeclaration(frame, field, seenIds, seenSrcs) {
  const issues = [];
  if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
    issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field} must be an object with id, provider, src, and title.`, { field }));
    return issues;
  }

  const allowedKeys = new Set(["id", "provider", "src", "title"]);
  for (const key of Object.keys(frame)) {
    if (!allowedKeys.has(key)) {
      issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field}.${key} is not allowed.`, { field: `${field}.${key}` }));
    }
  }
  for (const key of ["id", "provider", "src", "title"]) {
    if (frame[key] === undefined) {
      issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field}.${key} is required.`, { field: `${field}.${key}` }));
    }
  }

  if (frame.id !== undefined) {
    if (!isValidFrameId(frame.id)) {
      issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field}.id must be 3-64 characters of lowercase kebab-case.`, { field: `${field}.id` }));
    } else if (seenIds.has(frame.id)) {
      issues.push(issue(BLOCKING, "frame-policy/duplicate-frame-id", `${field}.id duplicates ${seenIds.get(frame.id)}.id.`, { field: `${field}.id` }));
    } else {
      seenIds.set(frame.id, field);
    }
  }

  const policy = typeof frame.provider === "string" ? FRAME_PROVIDER_POLICIES[frame.provider] : undefined;
  if (!policy) {
    issues.push(issue(BLOCKING, "frame-policy/unsupported-provider", `${field}.provider must be tradingview, dexscreener, or coingecko-terminal.`, { field: `${field}.provider` }));
  }

  const parsedSrc = typeof frame.src === "string" ? parseUrl(frame.src) : null;
  if (!isNonEmptyString(frame.src) || !parsedSrc) {
    issues.push(issue(BLOCKING, "frame-policy/https-required", `${field}.src must be a static absolute HTTPS URL.`, { field: `${field}.src` }));
  } else {
    const normalizedSrc = parsedSrc.href;
    if (parsedSrc.protocol !== "https:" || parsedSrc.username || parsedSrc.password || parsedSrc.hash) {
      issues.push(issue(BLOCKING, "frame-policy/https-required", `${field}.src must use https, must not include credentials, and must not include a hash.`, { field: `${field}.src` }));
    }
    if (!parsedSrc.search) {
      issues.push(issue(BLOCKING, "frame-policy/fixed-query-required", `${field}.src must include the complete fixed query string used by the provider embed.`, { field: `${field}.src` }));
    }
    if (policy && !policy.origins.has(parsedSrc.origin)) {
      issues.push(issue(BLOCKING, "frame-policy/unsupported-origin", `${field}.src origin ${parsedSrc.origin} is not allowed for ${policy.label}.`, { field: `${field}.src` }));
    }
    const firstField = seenSrcs.get(normalizedSrc);
    if (firstField) {
      issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field}.src duplicates ${firstField}.src.`, { field: `${field}.src` }));
    } else {
      seenSrcs.set(normalizedSrc, field);
    }
  }

  if (!isNonEmptyString(frame.title) || frame.title.trim().length < 2) {
    issues.push(issue(BLOCKING, "frame-policy/invalid-frame-declaration", `${field}.title must be a human-readable accessibility title.`, { field: `${field}.title` }));
  }

  if (issues.length === 0) {
    issues.push(
      issue(
        WARNING,
        "manual-review/external-frame",
        `Declared ${FRAME_PROVIDER_POLICIES[frame.provider].label} external frame ${frame.id}: ${frame.src}. External frames require Flap review approval before publish.`,
        {
          field,
          frameId: frame.id,
          provider: frame.provider,
          src: frame.src,
          title: frame.title,
        },
      ),
    );
  }
  return issues;
}

function checkExternalFrames(value) {
  const issues = [];
  const normalized = normalizeManifestExternalFrames(value);
  if (normalized === null) {
    issues.push(issue(BLOCKING, "frame-policy/invalid-frames", "manifest.externalFrames must be an array when provided.", { field: "externalFrames" }));
    return issues;
  }
  if (value !== undefined && normalized.length === 0) {
    issues.push(issue(BLOCKING, "frame-policy/invalid-frames", "manifest.externalFrames must contain at least one reviewed frame declaration when provided.", { field: "externalFrames" }));
    return issues;
  }
  if (normalized.length > MAX_REVIEWED_FRAMES_PER_VAULT) {
    issues.push(
      issue(
        BLOCKING,
        "frame-policy/too-many-reviewed-frames",
        "manifest.externalFrames may contain at most one reviewed frame declaration per Vault UI.",
        { field: "externalFrames" },
      ),
    );
  }

  const seenIds = new Map();
  const seenSrcs = new Map();
  for (const [index, frame] of normalized.entries()) {
    issues.push(...checkExternalFrameDeclaration(frame, `externalFrames[${index}]`, seenIds, seenSrcs));
  }
  return issues;
}


function checkStandaloneImports(vaultDir, manifest) {
  if (!isStandaloneApp(manifest)) return [];
  const issues = [];
  const forbidden = new Set(["MiniAppRuntimeProvider", "useVaultContext", "useFlapWallet", "useFlapChain", "VaultRuntimeProvider", "NftMetadataImage", "ConsumerVideoSessionPlayer"]);
  for (const item of walk(vaultDir)) {
    if (item.isDirectory || item.isSymlink || !/\.(?:ts|tsx|js|jsx)$/.test(item.name)) continue;
    const file = item.fullPath ?? item.path ?? path.join(vaultDir, item.name);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
    const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    for (const node of source.statements) {
      if (!ts.isImportDeclaration(node) || !ts.isStringLiteral(node.moduleSpecifier) || !["@/src/sdk", "@/src/ui"].includes(node.moduleSpecifier.text) || !node.importClause || node.importClause.isTypeOnly) continue;
      const imports = node.importClause.namedBindings;
      if (imports && ts.isNamespaceImport(imports)) issues.push(issue(BLOCKING, "standalone-app/token-runtime-import", "Standalone App imports must name shared SDK hooks and shared UI explicitly.", { file }));
      if (imports && ts.isNamedImports(imports)) for (const element of imports.elements) {
        if (!element.isTypeOnly && forbidden.has((element.propertyName ?? element.name).text)) issues.push(issue(BLOCKING, "standalone-app/token-runtime-import", "Standalone Apps use useFlapSdk({ chainId }); token-bound hooks and host providers are unavailable.", { file }));
      }
    }
  }
  return issues;
}

function localVaultActionDeclaration(actions) {
  return Array.isArray(actions) && actions.length > 0
    && actions.every((kind) => LOCAL_VAULT_ACTION_KINDS.has(kind))
    && new Set(actions).size === actions.length;
}

function checkManifest(manifest, folderName) {
  const hasAppFields = ["schemaVersion", "appModel", "slug"].some((key) => manifest?.[key] !== undefined);
  const standalone = manifest?.schemaVersion === 2 && manifest?.appModel === "standalone" && manifest?.mode === "mini-app" && typeof manifest?.slug === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.slug) && manifest.slug.length >= 3 && manifest.slug.length <= 64 && !["api", "apps", "admin", "www", "app", "launch", "preview", "login", "settings"].includes(manifest.slug);

  const issues = [];
  issues.push(...checkStandaloneWalletManifest(manifest));
  const isMiniAppMode = manifest?.mode === MINI_APP_MODE;
  const capabilities = manifestCapabilityIds(manifest);
  for (const key of Object.keys(manifest || {})) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      const ruleId = key === "restrictTokenAddresses" || key === "tokenAddresses" || key === "caPolicy" ? "manifest-binding/ca-policy-not-in-manifest" : "manifest-schema/disallowed-field";
      issues.push(
        issue(
          BLOCKING,
          ruleId,
          `manifest.json field ${key} is not developer-declared. Keep manifest limited to artifactId, name, Mini App-only displayTitle and capabilities, match, i18n, optional mode, layout, endpoints, and externalFrames.`,
          { field: key },
        ),
      );
    }
  }
  if (hasAppFields && !standalone) issues.push(issue(BLOCKING, "manifest-schema/invalid-standalone-app", "Standalone Mini Apps require schemaVersion=2, appModel=standalone, mode=mini-app and a valid nonreserved slug."));
  if (standalone && (!Array.isArray(manifest.match?.bindings) || manifest.match.bindings.length !== 0)) issues.push(issue(BLOCKING, "manifest-binding/standalone-has-bindings", "Standalone Mini Apps must have empty match.bindings and no CA, factory or Vault binding."));
  const required = ["artifactId", "name", "match", "i18n"];
  for (const key of required) {
    if (manifest[key] === undefined) issues.push(issue(BLOCKING, "manifest-schema/missing-field", `manifest.json missing ${key}.`, { field: key }));
  }
  if (manifest.artifactId !== undefined) {
    const artifactMatch = typeof manifest.artifactId === "string" ? ARTIFACT_ID_RE.exec(manifest.artifactId) : null;
    if (!artifactMatch) {
      issues.push(issue(BLOCKING, "manifest-schema/invalid-artifact-id", "manifest.artifactId must match vaultui_<folder-name>_<26-char ULID>.", { field: "artifactId" }));
    } else if (artifactMatch[1] !== folderName) {
      issues.push(
        issue(
          BLOCKING,
          "manifest-schema/artifact-id-folder-name-mismatch",
          `manifest.artifactId folder-name segment ${artifactMatch[1]} must match Vault folder name ${folderName}.`,
          { field: "artifactId" },
        ),
      );
    }
  }
  if (manifest.name !== undefined && (!isNonEmptyString(manifest.name) || manifest.name.trim().length < 2)) {
    issues.push(issue(BLOCKING, "manifest-schema/invalid-name", "manifest.name must be a human-readable string with at least two characters.", { field: "name" }));
  }
  if (manifest.displayTitle !== undefined && !isMiniAppMode) {
    issues.push(issue(BLOCKING, "manifest-schema/display-title-mini-app-only", "manifest.displayTitle is only used by Mini App artifacts. Omit it for the default Vault UI.", { field: "displayTitle" }));
  }
  if (isMiniAppMode && !isMiniAppDisplayTitle(manifest.displayTitle)) {
    issues.push(
      issue(
        BLOCKING,
        "manifest-schema/mini-app-display-title-requires-bilingual",
        'Mini App manifest.displayTitle must be an object with separate zh and en strings because this display name is shown on flap.sh Mini App surfaces.',
        { field: "displayTitle" },
      ),
    );
  }
  if (manifest.mode !== undefined && manifest.mode !== MINI_APP_MODE) {
    issues.push(
      issue(
        BLOCKING,
        "manifest-schema/invalid-mode",
        'manifest.mode may only be "mini-app". Omit it for the default Vault UI.',
        { field: "mode", mode: manifest.mode },
      ),
    );
  }
  if (manifest.localVaultActions !== undefined) {
    if (manifest.mode !== undefined || !localVaultActionDeclaration(manifest.localVaultActions)) {
      issues.push(issue(BLOCKING, "manifest-schema/invalid-local-vault-actions", "Ordinary Vault UI may declare a non-empty unique list of shield, exit, draw, settle, claim, and redraw actions.", { field: "localVaultActions" }));
    } else {
      issues.push(issue(WARNING, "manual-review/local-vault-actions", "Flap must review the artifact and exact deployment before enabling the requested host-mediated actions.", {
        field: "localVaultActions",
        kinds: manifest.localVaultActions,
      }));
    }
  }
  if (manifest.capabilities !== undefined) {
    const knownProfiles = loadMiniAppCapabilityConfig(ROOT).profiles || {};
    if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length === 0 || manifest.capabilities.some((value) => typeof value !== "string" || !value.trim())) {
      issues.push(issue(BLOCKING, "manifest-schema/invalid-capabilities", "manifest.capabilities must be a non-empty array of capability profile ids.", { field: "capabilities" }));
    } else {
      if (new Set(capabilities).size !== capabilities.length) {
        issues.push(issue(BLOCKING, "manifest-schema/duplicate-capability", "manifest.capabilities must not contain duplicates.", { field: "capabilities" }));
      }
      for (const capability of capabilities) {
        if (!knownProfiles[capability]) {
          issues.push(issue(BLOCKING, "manifest-schema/unknown-capability", `Unknown Mini App capability profile ${capability}.`, { field: "capabilities", capability }));
        }
      }
      if (isThreeR3FMiniApp(manifest)) {
        issues.push(issue(WARNING, "manual-review/mini-app-3d", `${THREE_R3F_PROFILE_ID} enables reviewed local 3D source and assets. Review performance tiers, asset provenance, fallback behavior, and external request logs before publish.`, {
          field: "capabilities",
          capability: THREE_R3F_PROFILE_ID,
          dependencies: threeR3FProfile(ROOT).dependencies,
        }));
      } else if (isThreeR3FVaultUI(manifest)) {
        issues.push(issue(WARNING, "manual-review/vault-ui-3d", `${THREE_R3F_PROFILE_ID} enables reviewed local 3D source and assets for a 7777 Vault UI. Review performance tiers, asset provenance, fallback behavior, risk-status placement, and external request logs before publish.`, {
          field: "capabilities",
          capability: THREE_R3F_PROFILE_ID,
          dependencies: threeR3FProfile(ROOT).dependencies,
        }));
      }
    }
  }
  const surfaces = manifest.surfaces === undefined ? ["vault-ui"] : manifest.surfaces;
  if (
    !Array.isArray(surfaces) ||
    surfaces.length === 0 ||
    surfaces.some((surface) => typeof surface !== "string" || !ARTIFACT_SURFACES.has(surface))
  ) {
    issues.push(
      issue(
        BLOCKING,
        "manifest-schema/invalid-surfaces",
        'manifest.surfaces must be a non-empty unique array containing only "vault-ui" and "launch-config".',
        { field: "surfaces" },
      ),
    );
  } else {
    if (new Set(surfaces).size !== surfaces.length) {
      issues.push(issue(BLOCKING, "manifest-schema/duplicate-surface", "manifest.surfaces must not contain duplicates.", { field: "surfaces" }));
    }
    if (isMiniAppMode && manifest.surfaces !== undefined) {
      issues.push(issue(BLOCKING, "manifest-schema/mini-app-surfaces", "Mini App artifacts do not use Vault launch-config surfaces. Remove manifest.surfaces.", { field: "surfaces" }));
    }
    if (surfaces.includes(LAUNCH_CONFIG_SURFACE)) {
      const launchConfigPath = path.join(ROOT, "src", "vaults", folderName, "LaunchConfig.tsx");
      const componentPath = path.join(ROOT, "src", "vaults", folderName, "Component.tsx");
      if (!fs.existsSync(launchConfigPath)) {
        issues.push(issue(BLOCKING, "launch-config/missing-component", "launch-config surface requires LaunchConfig.tsx.", { file: `src/vaults/${folderName}/LaunchConfig.tsx` }));
      }
      if (fs.existsSync(componentPath) && !/export\s*\{[^}]*\bLaunchConfig\b[^}]*\}\s*from\s*["'`]\.\/LaunchConfig["'`]/s.test(fs.readFileSync(componentPath, "utf8"))) {
        issues.push(issue(BLOCKING, "launch-config/missing-export", 'Component.tsx must export the named LaunchConfig component from "./LaunchConfig".', { file: `src/vaults/${folderName}/Component.tsx` }));
      }
      const hasFactoryBinding = Array.isArray(manifest.match?.bindings) && manifest.match.bindings.some((binding) => ADDRESS_RE.test(binding?.factoryAddress ?? "") && binding.factoryAddress !== ZERO_ADDRESS);
      if (!hasFactoryBinding) {
        issues.push(issue(BLOCKING, "launch-config/missing-factory-binding", "launch-config requires at least one factory-scoped match.bindings entry.", { field: "match.bindings" }));
      }
    } else if (fs.existsSync(path.join(ROOT, "src", "vaults", folderName, "LaunchConfig.tsx"))) {
      issues.push(issue(BLOCKING, "launch-config/undeclared-component", 'LaunchConfig.tsx exists but manifest.surfaces does not include "launch-config".', { file: `src/vaults/${folderName}/LaunchConfig.tsx` }));
    }
  }
  if (manifest.layout !== undefined) {
    if (manifest.layout !== FULLSCREEN_LAYOUT) {
      issues.push(
        issue(
          BLOCKING,
          "manifest-schema/invalid-layout",
          'manifest.layout may only be "fullscreen" when Flap explicitly asks for a full-screen Vault body. Omit it for the standard layout.',
          { field: "layout", layout: manifest.layout },
        ),
      );
    } else {
      issues.push(
        issue(
          WARNING,
          "manual-review/fullscreen-layout",
          "manifest.layout=fullscreen requests a full-screen Vault body and requires additional Flap review. flap.sh must keep host-owned token/header constraints around the artifact.",
          { field: "layout", layout: FULLSCREEN_LAYOUT },
        ),
      );
    }
  }
  // Detect old chainIds top-level field and report it as disallowed
  if (Object.prototype.hasOwnProperty.call(manifest, "chainIds")) {
    issues.push(
      issue(
        BLOCKING,
        "manifest-schema/disallowed-field",
        "manifest.chainIds is no longer supported. Declare chain IDs inside match.bindings entries: [{chainId: 56, factoryAddress: '0x...'}].",
        { field: "chainIds" },
      ),
    );
  }
  if (manifest.match && (typeof manifest.match !== "object" || Array.isArray(manifest.match))) {
    issues.push(issue(BLOCKING, "manifest-schema/invalid-match", "manifest.match must be an object with bindings (array).", { field: "match" }));
  } else if (manifest.match) {
    for (const key of Object.keys(manifest.match)) {
      if (!ALLOWED_MATCH_KEYS.has(key)) {
        const ruleId = key === "restrictTokenAddresses" || key === "tokenAddresses" || key === "caPolicy" ? "manifest-binding/ca-policy-not-in-manifest" : "manifest-schema/disallowed-match-field";
        issues.push(issue(BLOCKING, ruleId, `manifest.match.${key} is not allowed. Use match.bindings only; token CA reference lists belong inside individual binding entries.`, { field: `match.${key}` }));
      }
    }
    if (manifest.match.chains !== undefined) {
      issues.push(
        issue(
          BLOCKING,
          "manifest-schema/disallowed-match-field",
          "manifest.match.chains is no longer supported. Use match.bindings for chain/factory targets.",
          { field: "match.chains" },
        ),
      );
    }
    if (!Array.isArray(manifest.match.bindings) || (manifest.match.bindings.length === 0 && !standalone)) {
      issues.push(
        issue(
          BLOCKING,
          "manifest-binding/missing-bindings",
          "manifest.match.bindings must be a non-empty array. Each entry needs chainId plus factoryAddress, exactly one vaultAddresses entry, or tokenAddresses.",
          { field: "match.bindings" },
        ),
      );
    } else {
      const seenBindingKeys = new Map();
      const manifestTestTokenFields = [];
      const miniAppTokenFields = [];
      const miniAppTokenSuffixes = new Set();
      const vaultUI3DTokenFields = [];
      const factoryFieldsByChain = new Map();
      const noFactoryFieldsByChain = new Map();
      for (const [index, bindingEntry] of manifest.match.bindings.entries()) {
        const field = `match.bindings[${index}]`;
        if (!bindingEntry || typeof bindingEntry !== "object" || Array.isArray(bindingEntry)) {
          issues.push(issue(BLOCKING, "manifest-binding/invalid-binding-entry", `${field} must be an object with chainId plus factoryAddress, vaultAddresses, or tokenAddresses.`, { field }));
          continue;
        }
        for (const key of Object.keys(bindingEntry)) {
          if (!ALLOWED_BINDING_ENTRY_KEYS.has(key)) {
            const ruleId = key === "caPolicy" || key === "restrictTokenAddresses" ? "manifest-binding/ca-policy-not-in-manifest" : "manifest-binding/disallowed-binding-field";
            issues.push(issue(BLOCKING, ruleId, `${field}.${key} is not allowed. Binding entries may only have chainId, factoryAddress, vaultAddresses, tokenAddresses, externalContracts, and nftAccountWithdrawals.`, { field: `${field}.${key}` }));
          }
        }
        if (!Number.isInteger(bindingEntry.chainId) || bindingEntry.chainId <= 0) {
          issues.push(issue(BLOCKING, "manifest-binding/invalid-chain-id", `${field}.chainId must be a positive integer (for example 56 or 97).`, { field: `${field}.chainId` }));
        }
        if (Number.isInteger(bindingEntry.chainId) && bindingEntry.chainId > 0) {
          if (isNonZeroAddress(bindingEntry.factoryAddress)) {
            if (!factoryFieldsByChain.has(bindingEntry.chainId)) factoryFieldsByChain.set(bindingEntry.chainId, field);
          } else if (
            bindingEntry.factoryAddress === undefined &&
            ((Array.isArray(bindingEntry.tokenAddresses) && bindingEntry.tokenAddresses.length > 0) ||
              (Array.isArray(bindingEntry.vaultAddresses) && bindingEntry.vaultAddresses.length > 0))
          ) {
            if (!noFactoryFieldsByChain.has(bindingEntry.chainId)) noFactoryFieldsByChain.set(bindingEntry.chainId, field);
          }
        }
        const hasFactoryField = bindingEntry.factoryAddress !== undefined;
        if (isMiniAppMode && (hasFactoryField || bindingEntry.vaultAddresses !== undefined)) {
          issues.push(
            issue(
              BLOCKING,
              "manifest-binding/invalid-mini-app-binding",
              `${field} uses manifest.mode=mini-app, so it must be token-scoped with tokenAddresses only because Mini App routing is tied to the token address.`,
              { field, mode: MINI_APP_MODE },
            ),
          );
        }
        if (hasFactoryField && !ADDRESS_RE.test(bindingEntry.factoryAddress)) {
          issues.push(issue(BLOCKING, "manifest-binding/invalid-address", `${field}.factoryAddress is not a valid 0x address.`, { field: `${field}.factoryAddress` }));
        } else if (hasFactoryField && isZeroAddress(bindingEntry.factoryAddress)) {
          issues.push(
            issue(
              BLOCKING,
              "manifest-binding/zero-factory-address",
              `${field}.factoryAddress must be omitted for no-factory mode or set to a real non-zero factory contract address for factory mode.`,
              { field: `${field}.factoryAddress` },
            ),
          );
        } else if (hasFactoryField && placeholderAddressLabel(bindingEntry.factoryAddress)) {
          issues.push(placeholderAddressIssue(`${field}.factoryAddress`, bindingEntry.factoryAddress));
        }
        if (hasFactoryField && bindingEntry.vaultAddresses !== undefined) {
          issues.push(
            issue(
              BLOCKING,
              "manifest-binding/mixed-binding-target",
              `${field} mixes factoryAddress with vaultAddresses. Use factoryAddress for shared factory-scoped UI, or omit factoryAddress for Vault/token-scoped no-factory UI.`,
              { field },
            ),
          );
        }
        if (bindingEntry.vaultAddresses !== undefined) {
          if (!Array.isArray(bindingEntry.vaultAddresses) || bindingEntry.vaultAddresses.length === 0) {
            issues.push(issue(BLOCKING, "manifest-binding/invalid-vault-address-list", `${field}.vaultAddresses must be a non-empty array when provided.`, { field: `${field}.vaultAddresses` }));
          } else {
            for (const [addressIndex, addr] of bindingEntry.vaultAddresses.entries()) {
              if (!ADDRESS_RE.test(addr) || isZeroAddress(addr)) {
                issues.push(issue(BLOCKING, "manifest-binding/invalid-address", `${field}.vaultAddresses contains invalid or zero address: ${addr}.`, { field: `${field}.vaultAddresses[${addressIndex}]` }));
              } else if (placeholderAddressLabel(addr)) {
                issues.push(placeholderAddressIssue(`${field}.vaultAddresses[${addressIndex}]`, addr));
              }
            }
            if (!hasFactoryField && bindingEntry.vaultAddresses.length !== 1) {
              issues.push(issue(BLOCKING, "manifest-binding/invalid-vault-address-list", `${field}.vaultAddresses must contain exactly one Vault address when factoryAddress is omitted.`, { field: `${field}.vaultAddresses` }));
            }
            issues.push(...checkAddressListDuplicates(bindingEntry.vaultAddresses, `${field}.vaultAddresses`));
          }
        } else if (!hasFactoryField && bindingEntry.tokenAddresses === undefined) {
          issues.push(issue(BLOCKING, "manifest-binding/missing-binding-target", `${field} must include factoryAddress, exactly one vaultAddresses entry, or tokenAddresses.`, { field }));
        }
        if (bindingEntry.tokenAddresses !== undefined) {
          if (!Array.isArray(bindingEntry.tokenAddresses) || bindingEntry.tokenAddresses.length === 0) {
            issues.push(issue(BLOCKING, "manifest-binding/invalid-token-address-list", `${field}.tokenAddresses must be a non-empty array when provided.`, { field: `${field}.tokenAddresses` }));
          } else {
            for (const [addressIndex, addr] of bindingEntry.tokenAddresses.entries()) {
              if (!ADDRESS_RE.test(addr) || isZeroAddress(addr)) {
                issues.push(issue(BLOCKING, "manifest-binding/invalid-address", `${field}.tokenAddresses contains invalid or zero address: ${addr}.`, { field: `${field}.tokenAddresses[${addressIndex}]` }));
              } else if (placeholderAddressLabel(addr)) {
                issues.push(placeholderAddressIssue(`${field}.tokenAddresses[${addressIndex}]`, addr));
              } else if (!hasRequiredTestTokenSuffix(addr)) {
                issues.push(
                  issue(
                    BLOCKING,
                    "manifest-binding/invalid-test-token-suffix",
                    `${field}.tokenAddresses[${addressIndex}] must be a real test token address ending in ${REQUIRED_TEST_TOKEN_SUFFIX}: ${addr}.`,
                    { field: `${field}.tokenAddresses[${addressIndex}]`, tokenAddress: addr, requiredSuffix: REQUIRED_TEST_TOKEN_SUFFIX },
                  ),
                );
              } else {
                manifestTestTokenFields.push(`${field}.tokenAddresses[${addressIndex}]`);
                const normalizedTokenAddress = addr.toLowerCase();
                const miniAppTokenSuffix = MINI_APP_TOKEN_SUFFIXES.find((suffix) => normalizedTokenAddress.endsWith(suffix));
                if (isMiniAppMode && miniAppTokenSuffix) {
                  miniAppTokenFields.push(`${field}.tokenAddresses[${addressIndex}]`);
                  miniAppTokenSuffixes.add(miniAppTokenSuffix);
                }
                if (isThreeR3FVaultUI(manifest)) {
                  if (!normalizedTokenAddress.endsWith(VAULT_UI_3D_TOKEN_SUFFIX)) {
                    issues.push(
                      issue(
                        BLOCKING,
                        "manifest-binding/invalid-vault-ui-3d-token",
                        `${field}.tokenAddresses[${addressIndex}] must end in ${VAULT_UI_3D_TOKEN_SUFFIX} for a mode-less ${THREE_R3F_PROFILE_ID} Vault UI: ${addr}.`,
                        { field: `${field}.tokenAddresses[${addressIndex}]`, tokenAddress: addr, requiredSuffix: VAULT_UI_3D_TOKEN_SUFFIX },
                      ),
                    );
                  } else {
                    vaultUI3DTokenFields.push(`${field}.tokenAddresses[${addressIndex}]`);
                  }
                } else if (isMiniAppMode && !miniAppTokenSuffix) {
                  issues.push(
                    issue(
                      BLOCKING,
                      "manifest-binding/invalid-mini-app-token",
                      `${field}.tokenAddresses[${addressIndex}] must end consistently in either 7777 or 8888 when manifest.mode is mini-app: ${addr}.`,
                      { field: `${field}.tokenAddresses[${addressIndex}]`, tokenAddress: addr, requiredSuffixes: MINI_APP_TOKEN_SUFFIXES },
                    ),
                  );
                }
              }
            }
            issues.push(...checkAddressListDuplicates(bindingEntry.tokenAddresses, `${field}.tokenAddresses`));
          }
        }
        const bindingKeys = bindingIdentityKeys(bindingEntry);
        for (const bindingKey of bindingKeys || []) {
          const firstField = seenBindingKeys.get(bindingKey);
          if (firstField) {
            issues.push(issue(BLOCKING, "manifest-binding/duplicate-binding", `${field} duplicates ${firstField}. Each runtime binding target must appear only once.`, { field }));
          } else {
            seenBindingKeys.set(bindingKey, field);
          }
        }
        if (bindingEntry.resolvedContracts !== undefined) issues.push(...checkResolvedContractDeclarations(bindingEntry.resolvedContracts, `${field}.resolvedContracts`, bindingEntry));
        if (bindingEntry.nftAccountWithdrawals !== undefined) {
          issues.push(...checkNftAccountDeclarations(bindingEntry.nftAccountWithdrawals, `${field}.nftAccountWithdrawals`, bindingEntry));
        }
        if (bindingEntry.externalContracts !== undefined) {
          const builtInAddresses = new Set(
            [
              normalizeAddress(bindingEntry.factoryAddress),
              ...(bindingEntry.tokenAddresses || []).map(normalizeAddress),
              ...(bindingEntry.vaultAddresses || []).map(normalizeAddress),
            ].filter(Boolean),
          );
          issues.push(...checkExternalContracts(bindingEntry.externalContracts, `${field}.externalContracts`, builtInAddresses, bindingEntry));
        }
      }
      for (const [chainId, factoryField] of factoryFieldsByChain.entries()) {
        const noFactoryField = noFactoryFieldsByChain.get(chainId);
        if (!noFactoryField) continue;
        issues.push(
          issue(
            BLOCKING,
            "manifest-binding/mixed-chain-scope",
            `${noFactoryField} cannot coexist with ${factoryField} on chain ${chainId}. Use one factory binding, optionally with tokenAddresses, or one no-factory binding mode for that chain.`,
            { field: noFactoryField, chainId, factoryField },
          ),
        );
      }
      if (!standalone && manifestTestTokenFields.length === 0) {
        issues.push(
          issue(
            BLOCKING,
            "manifest-binding/missing-test-token",
            `manifest.match.bindings must declare at least one real deployed ${REQUIRED_TEST_TOKEN_SUFFIX}-suffix tokenAddresses entry for Workbench/vault:e2e test coverage. Local vault:e2e --token overrides do not satisfy vault:check, and production CA restrictions belong in Workbench/registry caRestrictionMode configuration.`,
            { field: "match.bindings[].tokenAddresses", required: "at least one tokenAddresses entry" },
          ),
        );
      }
      if (!standalone && isMiniAppMode && miniAppTokenFields.length === 0) {
        issues.push(
          issue(
            BLOCKING,
            "manifest-binding/invalid-mini-app-token",
            "manifest.mode=mini-app requires at least one token-scoped tokenAddresses entry ending in 7777 or 8888 because Mini App routing is tied to the token address.",
            { field: "match.bindings[].tokenAddresses", requiredSuffixes: MINI_APP_TOKEN_SUFFIXES },
          ),
        );
      }
      if (isMiniAppMode && miniAppTokenSuffixes.size > 1) {
        issues.push(
          issue(
            BLOCKING,
            "manifest-binding/mixed-mini-app-token-suffixes",
            "A Mini App artifact cannot mix 7777 Tax Token and 8888 zero-tax token bindings.",
            { field: "match.bindings[].tokenAddresses", suffixes: [...miniAppTokenSuffixes] },
          ),
        );
      }
      if (isThreeR3FVaultUI(manifest) && vaultUI3DTokenFields.length === 0) {
        issues.push(
          issue(
            BLOCKING,
            "manifest-binding/invalid-vault-ui-3d-token",
            `A mode-less ${THREE_R3F_PROFILE_ID} Vault UI requires at least one tokenAddresses proof entry ending in ${VAULT_UI_3D_TOKEN_SUFFIX}.`,
            { field: "match.bindings[].tokenAddresses", requiredSuffix: VAULT_UI_3D_TOKEN_SUFFIX },
          ),
        );
      }
    }
  }
  if (hasTypeBasedBinding(manifest)) {
    issues.push(issue(BLOCKING, "manifest-binding/no-type-based-binding", "Do not use type-based binding for custom UI matching."));
  }
  const manifestLocales = getManifestLocales(manifest);
  const invalidManifestLocales = Array.isArray(manifest.i18n) ? manifest.i18n.filter((locale) => typeof locale !== "string" || locale.trim().length < 2) : [];
  if (!Array.isArray(manifest.i18n) || manifestLocales.length === 0 || invalidManifestLocales.length > 0) {
    issues.push(issue(BLOCKING, "i18n-policy/manifest-locales", "manifest.i18n must declare at least one locale, and every locale must be a string with at least two characters."));
  } else if (new Set(manifestLocales).size !== manifestLocales.length) {
    issues.push(issue(BLOCKING, "i18n-policy/duplicate-manifest-locale", "manifest.i18n must not contain duplicate locales."));
  }
  const manifestEndpoints = normalizeManifestEndpoints(manifest.endpoints);
  if (manifestEndpoints === null) {
    issues.push(issue(BLOCKING, "endpoint-policy/invalid-endpoints", "manifest.endpoints must be a string or array of strings when provided.", { field: "endpoints" }));
  } else {
    if (manifest.endpoints !== undefined && manifestEndpoints.length === 0) {
      issues.push(issue(BLOCKING, "endpoint-policy/invalid-endpoints", "manifest.endpoints must contain at least one HTTPS URL when provided.", { field: "endpoints" }));
    }
    for (const [index, endpoint] of manifestEndpoints.entries()) {
      const field = Array.isArray(manifest.endpoints) ? `endpoints.${index}` : "endpoints";
      const parsedEndpoint = typeof endpoint === "string" ? parseUrl(endpoint) : null;
      if (!isNonEmptyString(endpoint) || !parsedEndpoint) {
        issues.push(issue(BLOCKING, "endpoint-policy/invalid-endpoint-declaration", `Endpoint declaration at ${field} must be a valid absolute HTTPS URL string.`, { field }));
        continue;
      }
      if (parsedEndpoint.protocol !== "https:") {
        issues.push(issue(BLOCKING, "endpoint-policy/https-required", `Endpoint ${endpoint} must use https.`, { field }));
      } else if (parsedEndpoint.username || parsedEndpoint.password) {
        issues.push(issue(BLOCKING, "endpoint-policy/no-credentials", `Endpoint ${endpoint} must not include username or password credentials.`, { field }));
      } else {
        issues.push(
          issue(WARNING, "manual-review/external-endpoint", `Declared external endpoint ${endpoint}. External endpoints are discouraged and require Flap review approval before publish.`, {
            field,
            source: "manifest",
            url: endpoint,
            origin: parsedEndpoint.origin,
            pathname: parsedEndpoint.pathname,
            queryParams: queryParamsForUrl(endpoint),
          }),
        );
      }
    }
  }
  issues.push(...checkExternalFrames(manifest.externalFrames));
  return issues;
}

function checkI18n(i18n, manifestLocales) {
  const issues = [];
  if (!manifestLocales.length) return issues;
  const presentLocales = [];
  for (const locale of manifestLocales) {
    if (!i18n[locale] || typeof i18n[locale] !== "object" || Array.isArray(i18n[locale])) {
      issues.push(issue(BLOCKING, "i18n-policy/missing-locale", `i18n.json must include manifest locale ${locale}.`, { locale }));
    } else {
      presentLocales.push(locale);
    }
  }
  if (presentLocales.length < 2) return issues;

  const allKeys = new Set();
  for (const locale of presentLocales) {
    for (const key of Object.keys(i18n[locale])) allKeys.add(key);
  }
  for (const key of allKeys) {
    for (const locale of presentLocales) {
      if (!Object.prototype.hasOwnProperty.call(i18n[locale], key)) {
        issues.push(issue(BLOCKING, "i18n-policy/missing-locale-key", `${locale} is missing key ${key}.`, { locale, key }));
      }
    }
  }
  return issues;
}

// i18n.json string values are consumable by the component (href, src, tx target)
// but were previously never security-scanned. Treat them as a source surface:
// reject embedded unsafe schemes, hardcoded addresses, and undeclared URLs.
function collectI18nResourceIssues(i18n, declaredFrames, contractPolicy, externalLinkKeys = new Set()) {
  const issues = [];
  if (!i18n || typeof i18n !== "object") return issues;
  const ctx = { declaredFrames, contractPolicy };
  const seen = new Set();
  const walk = (value, resourceKey = null) => {
    if (typeof value === "string") {
      const finding = scanResolvedStringForResources(value, ctx);
      if (finding) {
        if (finding.ruleId === "endpoint-policy/undeclared-url" && externalLinkKeys.has(resourceKey)) return;
        const key = `${finding.ruleId}:${value}`;
        if (!seen.has(key)) {
          seen.add(key);
          issues.push(
            issue(BLOCKING, finding.ruleId, `${finding.message} Found in i18n.json string value.`, { file: "i18n.json" }),
          );
        }
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry, resourceKey);
      return;
    }
    if (value && typeof value === "object") {
      for (const [key, entry] of Object.entries(value)) walk(entry, key);
    }
  };
  walk(i18n);
  return issues;
}

function collectStaticImportSpecs(content) {
  const specs = [];
  const importRegex = /(?:\b(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?|\bimport\s*)["'`]([^"'`]+)["'`]/g;
  for (const match of stripCommentsForScanning(content).matchAll(importRegex)) specs.push(match[1]);
  return specs;
}

function resolveCapabilityRelativeImport(vaultDir, importerPath, spec, extensions) {
  if (!spec.startsWith("./") && !spec.startsWith("../")) return null;
  if (spec.includes("?") || spec.includes("#") || path.isAbsolute(spec)) return null;
  const absoluteBase = path.resolve(path.dirname(importerPath), spec);
  const rel = path.relative(vaultDir, absoluteBase);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  const candidates = [absoluteBase];
  if (!path.extname(absoluteBase)) {
    for (const extension of extensions) candidates.push(`${absoluteBase}${extension}`);
    for (const extension of extensions) candidates.push(path.join(absoluteBase, `index${extension}`));
  }
  return candidates.find((candidate) => fs.existsSync(candidate) && fs.lstatSync(candidate).isFile()) || null;
}

function collectGltfLocalUris(gltfPath, vaultDir, issues) {
  let gltf;
  try {
    gltf = JSON.parse(fs.readFileSync(gltfPath, "utf8"));
  } catch (error) {
    issues.push(issue(BLOCKING, "capability-assets/invalid-gltf", `Cannot parse ${path.relative(vaultDir, gltfPath)}: ${error.message}.`, { file: path.relative(ROOT, gltfPath) }));
    return [];
  }
  const uris = [...(gltf.buffers || []), ...(gltf.images || [])].map((entry) => entry?.uri).filter((uri) => typeof uri === "string");
  const resolved = [];
  for (const uri of uris) {
    if (/^(?:[a-z]+:|\/\/|\/)/i.test(uri) || uri.includes("?") || uri.includes("#") || uri.split(/[\\/]/).includes("..")) {
      issues.push(issue(BLOCKING, "capability-assets/remote-or-escaping-gltf-uri", `GLTF URI ${uri} must reference a local file inside the Mini App package.`, { file: path.relative(ROOT, gltfPath) }));
      continue;
    }
    const target = path.resolve(path.dirname(gltfPath), uri);
    const rel = path.relative(vaultDir, target);
    if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(target) || !fs.lstatSync(target).isFile()) {
      issues.push(issue(BLOCKING, "capability-assets/missing-gltf-resource", `GLTF URI ${uri} does not resolve to a package file.`, { file: path.relative(ROOT, gltfPath) }));
      continue;
    }
    resolved.push(target);
  }
  return resolved;
}

function collectCapabilityImportGraphIssues(vaultDir, manifest) {
  if (!isThreeR3FArtifact(manifest)) return [];
  const issues = [];
  const extensions = capabilityFileExtensions(manifest, ROOT);
  for (const extension of MINI_APP_AUDIO_ASSET_EXTENSIONS) extensions.add(extension);
  const sourceExtensions = new Set(threeR3FProfile(ROOT).sourceExtensions);
  const allFiles = walk(vaultDir).filter((item) => !item.isDirectory && !item.isSymlink).map((item) => item.path);
  const capabilityFiles = new Set(allFiles.filter((file) => extensions.has(path.extname(file).toLowerCase())));
  const roots = [path.join(vaultDir, "Component.tsx"), path.join(vaultDir, "VaultABI.ts")].filter((file) => fs.existsSync(file));
  const reachable = new Set(roots);
  const queue = [...roots];
  while (queue.length) {
    const current = queue.shift();
    const extension = path.extname(current).toLowerCase();
    if (extension === ".gltf") {
      for (const target of collectGltfLocalUris(current, vaultDir, issues)) {
        if (!reachable.has(target)) {
          reachable.add(target);
          queue.push(target);
        }
      }
      continue;
    }
    if (!sourceExtensions.has(extension)) continue;
    const content = fs.readFileSync(current, "utf8");
    for (const spec of collectStaticImportSpecs(content)) {
      if (!spec.startsWith(".") && !spec.startsWith("/")) continue;
      const target = resolveCapabilityRelativeImport(vaultDir, current, spec, extensions);
      if (!target) {
        issues.push(issue(BLOCKING, "imports-and-dependencies/unresolved-or-escaping-import", `Static import ${spec} from ${path.relative(vaultDir, current)} is missing, escapes the package, or has an unsupported extension.`, { file: path.relative(ROOT, current) }));
        continue;
      }
      if (!reachable.has(target)) {
        reachable.add(target);
        queue.push(target);
      }
    }
  }
  for (const file of capabilityFiles) {
    if (!reachable.has(file)) {
      issues.push(issue(BLOCKING, "capability-assets/unreferenced-file", `${path.relative(vaultDir, file)} is not statically reachable from Component.tsx or VaultABI.ts.`, { file: path.relative(ROOT, file) }));
    }
  }
  return issues;
}

function collectLocalVaultActionUsage(source, file, manifest, issues) {
  const declared = manifest?.mode === undefined && localVaultActionDeclaration(manifest?.localVaultActions)
    ? new Set(manifest.localVaultActions)
    : new Set();
  let usesAction = false;
  function memberName(node) {
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    if (ts.isElementAccessExpression(node)) return tsStaticStringValue(node.argumentExpression);
    if (ts.isBindingElement(node)) return tsPropertyNameText(node.propertyName ?? node.name);
    return null;
  }
  function visit(node) {
    const member = memberName(node);
    if (member === "requestLocalVaultProof") {
      issues.push(issue(BLOCKING, "security/local-vault-proof-preview-only", "Project components cannot use the raw proof preview.", {
        file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      }));
    }
    if (member === "executeLocalVaultAction") {
      usesAction = true;
      const call = ts.isCallExpression(node.parent) && node.parent.expression === node ? node.parent : undefined;
      const kind = call?.arguments[0] ? tsStaticStringValue(call.arguments[0]) : null;
      if (!declared.size || (typeof kind === "string" && !declared.has(kind))) {
        issues.push(issue(BLOCKING, "security/undeclared-local-vault-action", "Declare the kinds used by executeLocalVaultAction in manifest.localVaultActions.", {
          file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        }));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return usesAction;
}

function checkCode(vaultDir, manifest, i18n, manifestLocales) {
  const issues = [];
  const requiresRiskStatus = manifest?.mode !== MINI_APP_MODE;
  const folderName = path.basename(vaultDir);
  const declaredFetchUrls = collectDeclaredFetchUrls(manifest);
  const declaredFrames = collectDeclaredFrames(manifest);
  const contractPolicy = collectManifestContractPolicy(manifest);
  const abiFunctionOutputCounts = collectAbiFunctionOutputCounts(vaultDir);
  const oracleProvisionDetails = getRuntimeOracleProvisionDetails();
  issues.push(...collectCapabilityImportGraphIssues(vaultDir, manifest));
  const sourceFiles = walk(vaultDir).filter((item) => !item.isDirectory && !item.isSymlink && item.name.match(/\.(ts|tsx|js|jsx)$/));
  const externalLinkI18nKeys = new Set();
  for (const item of sourceFiles) {
    const content = stripCommentsForScanning(fs.readFileSync(item.path, "utf8"));
    for (const key of collectExternalLinkI18nKeys(collectExternalLinkUsages(content, path.relative(ROOT, item.path)))) {
      externalLinkI18nKeys.add(key);
    }
  }
  issues.push(...collectI18nResourceIssues(i18n, declaredFrames, contractPolicy, externalLinkI18nKeys));
  for (const item of sourceFiles) {
    const rel = path.relative(ROOT, item.path);
    const content = fs.readFileSync(item.path, "utf8");
    issues.push(...collectSourceSyntaxIssues(rel, content));
    const scanContent = stripCommentsForScanning(content);
    const querySourceFile = createTsSourceFile(rel, content);
    const usesLocalVaultAction = collectLocalVaultActionUsage(querySourceFile, rel, manifest, issues);
    const supportsCopyText = item.name === "Component.tsx" && isStandaloneApp(manifest) && !manifestCapabilityIds(manifest).length;
    const { ranges: copyTextRanges, templateStarts: copyTextTemplateStarts } = supportsCopyText
      ? collectCopyTextSourceRanges(querySourceFile, ts)
      : { ranges: [], templateStarts: new Set() };
    const reviewedAgentRanges = supportsCopyText ? collectReviewedAgentInstructionRanges(vaultDir, querySourceFile, ts) : [];
    let copyTextReviewIndex = Infinity;
    const recordCopyText = (index) => { copyTextReviewIndex = Math.min(copyTextReviewIndex, index); };
    const isCopyTextMatch = (index, length) => {
      if (!copyTextRanges.some(([start, end]) => index >= start && index + length <= end)) return false;
      recordCopyText(index);
      return true;
    };
    const isReviewedAgentMatch = (index, length) => {
      if (!reviewedAgentRanges.some(([start, end]) => index >= start && index + length <= end)) return false;
      recordCopyText(index);
      return true;
    };
    const queryBindings = collectLexicalBindings(querySourceFile);
    issues.push(...collectFsiReadIssues(querySourceFile, ts, manifest.endpoints, rel));
    issues.push(...collectBinanceReadIssues(querySourceFile, ts, manifest.endpoints, rel, {
      resolvePropertyKey: (expression) => resolveLexicalStaticString(expression, querySourceFile, queryBindings),
    }));
    issues.push(...collectQueryEncoderMutationIssues(querySourceFile, ts,
      (encoder) => !hasVisibleLexicalBinding(encoder, querySourceFile, queryBindings), rel));
    const directFetchUsages = collectDirectFetchUsages(content, rel, declaredFetchUrls, manifest.endpoints);
    const allowedDirectFetchTargetRanges = directFetchUsages.filter((usage) => usage.allowed && usage.targetRange).map((usage) => usage.targetRange);
    const externalLinkUsages = collectExternalLinkUsages(scanContent, rel);
    const externalLinkRanges = externalLinkUsages.map((usage) => [usage.tagStart, usage.tagEnd]);
    const externalLinkUrlSourceRanges = collectExternalLinkUrlSourceRanges(content, rel, externalLinkUsages);
    const externalLinkAllowedRanges = [...externalLinkRanges, ...externalLinkUrlSourceRanges];
    const binanceImageAnalysis = collectBinanceImageUsageAnalysis(content, rel);
    const cardImageMedia = collectCardImageMediaUsage(querySourceFile, rel, { allowBitmap: isThreeR3FArtifact(manifest) });
    const approvedResourceRanges = [...externalLinkAllowedRanges, ...binanceImageAnalysis.allowedUrlRanges, ...cardImageMedia.allowedUrlRanges];
    if (manifest?.mode === MINI_APP_MODE && item.name === "Component.tsx" && !hasMiniAppFullHeightRoot(content)) {
      issues.push(
        issue(
          BLOCKING,
          "mini-app-layout/missing-full-height-root",
          "Mini App Component.tsx must put a full-height class or inline height on the outermost returned layout element.",
          { file: rel },
        ),
      );
    }
    if (isThreeR3FArtifact(manifest) && item.name === "Component.tsx") {
      for (const attribute of ["data-flap-3d-state", "data-flap-3d-renderer"]) {
        if (!content.includes(attribute)) {
          issues.push(issue(BLOCKING, "three-r3f/missing-deterministic-state", `3D artifact root must expose ${attribute} for host and E2E observability.`, { file: rel, attribute }));
        }
      }
    }
    const checks = [
      [/\b(?:window|globalThis|global|self)\.(?:ethereum|web3|solana|BinanceChain|tronWeb|coinbaseWalletExtension|okxwallet|trustwallet)\b/, "forbidden-api/direct-window-ethereum", "Direct injected wallet provider access is not allowed."],
      [/\b(?:window|globalThis|global|self)\s*\[\s*["'`](?:ethereum|web3|solana|BinanceChain|tronWeb|coinbaseWalletExtension|okxwallet|trustwallet)["'`]\s*\]/, "forbidden-api/direct-window-ethereum", "Direct injected wallet provider access is not allowed."],
      [/\b(?:ethereum|web3|solana|BinanceChain|tronWeb)\.(?:request|send|sendAsync|enable|currentProvider|signMessage|signTransaction|signAllTransactions|signAndSendTransaction)\b/, "forbidden-api/direct-window-ethereum", "Direct wallet provider request/signing APIs are not allowed."],
      [/\bweb3\.eth\.(?:sendTransaction|sign|personal)\b/, "forbidden-api/direct-window-ethereum", "Direct web3 wallet transaction/signing APIs are not allowed."],
      [/\{\s*(?:ethereum|web3|solana|BinanceChain|tronWeb|coinbaseWalletExtension|okxwallet|trustwallet)\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/direct-window-ethereum", "Destructuring injected wallet providers from browser globals is not allowed."],
      [/\b(?:request|send|sendAsync)\s*\(\s*(?:\{\s*method\s*:\s*)?["'`](?:eth_|wallet_|personal_)/, "forbidden-api/direct-window-ethereum", "Raw wallet RPC request/send calls are not allowed."],
      [/["'`](?:personal_sign|eth_sign(?:TypedData(?:_v[134])?)?|eth_sendTransaction|eth_requestAccounts|wallet_[A-Za-z0-9_]+|eth_decrypt|eth_getEncryptionPublicKey|eip6963:(?:requestProvider|announceProvider))["'`]/, "forbidden-api/direct-window-ethereum", "Wallet signing, transaction, permission, or provider-discovery RPC methods are not allowed."],
      [/\beval\s*\(/, "forbidden-api/eval", "eval() is not allowed."],
      [/\(\s*0\s*,\s*eval\s*\)/, "forbidden-api/eval", "Indirect eval via the comma operator is not allowed."],
      [/\(\s*0\s*,\s*fetch\s*\)/, "forbidden-api/browser-network", "Indirect fetch via the comma operator is not allowed inside Vault components."],
      [/\b(?:new\s+)?Function\s*\(/, "forbidden-api/function-constructor", "Function constructor usage is not allowed."],
      [/\.\s*constructor\s*\(\s*["'`]/, "forbidden-api/function-constructor", "Calling .constructor(...) as a Function-constructor escape is not allowed."],
      [/\b(?:window\.)?set(?:Timeout|Interval)\s*\(\s*["'`]/, "forbidden-api/eval", "String-based timer callbacks are eval-like and are not allowed."],
      [/<iframe\b/i, "forbidden-api/iframe", "raw iframe UI is not allowed. Use ReviewedFrame for reviewed display-only externalFrames."],
      [/document\.createElement\s*\(\s*["'`]iframe["'`]\s*\)/, "forbidden-api/iframe", "raw iframe creation is not allowed. Use ReviewedFrame for reviewed display-only externalFrames."],
      [/<script\b/i, "forbidden-api/script", "script injection is not allowed."],
      [/document\.createElement\s*\(\s*["'`]script["'`]\s*\)/, "forbidden-api/script", "script injection is not allowed."],
      [/\bdocument\.write(?:ln)?\s*\(/, "forbidden-api/script", "document.write/writeln is not allowed inside Vault components."],
      [/\bdocument\.(?:open|close)\s*\(/, "forbidden-api/script", "document.open/close can replace the host page and are not allowed inside Vault components."],
      [/\.\s*(?:innerHTML|outerHTML)\s*=/, "forbidden-api/script", "Direct HTML replacement is not allowed inside Vault components."],
      [/\.\s*insertAdjacentHTML\s*\(/, "forbidden-api/script", "HTML injection APIs are not allowed inside Vault components."],
      [/dangerouslySetInnerHTML/, "forbidden-api/dangerously-set-inner-html", "dangerouslySetInnerHTML needs explicit review and is blocked by default."],
      [/import\s*\(\s*["'`]https?:\/\//, "forbidden-api/remote-import", "Runtime remote import is not allowed inside Vault components."],
      [/\bnavigator\s*(?:\?\.|\.)\s*clipboard\b/, "forbidden-api/clipboard", "Clipboard access and programmatic copy are not allowed inside Vault components."],
      [/\bdocument\s*(?:\?\.|\.)\s*execCommand\s*\(\s*["'`]copy["'`]/i, "forbidden-api/clipboard", "document.execCommand(\"copy\") is not allowed inside Vault components."],
      [/\bClipboardItem\b/, "forbidden-api/clipboard", "ClipboardItem is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self|navigator|document)\s*\[[^\]\n]+\]/, "forbidden-api/browser-global-escape", "Computed browser global access is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:window|globalThis|global|self|navigator|document)\b(?!\s*[.[\]])/, "forbidden-api/browser-global-escape", "Aliasing browser globals is not allowed inside Vault components."],
      [/\{\s*[^}\n]+\}\s*=\s*(?:window|globalThis|global|self|navigator|document)\b/, "forbidden-api/browser-global-escape", "Destructuring browser globals is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|global|self)\.)?fetch\b/, "forbidden-api/browser-network", "Aliasing fetch is not allowed inside Vault components."],
      [/\{\s*fetch\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/browser-network", "Destructuring fetch from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self)\.fetch\b/, "forbidden-api/browser-network", "Direct browser fetch access is not allowed inside Vault components."],
      [/\bnew\s+XMLHttpRequest\s*\(|\bXMLHttpRequest\s*\(/, "forbidden-api/browser-network", "XMLHttpRequest is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|global|self)\.)?XMLHttpRequest\b/, "forbidden-api/browser-network", "Aliasing XMLHttpRequest is not allowed inside Vault components."],
      [/\{\s*XMLHttpRequest\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/browser-network", "Destructuring XMLHttpRequest from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self)\.XMLHttpRequest\b/, "forbidden-api/browser-network", "XMLHttpRequest is not allowed inside Vault components."],
      [/\bnew\s+WebSocket\s*\(|\bWebSocket\s*\(/, "forbidden-api/browser-network", "WebSocket is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|global|self)\.)?WebSocket\b/, "forbidden-api/browser-network", "Aliasing WebSocket is not allowed inside Vault components."],
      [/\{\s*WebSocket\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/browser-network", "Destructuring WebSocket from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self)\.WebSocket\b/, "forbidden-api/browser-network", "WebSocket is not allowed inside Vault components."],
      [/\bnew\s+EventSource\s*\(|\bEventSource\s*\(/, "forbidden-api/browser-network", "EventSource is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|global|self)\.)?EventSource\b/, "forbidden-api/browser-network", "Aliasing EventSource is not allowed inside Vault components."],
      [/\{\s*EventSource\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/browser-network", "Destructuring EventSource from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self)\.EventSource\b/, "forbidden-api/browser-network", "EventSource is not allowed inside Vault components."],
      [/\bnavigator\.sendBeacon\s*\(/, "forbidden-api/browser-network", "navigator.sendBeacon is not allowed inside Vault components."],
      [/\bnavigator\.sendBeacon\b/, "forbidden-api/browser-network", "navigator.sendBeacon access is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*navigator\.sendBeacon\b/, "forbidden-api/browser-network", "Aliasing navigator.sendBeacon is not allowed inside Vault components."],
      [/\{\s*sendBeacon\b[^}]*\}\s*=\s*navigator\b/, "forbidden-api/browser-network", "Destructuring sendBeacon from navigator is not allowed inside Vault components."],
      [/\bnew\s+Image\s*\(|\bImage\s*\(/, "forbidden-api/browser-network", "Image network loading is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|global|self)\.)?Image\b/, "forbidden-api/browser-network", "Aliasing Image is not allowed inside Vault components."],
      [/\{\s*Image\b[^}]*\}\s*=\s*(?:window|globalThis|global|self)\b/, "forbidden-api/browser-network", "Destructuring Image from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|global|self)\.Image\b/, "forbidden-api/browser-network", "Image network loading is not allowed inside Vault components."],
      [/document\.createElement\s*\(\s*["'`]img["'`]\s*\)/, "forbidden-api/browser-network", "Dynamic image elements are not allowed inside Vault components."],
      [/\b(?:window\.|globalThis\.|self\.)?(?:localStorage|sessionStorage)\b/, "forbidden-api/browser-storage", "Browser storage APIs are not allowed inside Vault components."],
      [/\b(?:window\.|globalThis\.|self\.)?indexedDB\b/, "forbidden-api/browser-storage", "indexedDB is not allowed inside Vault components."],
      [/\b(?:window\.|globalThis\.|self\.)?caches\b/, "forbidden-api/browser-storage", "Cache Storage is not allowed inside Vault components."],
      [/\bdocument\.cookie\b/, "forbidden-api/browser-storage", "document.cookie is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:window|globalThis|self)\.open\b/, "forbidden-api/browser-navigation", "Aliasing window.open is not allowed inside Vault components."],
      [/\{\s*open\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/browser-navigation", "Destructuring open from browser globals is not allowed inside Vault components."],
      [/(?<![.\w$])open\s*(?:\?\.)?\(\s*["'`]/, "forbidden-api/browser-navigation", "Global open() is not allowed. Use reviewed explorer-only window.open or AddressLink."],
      [/\b(?:window|globalThis|self)\.location\b|\blocation\.(?:href|assign|replace|reload)\b/, "forbidden-api/browser-navigation", "Browser navigation is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:window|globalThis|self)\.location\b/, "forbidden-api/browser-navigation", "Aliasing browser location is not allowed inside Vault components."],
      [/\{\s*location\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/browser-navigation", "Destructuring location from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|self)\.history\b|\bhistory\.(?:pushState|replaceState|go|back|forward)\b/, "forbidden-api/browser-navigation", "Browser history mutation is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:window|globalThis|self)\.history\b/, "forbidden-api/browser-navigation", "Aliasing browser history is not allowed inside Vault components."],
      [/\{\s*history\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/browser-navigation", "Destructuring history from browser globals is not allowed inside Vault components."],
      [/\bnew\s+(?:Worker|SharedWorker)\s*\(|\b(?:Worker|SharedWorker)\s*\(/, "forbidden-api/browser-worker", "Worker APIs are not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|self)\.)?(?:Worker|SharedWorker)\b/, "forbidden-api/browser-worker", "Aliasing Worker APIs is not allowed inside Vault components."],
      [/\{\s*(?:Worker|SharedWorker)\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/browser-worker", "Destructuring Worker APIs from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|self)\.(?:Worker|SharedWorker)\b/, "forbidden-api/browser-worker", "Worker APIs are not allowed inside Vault components."],
      [/\bnavigator\.serviceWorker\b/, "forbidden-api/browser-worker", "Service Worker APIs are not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*navigator\.serviceWorker\b/, "forbidden-api/browser-worker", "Aliasing serviceWorker is not allowed inside Vault components."],
      [/\{\s*serviceWorker\b[^}]*\}\s*=\s*navigator\b/, "forbidden-api/browser-worker", "Destructuring serviceWorker from navigator is not allowed inside Vault components."],
      [/\bnew\s+BroadcastChannel\s*\(|\bBroadcastChannel\s*\(/, "forbidden-api/cross-context-messaging", "BroadcastChannel is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|self)\.)?BroadcastChannel\b/, "forbidden-api/cross-context-messaging", "Aliasing BroadcastChannel is not allowed inside Vault components."],
      [/\{\s*BroadcastChannel\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/cross-context-messaging", "Destructuring BroadcastChannel from browser globals is not allowed inside Vault components."],
      [/\b(?:window|globalThis|self)\.BroadcastChannel\b/, "forbidden-api/cross-context-messaging", "BroadcastChannel is not allowed inside Vault components."],
      [/\b(?:window|globalThis|self)\.postMessage\b/, "forbidden-api/cross-context-messaging", "postMessage is not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:window|globalThis|self)\.postMessage\b/, "forbidden-api/cross-context-messaging", "Aliasing postMessage is not allowed inside Vault components."],
      [/\{\s*postMessage\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/cross-context-messaging", "Destructuring postMessage from browser globals is not allowed inside Vault components."],
      [/\baddEventListener\s*\(\s*["'`]message["'`]/, "forbidden-api/cross-context-messaging", "Listening to postMessage events is not allowed inside Vault components."],
      [/\b(?:window|globalThis|self)\.onmessage\s*=/, "forbidden-api/cross-context-messaging", "Listening to postMessage events is not allowed inside Vault components."],
      [/\bnavigator\.(?:geolocation|mediaDevices|permissions)\b/, "forbidden-api/browser-permission", "Browser permission APIs are not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*navigator\.(?:geolocation|mediaDevices|permissions)\b/, "forbidden-api/browser-permission", "Aliasing browser permission APIs is not allowed inside Vault components."],
      [/\{\s*(?:geolocation|mediaDevices|permissions)\b[^}]*\}\s*=\s*navigator\b/, "forbidden-api/browser-permission", "Destructuring browser permission APIs from navigator is not allowed inside Vault components."],
      [/\bNotification\.(?:requestPermission|permission)\b|\bnew\s+Notification\s*\(/, "forbidden-api/browser-permission", "Notification APIs are not allowed inside Vault components."],
      [/\b(?:const|let|var)\s+[$A-Z_a-z][$\w]*\s*=\s*(?:(?:window|globalThis|self)\.)?Notification\b/, "forbidden-api/browser-permission", "Aliasing Notification is not allowed inside Vault components."],
      [/\{\s*Notification\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/, "forbidden-api/browser-permission", "Destructuring Notification from browser globals is not allowed inside Vault components."],
    ];
    for (const [pattern, ruleId, message] of checks) {
      const match = pattern.exec(scanContent);
      if (match) {
        issues.push(issue(BLOCKING, ruleId, message, { file: rel, line: lineForIndex(scanContent, match.index) }));
      }
    }
    if (isThreeR3FArtifact(manifest)) {
      const createElementRegex = /\bdocument\s*(?:\?\.|\.)\s*createElement\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g;
      for (const match of scanContent.matchAll(createElementRegex)) {
        if (match[1].toLowerCase() !== "canvas") {
          issues.push(issue(BLOCKING, "forbidden-api/browser-dom-creation", `3D Mini Apps may use document.createElement only for canvas, not ${match[1]}.`, { file: rel, line: lineForIndex(scanContent, match.index ?? -1) }));
        }
      }
    }
    issues.push(...checkNftAccountSource(content, rel));
    if (!isStandaloneApp(manifest)) issues.push(...checkResolvedContractSource(content, rel, manifest?.match?.bindings ?? []));
    issues.push(...collectBrowserGlobalMemberIssues(scanContent, rel, manifest));
    issues.push(...collectWindowOpenIssues(scanContent, rel));
    issues.push(...collectAstSecurityIssues(content, rel, {
      declaredFrames, contractPolicy, externalLinkUrlSourceRanges: approvedResourceRanges,
      copyTextTemplateStarts, recordCopyText,
    }));
    if (item.name === "Component.tsx" || item.name === "LaunchConfig.tsx") {
      issues.push(...collectHardcodedVisibleCopyIssues(scanContent, rel, copyTextRanges));
      issues.push(...collectInlineSvgIssues(content, rel));
    }
    const importRegex = /from\s+["'`]([^"'`]+)["'`]|import\s+["'`]([^"'`]+)["'`]/g;
    for (const match of scanContent.matchAll(importRegex)) {
      const spec = match[1] || match[2];
      if (spec.startsWith("./") || spec.startsWith("../")) {
        const importerDir = path.dirname(item.path);
        const isAudioImport = isMiniAppAudioImportSpec(spec) && path.resolve(importerDir) === path.resolve(vaultDir) && fs.existsSync(path.join(importerDir, spec));
        const isCapabilityRelativeImport = isThreeR3FArtifact(manifest) && Boolean(resolveCapabilityRelativeImport(vaultDir, item.path, spec, new Set([...capabilityFileExtensions(manifest, ROOT), ...MINI_APP_AUDIO_ASSET_EXTENSIONS])));
        if (!isAudioImport && !isCapabilityRelativeImport && !ALLOWED_RELATIVE_IMPORTS.has(normalizeRelativeImport(spec))) {
          issues.push(issue(BLOCKING, "imports-and-dependencies/disallowed-relative-import", `Only ./VaultABI and the declared ./LaunchConfig surface may be imported from a default Vault package. Vault UI and Mini App may also import top-level reviewed audio assets. ${spec} is not allowed.`, { file: rel }));
        }
      } else if (FORBIDDEN_IMPORTS.some((blocked) => spec === blocked || spec.startsWith(`${blocked}/`))) {
        issues.push(issue(BLOCKING, "imports-and-dependencies/forbidden-import", `Forbidden import ${spec}. Use Flap SDK/UI primitives instead.`, { file: rel }));
      } else if (sharedRuntimeImportRoot(spec)) {
        issues.push(issue(BLOCKING, "imports-and-dependencies/deep-shared-runtime-import", `Deep import ${spec} is not allowed. Import from the shared ${sharedRuntimeImportRoot(spec)} barrel instead.`, { file: rel }));
      } else if (/sdk/i.test(spec) && !isAllowedPackageImport(spec) && !isCapabilityImportAllowed(spec, manifest, ROOT)) {
        issues.push(issue(BLOCKING, "imports-and-dependencies/external-sdk-package", `External SDK-style import ${spec} is not allowed. Use the shared @/src/sdk and @/src/ui surfaces only.`, { file: rel }));
      } else if (!isAllowedPackageImport(spec) && !isCapabilityImportAllowed(spec, manifest, ROOT)) {
        issues.push(issue(BLOCKING, "imports-and-dependencies/unreviewed-import", `Import ${spec} is not in the approved allowlist.`, { file: rel }));
      }
    }
    const walletUtilityImportRegex =
      /import\s*\{[^}]*\b(?:createWalletClient|custom|privateKeyToAccount|toAccount|signMessage|signTypedData|signTransaction)\b[^}]*\}\s*from\s*["'`]viem(?:\/accounts)?["'`]/g;
    for (const match of scanContent.matchAll(walletUtilityImportRegex)) {
      issues.push(
        issue(
          BLOCKING,
          "imports-and-dependencies/forbidden-import",
          "Wallet-client and signing utilities from viem are not allowed inside Vault source. Use the Flap SDK wallet/contract methods.",
          { file: rel, line: lineForIndex(scanContent, match.index ?? -1) },
        ),
      );
    }
    issues.push(...collectDynamicImportIssues(content, rel));
    issues.push(...collectReviewedFrameIssues(scanContent, rel, declaredFrames));
    const staticImgSrcUrls = collectStaticImgSrcUrls(scanContent, rel);
    issues.push(...collectIpfsContentIssues(scanContent, rel).map((item) => issue(item.severity, item.ruleId, item.message, item)));
    issues.push(...collectNftMetadataImageUsageIssues(scanContent, rel));
    issues.push(...binanceImageAnalysis.issues);
    issues.push(...cardImageMedia.issues.map((item) => issue(item.severity, item.ruleId, item.message, item)));
    const requireRegex = /\brequire\s*\(/g;
    for (const match of scanContent.matchAll(requireRegex)) {
      if (isCopyTextMatch(match.index, match[0].length) || isReviewedAgentMatch(match.index, match[0].length)) continue;
      issues.push(issue(BLOCKING, "imports-and-dependencies/require-call", "CommonJS require() is not allowed inside a Vault package.", { file: rel, line: lineForIndex(scanContent, match.index ?? -1) }));
    }
    for (const oracleUsage of collectReadOracleUsages(scanContent, rel)) {
      const provision = oracleProvisionDetails.get(oracleUsage.oracleId);
      const isBuiltInOracle = provision?.source === "built-in";
      issues.push(
        issue(
          isBuiltInOracle ? WARNING : BLOCKING,
          "manual-review/oracle-usage",
          isBuiltInOracle
            ? `Oracle ${oracleUsage.oracleId} is used by code and is provisioned through ${provision.source}. Flap Artifact Workbench/runtime must still review the oracle endpoint and params before production publish.`
            : provision
              ? `Oracle ${oracleUsage.oracleId} is provisioned only through ${RUNTIME_ORACLE_REGISTRY_ENV}. Template source packages must use built-in runtime oracle ids so Workbench production validates the same package. Promote this oracle to the shared runtime or switch to an existing built-in oracle id before packaging.`
            : `Oracle ${oracleUsage.oracleId} is used by code but is not provisioned by the runtime oracle registry. Do not declare oracle config in manifest.json; Flap Artifact Workbench/runtime must review and provision it before packaging.`,
          {
            ...oracleUsage,
            provisioned: Boolean(provision),
            source: provision?.source ?? "missing",
            endpoints: provision?.endpoints ?? [],
            allowedParams: provision?.allowedParams ?? [],
            fixedParams: provision?.fixedParams ?? {},
          },
        ),
      );
    }
    for (const usage of externalLinkUsages) {
      if (typeof usage.url !== "string" || !usage.url) continue;
      const parsedLink = parseUrl(usage.url);
      issues.push(
        issue(
          INFO,
          "manual-review/external-link",
          `ExternalLink sends users to third-party destination ${usage.url}. Third-party links open behind a risk confirmation and are listed for Flap human review before publish.`,
          {
            url: usage.url,
            origin: parsedLink?.origin ?? null,
            pathname: parsedLink?.pathname ?? null,
            queryParams: queryParamsForUrl(usage.url),
            file: rel,
            line: usage.line,
          },
        ),
      );
    }
    const externalUrlRegex = /\b(?:https?:\/\/|wss?:\/\/|ipfs:\/\/|ar:\/\/)[^\s"'`<>)]+/g;
    const dataUrlRegex = /\bdata:(?:image|video|audio|text\/html)[^\s"'`)]+/gi;
    const relativeFetchRegex = /\bfetch\s*\(\s*["'`]\/(?!\/)[^"'`)]*["'`]/g;
    const externalNavigationRegexes = [
      /\bhref\s*=\s*(?:\{)?["'`](https?:\/\/[^"'`\s}]+)["'`]/g,
      /\bwindow\.open\s*\(\s*["'`](https?:\/\/[^"'`\s]+)["'`]/g,
      /\blocation(?:\.href)?\s*=\s*["'`](https?:\/\/[^"'`\s]+)["'`]/g,
      /\blocation\.(?:assign|replace)\s*\(\s*["'`](https?:\/\/[^"'`\s]+)["'`]/g,
      /\brouter\.(?:push|replace)\s*\(\s*["'`](https?:\/\/[^"'`\s]+)["'`]/g,
    ];
    for (const match of scanContent.matchAll(relativeFetchRegex)) {
      issues.push(
        issue(
          BLOCKING,
          "endpoint-policy/relative-endpoint",
          "Host-relative fetch calls are not allowed inside Vault source because they can hide private app endpoints.",
          { file: rel, line: lineForIndex(scanContent, match.index) },
        ),
      );
    }
    for (const usage of directFetchUsages) {
      if (!usage.allowed) {
        issues.push(
          issue(
            BLOCKING,
            "endpoint-policy/direct-fetch",
            usage.fetchSafetyIssue ?? "fetch() requires a declared static HTTPS URL, or encoded query-value interpolation on a reviewed FSI, taxed.fun or Binance endpoint with explicit safe request options.",
            { file: rel, line: usage.line },
          ),
        );
      } else {
        issues.push(
          issue(WARNING, "manual-review/external-endpoint", `fetch() uses declared external endpoint ${usage.staticTarget}. External endpoint usage requires Flap review approval before publish.`, {
            source: "fetch",
            url: usage.staticTarget,
            origin: usage.parsedTarget.origin,
            pathname: usage.parsedTarget.pathname,
            queryParams: queryParamsForUrl(usage.staticTarget),
            dynamicQuery: usage.dynamicQuery,
            targetExpression: usage.targetExpression,
            file: rel,
            line: usage.line,
          }),
        );
      }
    }
    for (const navigationRegex of externalNavigationRegexes) {
      for (const match of scanContent.matchAll(navigationRegex)) {
        const url = sanitizeUrlLiteral(match[1]);
        if (!isApprovedNavigationUrl(url)) {
          issues.push(
            issue(
              BLOCKING,
              "navigation-policy/unapproved-external-navigation",
              `External navigation ${url} is not allowed inside a Vault component. Keep user-facing navigation on the chain explorer or an approved external-link host, and use the ExternalLink component from @/src/ui for other third-party links.`,
              { file: rel, line: lineForIndex(scanContent, match.index) },
            ),
          );
        }
      }
    }
    for (const match of scanContent.matchAll(externalUrlRegex)) {
      if (isIndexWithinRanges(match.index, approvedResourceRanges) || isIndexWithinRanges(match.index, allowedDirectFetchTargetRanges)) continue;
      const url = sanitizeUrlLiteral(match[0]);
      if (!isAllowlistedExternalUrl(url, declaredFrames) && !isCopyTextMatch(match.index, match[0].length)
        && !(isReviewedAgentRpcUrl(url) && isReviewedAgentMatch(match.index, match[0].length))) {
        issues.push(issue(BLOCKING, "endpoint-policy/undeclared-url", `URL ${url} is not an approved non-fetch resource. manifest.endpoints authorizes only direct static HTTPS fetch(...) targets. For user-facing navigation, use ExternalLink; for images, use host media, BinanceImage for exact-host bin.bnbstatic.com, or IpfsImage/IpfsBackground.`, { file: rel, line: lineForIndex(scanContent, match.index) }));
      }
    }
    for (const match of scanContent.matchAll(dataUrlRegex)) {
      issues.push(
        issue(
          BLOCKING,
          "media-policy/remote-media",
          "Embedded data URL media is not allowed inside Vault source. Use Flap-controlled media/runtime policy instead.",
          { file: rel, line: lineForIndex(scanContent, match.index) },
        ),
      );
    }
    for (const scheme of UNSAFE_RESOURCE_SCHEMES) {
      let schemeIndex = scanContent.toLowerCase().indexOf(scheme);
      if (scheme === "data:" && schemeIndex >= 0) {
        schemeIndex = -1;
        const propertyOffsets = collectDataPropertySchemeOffsets(querySourceFile, ts);
        for (const { index } of scanContent.matchAll(/data:/gi)) {
          if (propertyOffsets.has(index)) continue;
          const range = [...copyTextRanges, ...reviewedAgentRanges].find(([start, end]) => index >= start && index + scheme.length <= end);
          if (range && isCopyTextDataProperty(scanContent.slice(...range), index - range[0])) continue;
          schemeIndex = index;
          break;
        }
      }
      if (schemeIndex >= 0) {
        issues.push(
          issue(
            BLOCKING,
            "endpoint-policy/undeclared-url",
            `${scheme} resource literals are not allowed inside Vault source. Use Flap-controlled runtime media/oracle provisioning instead.`,
            { file: rel, line: lineForIndex(scanContent, schemeIndex) },
          ),
        );
      }
    }
    if (/url\(\s*["']?(?:https?:\/\/|ipfs:\/\/|ar:\/\/|data:)/i.test(scanContent)) {
      issues.push(issue(BLOCKING, "media-policy/remote-media", "Remote media is not developer-declared in this template. Use Flap-controlled media/runtime policy instead.", { file: rel }));
    }
    for (const imageSrc of staticImgSrcUrls) {
      if (/^(?:https?:\/\/|\/\/|ipfs:\/\/|ar:\/\/|data:)/i.test(imageSrc.url)) {
        issues.push(issue(BLOCKING, "media-policy/remote-media", "Remote image sources must use BinanceImage for exact-host bin.bnbstatic.com URLs, or IpfsImage/IpfsBackground for controlled IPFS media. Raw remote <img> remains blocked.", imageSrc));
      }
    }
    const hardcodedAddressRegex = /["'`]0x[a-fA-F0-9]{40}["'`]/g;
    for (const match of scanContent.matchAll(hardcodedAddressRegex)) {
      const normalizedAddress = normalizeAddress(match[0].slice(1, -1));
      if ((!normalizedAddress || !contractPolicy.all.has(normalizedAddress)) && !isCopyTextMatch(match.index + 1, match[0].length - 2)) {
        issues.push(issue(BLOCKING, "security/hardcoded-address", `Hardcoded address ${match[0]} found in Vault source. Use runtime context addresses or declare intentional external contract addresses in manifest.`, { file: rel, line: lineForIndex(scanContent, match.index) }));
      }
    }
    if (Number.isFinite(copyTextReviewIndex)) {
      issues.push(issue(WARNING, "manual-review/copy-text", "Review the instructions users can copy before publishing this App.", { file: rel, line: lineForIndex(scanContent, copyTextReviewIndex) }));
    }
    if (/refetchInterval\s*:\s*([0-4]?\d{1,3})(?!\d)/.test(scanContent)) {
      issues.push(issue(BLOCKING, "performance/refetch-too-fast", "refetchInterval below 5000ms is not allowed in Vault source.", { file: rel }));
    }
    const standardErc20NameRegex = new RegExp(
      String.raw`(?:\bname\s*:\s*["'](?:${STANDARD_ERC20_METHODS.join("|")})["']|\b(?:${STANDARD_ERC20_METHODS.join("|")})\s*\()`,
    );
    if (item.name === "VaultABI.ts" && hasUnparsedHumanReadableAbi(scanContent)) {
      issues.push(
        issue(
          BLOCKING,
          "contract-abi/human-readable-requires-parse-abi",
          "VaultABI.ts exports human-readable ABI signature strings without parseAbi(...). viem runtime calls expect parsed object ABI fragments, so raw signature strings can fail at preview/runtime.",
          { file: rel },
        ),
      );
    }
    if (item.name === "VaultABI.ts" && standardErc20NameRegex.test(scanContent)) {
      issues.push(
        issue(
          BLOCKING,
          "contract-abi/standard-erc20-in-vault-abi",
          "Standard ERC20 ABI is already provided by @/src/sdk. Keep VaultABI.ts for Vault methods and custom non-standard token mechanics only.",
          { file: rel },
        ),
      );
    }
    const hasUserWritePath = usesLocalVaultAction || /\b(?:writeContract|simulateContract|withdrawNftAccount)\s*\(|<TxButton\b/.test(scanContent);
    if (item.name === "LaunchConfig.tsx" && hasUserWritePath) {
      issues.push(
        issue(
          BLOCKING,
          "launch-config/write-capability",
          "LaunchConfig.tsx must not simulate or send transactions. It may only collect structured values through onChange; the Flap host owns confirmation and launch writes.",
          { file: rel },
        ),
      );
    }
    const hasMarketPhaseHandling = /\b(?:marketPhase|isActionAvailableForPhase)\b/.test(scanContent);
    if (!isStandaloneApp(manifest) && item.name === "Component.tsx" && hasUserWritePath && !hasMarketPhaseHandling) {
      issues.push(
        issue(
          BLOCKING,
          "manual-review/action-stage-gating",
          "Component has a user write path but does not reference marketPhase or isActionAvailableForPhase. Stage-gated actions must state whether they run in internal-market, DEX-listed, both, or read-only mode.",
          { file: rel },
        ),
      );
    }
    const hasComponentRiskStatusIntegration = item.name === "Component.tsx" ? hasRiskStatusIntegration(scanContent) : false;
    if (item.name === "Component.tsx" && requiresRiskStatus && !hasComponentRiskStatusIntegration) {
      issues.push(
        issue(
          BLOCKING,
          "risk-status/missing-host-risk-state",
          "Every onboarded Vault UI must read and visibly render the current contract risk status from host Vault/TaxInfo context. If the host risk level is unavailable, render a prominent message that this Vault must add risk-status integration.",
          { file: rel },
        ),
      );
    }
    if (item.name === "Component.tsx") {
      issues.push(...collectMultipleOutputObjectReadIssues(content, rel, abiFunctionOutputCounts));
      issues.push(...collectTxButtonStateIssues(content, rel));
      if (requiresRiskStatus && hasComponentRiskStatusIntegration && !hasProminentRiskStatusPlacement(scanContent, cardImageMedia.imageTagStarts)) {
        issues.push(
          issue(
            BLOCKING,
            "risk-status/not-prominent-placement",
            "The current contract risk status must be placed within the first three Vault business rows, before any preview, hero, banner, showcase, media, chart, or large visual block.",
            { file: rel },
          ),
        );
      }
      if (requiresRiskStatus) issues.push(...collectManualLowRiskLabelIssues(scanContent, i18n, manifestLocales, rel));
      issues.push(...collectRowHeavyDashboardIssues(scanContent, rel, folderName));
    }
    if (/Number\s*\([^)]*(amount|balance|allowance|deposit|claim|reward)/i.test(scanContent)) {
      issues.push(issue(BLOCKING, "contract-abi/number-bigint", "Avoid Number(...) for token amounts used in transaction logic.", { file: rel }));
    }
    issues.push(...checkStandaloneWalletSource(content, rel, manifest));
    issues.push(...collectMiniAppRoutingIssues(content, rel, manifest));
    issues.push(...collectContractInteractionIssues(content, rel, contractPolicy));
    const i18nCallRegex = /(?:^|[^\w.])(?:t|i18n\.t)\(\s*["'`]([^"'`]+)["'`]/g;
    for (const match of scanContent.matchAll(i18nCallRegex)) {
      const key = match[1];
      for (const locale of manifestLocales) {
        if (!i18n[locale]?.[key]) {
          issues.push(issue(BLOCKING, "i18n-policy/used-key-missing-locale", `Code uses i18n key ${key}, but ${locale} is missing it.`, { file: rel, locale, key }));
        }
      }
    }
  }
  return issues;
}

function buildAgentNextActions(issues, folderName) {
  const blocking = issues.filter((item) => item.severity === BLOCKING);
  const warnings = issues.filter((item) => item.severity === WARNING);
  const source = blocking.length ? blocking : warnings;
  if (!source.length) return [`Run yarn ${isStandaloneTarget(ROOT, folderName) ? "app:package" : "vault:package"} <folder-name> and preview the registered route.`];
  return source.slice(0, 8).map((item) => ({
    ruleId: item.ruleId,
    severity: item.severity,
    file: item.file,
    field: item.field,
    frameId: item.frameId,
    provider: item.provider,
    src: item.src,
    address: item.address,
    label: item.label,
    chainId: item.chainId,
    url: item.url,
    asset: item.asset,
    bytes: item.bytes,
    oracleId: item.oracleId,
    locale: item.locale,
    key: item.key,
    fixHint: item.fixHint,
  }));
}

function collectManualReview(issues) {
  const externalEndpoints = issues
    .filter((item) => item.ruleId === "manual-review/external-endpoint" && item.url)
    .map((item) => ({
      source: item.source,
      url: item.url,
      origin: item.origin,
      pathname: item.pathname,
      queryParams: item.queryParams ?? {},
      dynamicQuery: item.dynamicQuery ?? false,
      pathExpression: item.pathExpression,
      paramsExpression: item.paramsExpression,
      targetExpression: item.targetExpression,
      file: item.file,
      line: item.line,
      field: item.field,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const oracles = issues
    .filter((item) => item.ruleId === "manual-review/oracle-usage" && item.oracleId)
    .map((item) => ({
      oracleId: item.oracleId,
      provisioned: Boolean(item.provisioned),
      source: item.source,
      endpoints: item.endpoints ?? [],
      allowedParams: item.allowedParams ?? [],
      fixedParams: item.fixedParams ?? {},
      params: item.params,
      paramsExpression: item.paramsExpression,
      file: item.file,
      line: item.line,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const externalFrames = issues
    .filter((item) => item.ruleId === "manual-review/external-frame" && item.src)
    .map((item) => ({
      frameId: item.frameId,
      provider: item.provider,
      src: item.src,
      title: item.title,
      field: item.field,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const externalLinks = issues
    .filter((item) => item.ruleId === "manual-review/external-link" && item.url)
    .map((item) => ({
      url: item.url,
      origin: item.origin,
      pathname: item.pathname,
      queryParams: item.queryParams ?? {},
      file: item.file,
      line: item.line,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const externalContracts = issues
    .filter((item) => item.ruleId === "manual-review/external-contract" && item.address)
    .map((item) => ({
      chainId: item.chainId,
      address: item.address,
      label: item.label,
      field: item.field,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const fullscreenLayouts = issues
    .filter((item) => item.ruleId === "manual-review/fullscreen-layout")
    .map((item) => ({
      layout: item.layout,
      field: item.field,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const miniAppAudioAssets = issues
    .filter((item) => item.ruleId === "manual-review/mini-app-audio-asset")
    .map((item) => ({
      asset: item.asset,
      bytes: item.bytes,
      file: item.file,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const miniApp3D = issues
    .filter((item) => item.ruleId === "manual-review/mini-app-3d")
    .map((item) => ({
      capability: item.capability,
      dependencies: item.dependencies,
      severity: item.severity,
      ruleId: item.ruleId,
    }));
  const vaultUI3D = issues
    .filter((item) => item.ruleId === "manual-review/vault-ui-3d")
    .map((item) => ({
      capability: item.capability,
      dependencies: item.dependencies,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const miniApp3DFonts = issues
    .filter((item) => item.ruleId === "manual-review/mini-app-3d-font")
    .map((item) => ({
      asset: item.asset,
      bytes: item.bytes,
      file: item.file,
      severity: item.severity,
      ruleId: item.ruleId,
    }));

  const localVaultActions = issues.filter((x) => x.ruleId === "manual-review/local-vault-actions");
  return { standaloneWallet: issues.filter((x) => x.ruleId === "manual-review/standalone-wallet"), anyErc20Approvals: issues.filter((x) => x.ruleId === "manual-review/any-erc20-approval"), resolvedContracts: collectResolvedContractReview(issues), legacyDerivedWrites: issues.filter((x) => x.ruleId === "manual-review/legacy-derived-write-target"), nftAccountWithdrawals: collectNftAccountReview(issues), localVaultActions, externalEndpoints, oracles, externalFrames, externalLinks, externalContracts, fullscreenLayouts, audioAssets: miniAppAudioAssets, miniAppAudioAssets, miniApp3D, vaultUI3D, miniApp3DFonts };
}

function buildCheckReport(folderName, issues) {
  const blocking = issues.filter((item) => item.severity === BLOCKING).length;
  const warning = issues.filter((item) => item.severity === WARNING).length;
  const info = issues.filter((item) => item.severity === INFO).length;
  const firstBlocking = issues.find((item) => item.severity === BLOCKING);
  const failureFields = firstBlocking
    ? {
        code: firstBlocking.ruleId,
        error: firstBlocking.message,
        fixHint: firstBlocking.fixHint,
      }
    : {};
  return {
    ok: blocking === 0,
    ...failureFields,
    folderName,
    summary: { blocking, warning, info },
    review: collectManualReview(issues),
    agent: {
      verdict: blocking > 0 ? "fix-blocking" : warning > 0 ? "review-warnings" : "package-ready",
      nextActions: buildAgentNextActions(issues, folderName),
      allowedVaultFiles: [...REQUIRED_FILES, ...OPTIONAL_SURFACE_FILES],
      capabilityProfiles: loadMiniAppCapabilityConfig(ROOT).profiles,
      allowedMiniAppAudioExtensions: MINI_APP_AUDIO_ASSET_EXTENSIONS,
      allowedLocalRelativeImports: [...ALLOWED_RELATIVE_IMPORTS],
      packageCommand: `yarn ${isStandaloneTarget(ROOT, folderName) ? "app:package" : "vault:package"} ${folderName || "<folder-name>"}`,
    },
    issues,
  };
}

function finish(folderName, issues, options) {
  const report = buildCheckReport(folderName, issues);
  if (!options.silent) {
    console.log(JSON.stringify(report, null, 2));
  }
  return report;
}

export function runVaultCheck(folderName, options = {}) {
  const issues = [];
  if (!folderName) {
    issues.push(issue(BLOCKING, "cli/missing-folder-name", "Usage: yarn vault:check <folder-name>"));
    return finish(folderName, issues, options);
  }
  if (!isValidFolderName(folderName)) {
    issues.push(issue(BLOCKING, "cli/invalid-folder-name", `Invalid folder name ${folderName}. Use 3-64 character lowercase kebab-case.`));
    return finish(folderName, issues, options);
  }
  const vaultDir = path.join(ROOT, "src", "vaults", folderName);
  if (!fs.existsSync(vaultDir)) {
    issues.push(issue(BLOCKING, "package-structure/missing-vault-dir", `Vault directory not found: src/vaults/${folderName}`));
    return finish(folderName, issues, options);
  }
  if (process.env.VAULT_CHECK_SKIP_REGISTRATION !== "1" && !isFolderNameRegistered(folderName)) {
    issues.push(issue(BLOCKING, "preview-registration/missing-vault-module", `Vault folder name ${folderName} is not registered in src/vaults/index.ts.`, { file: "src/vaults/index.ts" }));
  }
  issues.push(...checkStructure(vaultDir));
  const manifestPath = path.join(vaultDir, "manifest.json");
  const i18nPath = path.join(vaultDir, "i18n.json");
  let manifest = {};
  let i18n = {};
  try {
    manifest = readJson(manifestPath);
  } catch (error) {
    issues.push(issue(BLOCKING, "manifest-schema/invalid-json", `Cannot parse manifest.json: ${error.message}`));
  }
  try {
    i18n = readJson(i18nPath);
  } catch (error) {
    issues.push(issue(BLOCKING, "i18n-policy/invalid-json", `Cannot parse i18n.json: ${error.message}`));
  }
  const manifestLocales = getManifestLocales(manifest);
  issues.push(...checkManifest(manifest, folderName));
  issues.push(...checkArtifactIdUniqueness(folderName, manifest.artifactId));
  issues.push(...checkI18n(i18n, manifestLocales));
  issues.push(...checkCode(vaultDir, manifest, i18n, manifestLocales));
  issues.push(...checkStandaloneImports(vaultDir, manifest));

  return finish(folderName, issues, options);
}

export async function runVaultCheckWithTokenContracts(folderName, options = {}) {
  const staticReport = runVaultCheck(folderName, { ...options, silent: true });
  if (staticReport.summary.blocking > 0) {
    if (!options.silent) console.log(JSON.stringify(staticReport, null, 2));
    return staticReport;
  }

  let manifest = {};
  try {
    manifest = readJson(path.join(ROOT, "src", "vaults", folderName, "manifest.json"));
  } catch {
    if (!options.silent) console.log(JSON.stringify(staticReport, null, 2));
    return staticReport;
  }

  const tokenIssues = await collectManifestErc20TokenIssues(manifest, {
    file: `src/vaults/${folderName}/manifest.json`,
  });
  const report = buildCheckReport(folderName, [...staticReport.issues, ...tokenIssues]);
  if (!options.silent) {
    console.log(JSON.stringify(report, null, 2));
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const folderName = process.argv[2];
  await assertTemplateFresh({ folderName });
  const result = await runVaultCheckWithTokenContracts(folderName);
  const hasBlocking = result.issues.some((item) => item.severity === BLOCKING);
  process.exit(hasBlocking ? 1 : 0);
}
