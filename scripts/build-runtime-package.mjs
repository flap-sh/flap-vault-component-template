#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { assertTemplateFresh } from "./check-template-fresh.mjs";
import { assertRuntimeReleaseChannel, createRuntimePackageIdentity, parseRuntimePackageMode } from "./runtime-package-mode.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "dist", "vault-runtime");
const PACKAGE_NAME = "@flapsdk/vault-runtime";
const RUNTIME_EXTERNALS = ["react", "react-dom", "react/jsx-runtime", "wagmi", "viem", "@tanstack/react-query", "@rainbow-me/rainbowkit"];

function yarnCommand() {
  return process.platform === "win32" ? "yarn.cmd" : "yarn";
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function ensureUseClient(entryFile) {
  const filePath = path.join(OUT_DIR, entryFile);
  const source = await readFile(filePath, "utf8");
  if (source.startsWith('"use client";')) return;
  await writeFile(filePath, `"use client";\n${source}`);
}

function runtimePackageError(code, message, fixHint) {
  const error = new Error(message);
  error.code = code;
  error.fixHint = fixHint;
  return error;
}

function assertCleanCommittedCanarySource(label = "Canary") {
  const status = execFileSync("git", ["status", "--porcelain", "--untracked-files=normal"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  if (status) {
    throw runtimePackageError(
      `runtime-package/${label === "Canary" ? "canary" : label === "Routing prerelease" ? "routing" : label === "Next prerelease" ? "next" : "release"}-dirty`,
      `${label} runtime packages require a clean committed worktree so their gitHead provenance is exact.`,
      "Commit the intended runtime changes and remove unrelated untracked files, then rerun the requested runtime packaging command.",
    );
  }
}

async function main() {
  const mode = parseRuntimePackageMode(process.argv.slice(2));
  if (mode === "release") {
    const { version } = await readJson(path.join(ROOT, "package.json"));
    assertRuntimeReleaseChannel(version, process.env.FLAP_TEMPLATE_CHANNEL || "latest");
    assertCleanCommittedCanarySource(process.env.FLAP_TEMPLATE_CHANNEL === "routing" ? "Routing prerelease" : process.env.FLAP_TEMPLATE_CHANNEL === "next" ? "Next prerelease" : "Stable release");
    await assertTemplateFresh();
  }
  else assertCleanCommittedCanarySource();

  execFileSync(yarnCommand(), ["tsup", "--config", "tsup.runtime.config.ts"], {
    cwd: ROOT,
    stdio: "inherit",
  });

  const rootPackage = await readJson(path.join(ROOT, "package.json"));
  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  const packageIdentity = createRuntimePackageIdentity({ baseVersion: rootPackage.version, gitHead, mode });
  await mkdir(OUT_DIR, { recursive: true });
  await Promise.all([ensureUseClient("sdk.js"), ensureUseClient("ui.js"), ensureUseClient("host-client.js")]);
  // Preserve Next.js client boundaries without turning host preflight helpers into client references.
  const hostReexport = '\nexport { VaultRuntimeProvider, useFlapWalletRuntime } from "./host-client.js";\n';
  await writeFile(path.join(OUT_DIR, "host.js"), (await readFile(path.join(OUT_DIR, "host.js"), "utf8")) + hostReexport);
  await writeFile(path.join(OUT_DIR, "host.d.mts"), (await readFile(path.join(OUT_DIR, "host.d.mts"), "utf8")) + '\nexport { VaultRuntimeProvider, useFlapWalletRuntime, type RuntimeProviderProps, type VaultAssemblyApproval, type VaultAssemblyHostContext } from "./host-client.mjs";\n');

  const peerVersion = (name) => rootPackage.dependencies?.[name] ?? rootPackage.devDependencies?.[name];
  const packageManifest = {
    name: PACKAGE_NAME,
    version: packageIdentity.version,
    gitHead,
    description: "Shared runtime surface for Flap Vault UI hosts, Workbench preview, and custom Vault components.",
    type: "module",
    sideEffects: false,
    main: "./sdk.js",
    module: "./sdk.js",
    types: "./sdk.d.mts",
    files: ["*.js", "*.d.mts", "*.map", "package.json", "runtime-contract.json", "README.md"],
    exports: {
      "./sdk": {
        types: "./sdk.d.mts",
        import: "./sdk.js",
      },
      "./ui": {
        types: "./ui.d.mts",
        import: "./ui.js",
      },
      "./host": {
        types: "./host.d.mts",
        import: "./host.js",
      },
      "./zama": {
        types: "./zama.d.mts",
        import: "./zama.js",
      },
      "./server": {
        types: "./server.d.mts",
        import: "./server.js",
      },
      "./runtime-contract": "./runtime-contract.json",
      "./package.json": "./package.json",
    },
    // These imports remain external in the generated host, SDK and UI chunks.
    dependencies: Object.fromEntries([
      "@radix-ui/react-slot", "class-variance-authority", "clsx", "decimal.js", "lucide-react", "tailwind-merge",
    ].map(name => [name, rootPackage.dependencies[name]])),
    // Keep the worker with the SDK. Hosts without Node 22 can omit this adapter.
    optionalDependencies: {
      "@zama-fhe/sdk": rootPackage.dependencies["@zama-fhe/sdk"],
    },
    peerDependencies: {
      react: peerVersion("react"),
      "react-dom": peerVersion("react-dom"),
      wagmi: peerVersion("wagmi"),
      viem: peerVersion("viem"),
      "@tanstack/react-query": peerVersion("@tanstack/react-query"),
      "@rainbow-me/rainbowkit": peerVersion("@rainbow-me/rainbowkit"),
    },
    ...(packageIdentity.private ? { private: true } : {}),
    ...(packageIdentity.publishConfig ? { publishConfig: packageIdentity.publishConfig } : {}),
    ...(packageIdentity.canary ? { flapCanary: packageIdentity.canary } : {}),
  };

  const runtimeContract = {
    runtimeContractVersion: 1,
    uiFeatures: { copyButton: 1, cardImageMedia: 1 },
    sdkFeatures: { miniAppSigning: 1, flapWallet: 1, nftAccountWithdrawal: 1, resolvedContracts: 1, strictContractTargets: 1, hostOnlyProvider: 1, ipfsContent: 1, miniAppRouting: 1, resolvedWriteConstraints: 1, presaleApproval: 1, vaultAssembly: 1, appErc20Approval: 1, appErc20Read: 1, binanceTokenDynamicInfo: 1, binanceTokenMarketData: 1, zamaUint64: 1, zamaPublicDecryption: 1 },
    packageName: PACKAGE_NAME,
    packageVersion: packageIdentity.version,
    stableAuthoringAliases: ["@/src/sdk", "@/src/ui"],
    componentFacingEntrypoints: ["./sdk", "./ui"],
    hostFacingEntrypoints: ["./host", "./server", "./zama"],
    runtimeExternals: RUNTIME_EXTERNALS,
    notes: "Vault source keeps authoring aliases. Workbench/flap.sh should rewrite or externalize those aliases to these package subpaths.",
  };

  const readme = `# ${PACKAGE_NAME}

Generated from \`flap-vault-ui-template\`.

${mode === "canary" ? "This is a private local canary package. It is commit-bound and must not be published to npm.\n" : ""}

${packageIdentity.publishConfig?.tag === "routing" ? "This is a runtime-only routing testing prerelease on the npm routing tag. Install its exact version in isolated test consumers. It does not include sensor/map APIs or change latest/next, and cannot supply App/Vault source-ZIP provenance.\n" : ""}

This package is the shared runtime surface that local preview, Artifact Workbench, and \`flap.sh\` should agree on.

Package version: \`${packageIdentity.version}\`. Source commit: \`${gitHead}\`.

## Exports

- \`./sdk\`: component-facing SDK hooks, helpers, types, and local oracle reader helper
- \`./ui\`: shared UI primitives
- \`./host\`: host-only provider, runtime preflight helpers and the browser-safe same-origin presentation fetcher
- \`./zama\`: opt-in browser adapter for BSC Testnet Vaults. Use Node 22+ with optional dependencies installed. Pass \`zamaEncryption={{ mode: "wallet", encrypt: encryptZamaUint64, decryptPublicValues: decryptZamaPublicValues }}\` to the host provider to enable \`sdk.encryptUint64(value)\` and wallet-free \`sdk.decryptPublicValues(handles)\`. Supply computed public outputs in proof order.
- \`./server\`: server-side presentation, runtime oracle-registry helpers, controlled image/text upload handler, and the Vault V2 NFT metadata/media resolver

See \`runtime-contract.json\` for the machine-readable subpath contract.

## Controlled card images

Use \`CardImage\` from \`./ui\` to render an approved artwork URL with an
optional fallback. For packages declaring \`three-r3f-v1\`,
\`useCardImageBitmap(imageUrl)\` returns a decoded bitmap for a Three texture
or \`null\` while the image is loading or unavailable. Dispose the texture
after use. The runtime releases the bitmap when the source changes or the component unmounts.

Both exports restrict downloads to the approved HTTPS image directory and bound
the response size. Runtime support is advertised by \`uiFeatures.cardImageMedia = 1\`.

## Mini App subroutes

Standalone Mini Apps use \`useMiniAppRouter()\` from \`./sdk\`. It returns
App-relative \`pathname\`, decoded \`segments\`, \`search\`, and
\`push(path)\`, \`replace(path)\`, \`back()\`. Paths start with \`/\`
inside the current App; external URLs, traversal, encoded separators and hashes
are rejected. Routing grants no wallet or contract access.
\`MINI_APP_ROUTING_VERSION = 1\` and \`sdkFeatures.miniAppRouting = 1\`
identify the feature. Hosts inject a \`router\` into \`MiniAppRuntimeProvider\`;
\`./host\` exports \`parseMiniAppPath\`, \`createMiniAppMemoryRouter\` and
\`createMiniAppBrowserRouter\`. Old Apps need no adapter. The new hook fails
explicitly if the host has not enabled routing. Deploy supporting hosts before
accepting new route-dependent artifacts; source-package provenance is unchanged.

## Mini App message signing

Standalone Mini Apps can call the optional \`useMiniAppSdk().signing.open()\`
from \`./sdk\` in response to a user action. The method takes no message or wallet
parameters. The host chooses the approved message, validates the active App and
wallet eligibility, and presents the wallet's signing request. The successful
result contains \`status: "ready"\` and the original 65-byte \`signature\`.
Handle all other statuses without a signature. Keep signatures out of logs and
analytics and treat them as sensitive when they authorize an operation.

The package advertises \`sdkFeatures.miniAppSigning = 1\`. Hosts opt in per
reviewed App by supplying \`signing\` to \`MiniAppRuntimeProvider\` and enforce
the approved identity, account, chain, and message policy. An App must handle an
absent \`signing\` capability even when the SDK is installed. Publish the App
through Artifact Workbench. The production host resolves its registered
artifact by slug and applies the reviewed signing policy.

## Mini App display read batches

Standalone Mini Apps can use the optional \`sdk.withDisplayReadBatch(reads => ...)\`
API for display data. The batch uses one block and reuses bytecode and contract
resolver reads inside the callback. Per-call contract validation still applies.
Use the regular SDK for fresh transaction preparation and wallet operations.
Older hosts keep the regular read behavior.

## FSI queries

Declare the intended FSI root in \`manifest.endpoints\` to use
\`sdk.readFsi(relativePath, params)\`. Supported roots, in selection order, are
\`https://fsi.taxed.fun/fsi/v1\`, \`https://bsc-debug.butterfly.army/fsi/v1\`
and BSC Testnet \`https://bsc-testnet-debug.butterfly.army/fsi/v1\`.
When multiple roots are declared, this order applies regardless of array order
or \`chainId\`. Testnet packages should declare only the testnet FSI root.
Failed requests never fall back to another host. Exact reviewed root declarations,
HTTPS origin/path boundaries, GET, credential and redirect restrictions remain.
Hosts and Workbench must deploy a release containing the selected endpoint policy
and synchronize the Workbench source checker before accepting those packages.

## Binance token market data

Declare the exact endpoint for each SDK method in \`manifest.endpoints\`.

- \`readBinanceTokenDynamicInfo(...)\` uses \`https://web3.binance.com/bapi/defi/v4/public/wallet-direct/buw/wallet/market/token/dynamic/info\`.
- \`searchBinanceTokens(...)\` uses \`https://web3.binance.com/bapi/defi/v5/public/wallet-direct/buw/wallet/market/token/search/ai\`.
- \`readBinanceTokenMetadata(...)\` uses \`https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/dex/market/token/meta/info/ai\`.
- \`readBinanceTokenKlines(...)\` uses \`https://web3.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/dex/market/token/kline/ai\`.

The SDK encodes query values, uses GET, omits credentials and the referrer,
and rejects redirects. Runtime support is advertised by
\`sdkFeatures.binanceTokenDynamicInfo = 1\` for dynamic market data and
\`sdkFeatures.binanceTokenMarketData = 1\` for search, metadata, and K-lines.
The template and Workbench source checkers record each endpoint for review.

## Transaction confirmation

\`waitForTx(hash)\` polls the original transaction hash through the public client selected for that operation. It queries immediately, then every 2 seconds after a pending or transient-error response, with an 8-second deadline per query and a 180-second total deadline. It returns the original success/reverted status; applications must check \`status === "success"\` before showing success or refreshing as successful. A timeout means the result is unknown: retain the hash and reconcile it before offering another transaction. Polling does not follow sped-up or cancelled replacement transactions; the original hash can time out. The public API and receipt fields remain compatible.

## Standalone resolved write constraints

Standalone Mini Apps can use \`walletContracts[].resolvedContracts[].writeConstraints\`
to declare exact lengths for top-level ABI \`bytes\` inputs. Each rule identifies
an allowed function selector and lists its constrained input positions and lengths.
Pin the resolver root and resolved target code hashes. A payable rule can require
an exact \`valueWei\` within the existing cap. The SDK checks the declared constraints
before simulation and wallet submission.

The supporting runtime advertises \`sdkFeatures.resolvedWriteConstraints = 1\`.
Deploy the matching Workbench checker and host runtime before accepting manifests
that use the field. See the [Mini App wallet guide](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/mini-app-wallet.md#fixed-length-inputs-declared-as-bytes).

## Presale quote approvals

Standalone Mini Apps can use \`sdk.approveQuote({ pool, amount })\` with a genuine
Launcher handle under a reviewed \`walletContracts[].presaleApproval\` policy.
The host must provision the policy to resolve and authorize the pool's ERC20 quote
token. This feature is advertised by \`sdkFeatures.presaleApproval = 1\`.

## ERC-20 reads by token address

With \`useFlapSdk({ chainId })\`, standalone Mini Apps can call
\`sdk.readErc20Metadata(token)\` to read a deployed ERC-20's name, symbol and
decimals without a connected wallet or a manifest entry for the token.
Pass \`{ decimalsOnly: true }\` to read just the precision. Use
\`sdk.readErc20Balance(token)\` for the connected wallet's balance in base units.
These queries use the host's public client and require no signature.
Runtime support is advertised by \`sdkFeatures.appErc20Read = 1\`.

## ERC-20 approval for a fixed spender

Standalone Mini Apps can declare \`walletContracts[].erc20Approval\` on a fixed
Router entry. Its \`allowlist\` accepts a nonempty list of token addresses or
\`["*"]\` for a token selected at runtime. The per-approval \`maxApprovalWei\` cap
uses the selected token's base units. The Router entry's address is the spender.

Use \`sdk.readErc20Approval({ contractId, token })\` for allowance and decimals,
then \`sdk.approveErc20({ contractId, token, amount, account })\` when needed.
The host checks the policy, simulates the call and uses the connected wallet for
confirmation. Runtime support is declared by \`sdkFeatures.appErc20Approval = 1\`.
Workbench reviews wildcard approvals separately and requires release-specific
operator approval before formal binding. See the
[Mini App wallet guide](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/mini-app-wallet.md#erc-20-approval-for-a-fixed-router).

## Host-approved Vault assembly

Hosts can enable assembly for a reviewed Vault artifact on BNB Smart Chain
(56) or BNB Testnet (97) through \`VaultRuntimeProvider\`'s \`vaultAssembly\`
configuration. Each chain requires an independent approval of the artifact,
Factory, and contract code.
The component calls
\`sdk.resolveContract("vault-assembly-v1", [])\` to resolve its current tax Vault's
Runtime. The SDK verifies the project binding and the approved Beacon
implementations, then permits the reviewed \`commitTapeout\`, \`revealTapeout\`,
and optional \`verifyMiner\` methods. Commit and verification carry zero native
value. Reveal requires the approved fee and a 35-byte payload.
The same binding may request reviewed token approval, farm creation, upgrade,
join and exit, staking, fuel and claim methods. A host token code pin and finite
allowance cap are required for approval, creation, upgrade, staking and fuel.
The spender is the current verified Runtime.
TAPEX v1.3 can declare scoped proof-based stake and burn methods, bounded settlement
steps and the exact updated claim returns. Use \`encodeVaultAssemblyFarmCode\`
from \`./sdk\` for the public farm code's bytes8 and uint256 arguments.
This profile advertises \`sdkFeatures.vaultAssembly = 1\`.
Runtime 0.1.55 further overlaps Vault binding verification with the tax Vault
and business factory code checks. The factory proxy code and implementation slot
are read concurrently at the same validation block. Write checks still read
fresh state before and after simulation. Hosts supply the reviewed approval and
finite allowance cap through the existing configuration.
Runtime 0.1.56 batches code-hash reads at the same validation block on
compatible RPC nodes and falls back to code reads when batching is unsupported.
Independent binding, spending and runtime checks can run concurrently while
retaining the existing approval and code-pin requirements.
See the [host and artifact setup](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/resolved-contracts.md#host-approved-vault-assembly).

## BNB Chain gas overrides

Explicit contract-write gas overrides can be up to 15,000,000 on BNB Chain
mainnet and testnet. Other chains retain the existing 5,000,000 limit.

## taxed.fun source-checker compatibility

The official template source for stable \`0.1.40\` adds reviewed native-fetch
queries on every valid strict \`taxed.fun\` subdomain, including multi-level
subdomains. Hosts and paths must stay literal, query values must use the global
\`encodeURIComponent\`, and manifest endpoint declarations and safe GET options
remain required. The apex domain, dynamic hosts/paths and unsafe options do not
gain permission. Existing \`sdk.readFsi\` routing and the SDK exports are unchanged.

The source checker is not shipped in this npm package. Deploy the matching
template and Workbench checker policies separately; upgrading this package alone
does not enable the new native-fetch policy or approve an endpoint.
See the [0.1.40 release guide](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/releases/0.1.40.md)
and [request policy](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/taxed-endpoints.md).

## Shared Vault UI and Mini App v2\n\nThis shared runtime supports standalone App wallet operations through\n\`useFlapSdk({ chainId })\` and the host-owned \`CopyButton\` from \`./ui\`.\nVault UI keeps \`useFlapSdk()\` and its token-bound context. Both use this one\npackage; existing token-bound Mini Apps remain compatible.\nStable development uses the official main template and npm latest.\nThe shared CopyButton copies up to 1,048,576 UTF-16 code units without truncation.\n\n## Dynamic IPFS content

Stable runtime \`0.1.37\` introduces \`sdk.readIpfsText(cid, path?)\`, which returns
UTF-8 text or JSON as a string, and \`IpfsText\` for escaped plain-text display.
\`IpfsImage\` accepts dynamic bare CIDs from FSI, contract state, or SDK uploads.
The SDK exports \`IPFS_CONTENT_VERSION = 1\`; the runtime contract advertises
\`sdkFeatures.ipfsContent = 1\`. Stable \`0.1.36\` lacks the text API/component.

Vault source keeps the \`@/src/sdk\` and \`@/src/ui\` authoring aliases. Obtain
\`sdk\` with \`useFlapSdk()\`, then call the reader from an async effect or event
handler. Independent Mini App v2 uses \`useFlapSdk({ chainId: 56 })\`;\nits chain SDK exposes the same reader and reviewed \`readFsi\` API.\nImport \`IpfsText\` and \`IpfsImage\` from the UI alias for rendering:

\`\`\`tsx
const body = await sdk.readIpfsText(textCid);
// Parse JSON only if the application expects JSON content.
const post = JSON.parse(await sdk.readIpfsText(jsonCid));
\`\`\`

\`\`\`tsx
<IpfsText cid={item.textCid} fallback={i18n.t("contentLoading")} />
<IpfsImage cid={item.imageCid} alt={i18n.t("postImageAlt")} />
\`\`\`

Use safe relative \`path\` values for directory CIDs, never a gateway URL or
\`ipfs://\` URI. The runtime controls gateways and validates every CID/path.
Text reads omit credentials/referrers, reject redirects and HTML responses,
enforce UTF-8 and a 256 KiB limit, and have an 8-second network/body deadline
after acquiring an active slot. Reads are deduplicated, cached and concurrency
limited. \`IpfsText\` does not interpret HTML or Markdown. Localize loading/error
and alt text, and paginate feeds. \`IpfsBackground\` remains static CID-only.

Dynamic content sources require human review. Upgrade Workbench and Flap hosts
to the published runtime and deploy Workbench's matching static checker before
accepting new components. Reads use platform gateways without a new host route;
uploads continue through the existing host-owned upload service. Automated
upload fixtures are mocked and do not verify live gateway availability.

Source documentation:

- [API guide](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/ipfs-content.md)
- [API 说明](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/ipfs-content.zh-CN.md)
- [Release and upgrade notes](https://github.com/flap-sh/flap-vault-component-template/blob/main/docs/releases/0.1.37.md)
`;

  await Promise.all([
    writeFile(path.join(OUT_DIR, "package.json"), `${JSON.stringify(packageManifest, null, 2)}\n`),
    writeFile(path.join(OUT_DIR, "runtime-contract.json"), `${JSON.stringify(runtimeContract, null, 2)}\n`),
    writeFile(path.join(OUT_DIR, "README.md"), readme),
  ]);

  console.log(
    JSON.stringify(
      {
        ok: true,
        packageDir: path.relative(ROOT, OUT_DIR),
        packageAbsolutePath: OUT_DIR,
        packageName: PACKAGE_NAME,
        packageVersion: packageIdentity.version,
        mode,
        publishable: !packageIdentity.private,
        gitHead,
        runtimeContractVersion: runtimeContract.runtimeContractVersion,
        exports: Object.keys(packageManifest.exports).filter((key) => key !== "./package.json"),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        code: error?.code ?? "runtime-package/build-failed",
        error: error instanceof Error ? error.message : String(error),
        fixHint: error?.fixHint ?? "Fix the runtime package entrypoints or tsup config, then rerun yarn runtime:package.",
      },
      null,
      2,
    ),
  );
  process.exit(1);
});
