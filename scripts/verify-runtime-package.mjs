#!/usr/bin/env node
import { deepStrictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { access, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { isBuiltin } from "node:module";
import ts from "typescript";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertRuntimePackageIdentity } from "./runtime-package-mode.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DEFAULT_PACKAGE_DIR = path.join(ROOT, "dist", "vault-runtime");
const EXPECTED_PACKAGE_NAME = "@flapsdk/vault-runtime";
const EXPECTED_EXPORTS = ["./sdk", "./ui", "./host", "./server", "./zama", "./runtime-contract", "./package.json"];
const EXPECTED_FILES = ["sdk.js", "sdk.d.mts", "host.js", "host.d.mts", "server.js", "server.d.mts", "ui.js", "ui.d.mts", "package.json", "runtime-contract.json", "README.md"];

async function ensureFile(filePath) {
  await access(filePath);
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

async function readText(filePath) {
  return readFile(filePath, "utf8");
}

// Imports can resolve against the template's node_modules even when the tarball
// forgets to declare them. Check the emitted ESM chunks as an isolated consumer.
async function checkRuntimeImports(packageDir, manifest) {
  const declared = { ...manifest.dependencies, ...manifest.peerDependencies, ...manifest.optionalDependencies };
  for (const file of await readdir(packageDir)) {
    if (!file.endsWith(".js")) continue;
    const source = await readText(path.join(packageDir, file));
    for (const { fileName } of ts.preProcessFile(source).importedFiles) {
      if (fileName.startsWith(".") || isBuiltin(fileName)) continue;
      const name = fileName.split("/").slice(0, fileName.startsWith("@") ? 2 : 1).join("/");
      if (!Object.hasOwn(declared, name)) throw new Error(`Undeclared runtime dependency ${name} in ${file}.`);
    }
  }
}

async function readDeclarationGraph(filePath, seen = new Set()) {
  if (seen.has(filePath)) return "";
  seen.add(filePath);
  const source = await readText(filePath);
  const dependencies = [];
  for (const match of source.matchAll(/\bfrom\s*["'](\.\/.+?\.mjs)["']/g)) {
    dependencies.push(await readDeclarationGraph(path.resolve(path.dirname(filePath), match[1].replace(/\.mjs$/, ".d.mts")), seen));
  }
  return [source, ...dependencies].join("\n");
}

function parseArgs(args) {
  let packageDir = DEFAULT_PACKAGE_DIR;
  let packageDirProvided = false;
  let mode = "release";

  for (const arg of args) {
    if (arg === "--canary") {
      mode = "canary";
      continue;
    }
    if (arg.startsWith("--")) throw new Error(`Unknown runtime package verify option ${arg}.`);
    if (packageDirProvided) throw new Error("Pass at most one runtime package directory.");
    packageDir = path.resolve(process.cwd(), arg);
    packageDirProvided = true;
  }

  return { packageDir, mode };
}

function collectRelativeJsSpecifiers(source) {
  const specifiers = new Set();
  const importExportPattern = /(?:\bfrom\s*|\bimport\s*)["'](\.\/.+?\.js)["']/g;
  for (const match of source.matchAll(importExportPattern)) {
    specifiers.add(match[1]);
  }
  return specifiers;
}

async function verifySharedRuntimeContext(packageDir, sdkSource, uiSource) {
  const sdkSpecifiers = collectRelativeJsSpecifiers(sdkSource);
  const uiSpecifiers = collectRelativeJsSpecifiers(uiSource);
  const sharedSpecifiers = [...sdkSpecifiers].filter((specifier) => uiSpecifiers.has(specifier));
  const contextChunks = [];

  for (const specifier of sharedSpecifiers) {
    const source = await readText(path.resolve(packageDir, specifier));
    const ownsRuntimeContext = /\bRuntimeContext\s*=\s*(?:React\.)?createContext\s*\(/.test(source);
    const ownsSdkHook = /\bfunction\s+useFlapSdk\s*\(/.test(source);
    const ownsNftMetadataImage = /\bfunction\s+NftMetadataImage\s*\(/.test(source);
    if (ownsRuntimeContext && ownsSdkHook && ownsNftMetadataImage) {
      contextChunks.push(specifier);
    }
  }

  if (contextChunks.length !== 1) {
    throw new Error(
      `sdk.js and ui.js must reference exactly one shared runtime chunk that owns RuntimeContext, useFlapSdk, and NftMetadataImage; found ${contextChunks.length}: ${contextChunks.join(", ") || "none"}.`,
    );
  }

  return contextChunks[0];
}

async function expectRejection(task, messagePattern, label) {
  try {
    await task();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (messagePattern.test(message)) return;
    throw new Error(`${label} rejected with an unexpected error: ${message}`);
  }
  throw new Error(`${label} unexpectedly succeeded.`);
}

async function createPackPreview(packageDir) {
  const npmCacheDir = await mkdtemp(path.join(os.tmpdir(), "flap-runtime-npm-cache-"));
  try {
    return JSON.parse(
      execFileSync("npm", ["pack", "--json", "--dry-run"], {
        cwd: packageDir,
        encoding: "utf8",
        env: {
          ...process.env,
          npm_config_cache: npmCacheDir,
          npm_config_update_notifier: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
      }),
    );
  } finally {
    await rm(npmCacheDir, { recursive: true, force: true });
  }
}

async function main() {
  const { packageDir, mode } = parseArgs(process.argv.slice(2));

  for (const file of EXPECTED_FILES) {
    await ensureFile(path.join(packageDir, file));
  }

  const [manifest, runtimeContract, sdkSource, uiSource, rootPackage] = await Promise.all([
    readJson(path.join(packageDir, "package.json")),
    readJson(path.join(packageDir, "runtime-contract.json")),
    readText(path.join(packageDir, "sdk.js")),
    readText(path.join(packageDir, "ui.js")),
    readJson(path.join(ROOT, "package.json")),
  ]);

  const gitHead = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  }).trim();
  assertRuntimePackageIdentity({ manifest, runtimeContract, rootVersion: rootPackage.version, gitHead, mode });
  await checkRuntimeImports(packageDir, manifest);
  if (runtimeContract.sdkFeatures?.zamaUint64 !== 1) throw new Error("Missing Vault Zama encryption capability.");
  if (runtimeContract.sdkFeatures?.zamaPublicDecryption !== 1) throw new Error("Missing Vault public decryption capability.");
  if (manifest.optionalDependencies?.["@zama-fhe/sdk"] !== rootPackage.dependencies["@zama-fhe/sdk"]) {
    throw new Error("Missing or mismatched Zama runtime dependency.");
  }
  const zama = await import(pathToFileURL(path.join(packageDir, "zama.js")).href);
  if (typeof zama.encryptZamaUint64 !== "function") throw new Error("Missing Zama host adapter.");
  if (typeof zama.decryptZamaPublicValues !== "function") throw new Error("Missing Zama public decryption adapter.");
  await ensureFile(path.join(packageDir, "zama.d.mts"));

  for (const key of EXPECTED_EXPORTS) {
    if (!(key in manifest.exports)) {
      throw new Error(`Missing package export ${key}.`);
    }
  }

  if (manifest.name !== EXPECTED_PACKAGE_NAME) {
    throw new Error(`Expected package name ${EXPECTED_PACKAGE_NAME}, received ${manifest.name}.`);
  }

  if (runtimeContract.packageName !== EXPECTED_PACKAGE_NAME) {
    throw new Error(`Expected runtime contract package name ${EXPECTED_PACKAGE_NAME}, received ${runtimeContract.packageName}.`);
  }

  if (runtimeContract.runtimeContractVersion !== 1) {
    throw new Error(`Expected runtimeContractVersion 1, received ${runtimeContract.runtimeContractVersion}.`);
  }

  if (!sdkSource.startsWith('"use client";')) {
    throw new Error("sdk.js must keep the use client directive.");
  }

  if (!uiSource.startsWith('"use client";')) {
    throw new Error("ui.js must keep the use client directive.");
  }

  const sharedRuntimeContextChunk = await verifySharedRuntimeContext(packageDir, sdkSource, uiSource);

  // Importing the public UI in Node must not evaluate mpegts' browser-only UMD
  // module. Its browser decoder is a bundled lazy chunk, not a consumer peer.
  const uiModule = await import(`${pathToFileURL(path.join(packageDir, "ui.js")).href}?verify=${Date.now()}`);
  if (typeof uiModule.VideoSessionPlayer !== "function") {
    throw new Error("The shared UI export must include the controlled VideoSessionPlayer.");
  }
  const sdkModule = await import(`${pathToFileURL(path.join(packageDir, "sdk.js")).href}?verify=${Date.now()}`);
  const farmCode = sdkModule.encodeVaultAssemblyFarmCode?.("AB123456");
  if (farmCode?.code !== "0x4142313233343536" || farmCode.id !== 0x4142313233343536n) {
    throw new Error("Vault assembly farm code encoding is missing from the public SDK.");
  }
  const hostModule = await import(`${pathToFileURL(path.join(packageDir, "host.js")).href}?verify=${Date.now()}`);
  if ("VaultRuntimeProvider" in sdkModule || typeof hostModule.VaultRuntimeProvider !== "function") throw new Error("Provider must be host-only.");
  if (runtimeContract.sdkFeatures?.resolvedWriteConstraints !== 1) throw new Error("The shared runtime must declare resolved write constraints v1.");
  if (runtimeContract.sdkFeatures?.presaleApproval !== 1 || sdkModule.PRESALE_APPROVAL_VERSION !== 1) throw new Error("The shared runtime must expose presale approval v1.");

  if (
    runtimeContract.uiFeatures?.cardImageMedia !== 1 ||
    typeof uiModule.CardImage !== "function" ||
    typeof uiModule.useCardImageBitmap !== "function"
  ) {
    throw new Error("The shared runtime must expose controlled card image media.");
  }
  if (typeof uiModule.CopyButton !== "function" || runtimeContract.uiFeatures?.copyButton !== 1) {
    throw new Error("The shared runtime must export CopyButton and declare uiFeatures.copyButton version 1.");
  }
  if (typeof uiModule.IpfsText !== "function" || typeof uiModule.IpfsImage !== "function" || sdkModule.IPFS_CONTENT_VERSION !== 1 || runtimeContract.sdkFeatures?.ipfsContent !== 1) throw new Error("The coordinated runtime must expose controlled dynamic IPFS content.");
  if (runtimeContract.sdkFeatures?.miniAppRouting !== 1 || sdkModule.MINI_APP_ROUTING_VERSION !== 1 || typeof sdkModule.useMiniAppRouter !== "function" || ["parseMiniAppPath", "createMiniAppMemoryRouter", "createMiniAppBrowserRouter"].some((name) => typeof hostModule[name] !== "function")) throw new Error("The shared runtime must expose host-owned Mini App routing v1.");
  if (runtimeContract.sdkFeatures?.appErc20Approval !== 1 || sdkModule.APP_ERC20_APPROVAL_VERSION !== 1) throw new Error("The shared runtime must expose Mini App ERC-20 approval v1.");
  if (runtimeContract.sdkFeatures?.appErc20Read !== 1 || sdkModule.APP_ERC20_READ_VERSION !== 1) throw new Error("The shared runtime must expose Mini App ERC-20 reads v1.");
  if (runtimeContract.sdkFeatures?.binanceTokenDynamicInfo !== 1 || sdkModule.BINANCE_TOKEN_DYNAMIC_INFO_VERSION !== 1) {
    throw new Error("The shared runtime must expose Binance dynamic market data v1.");
  }
  if (runtimeContract.sdkFeatures?.binanceTokenMarketData !== 1 || sdkModule.BINANCE_TOKEN_MARKET_DATA_VERSION !== 1) {
    throw new Error("The shared runtime must expose Binance token search, metadata and K-lines v1.");
  }
  const binanceMethods = ["readBinanceTokenDynamicInfo", "searchBinanceTokens", "readBinanceTokenMetadata", "readBinanceTokenKlines"];
  if (["parseMiniAppPath", "createMiniAppMemoryRouter", "createMiniAppBrowserRouter"].some((name) => name in sdkModule)) throw new Error("Mini App route adapters must remain host-only.");
  const routeProps = {
    manifest: { schemaVersion: 2, mode: "mini-app", appModel: "standalone", slug: "route-package-test", artifactId: "route-package-test", match: { bindings: [] } },
    session: { isConnected: false, isAuthenticated: false, isLoading: false, connect() {}, async signIn() {} },
    i18n: { locale: "en", t: (key) => key }, notify: {},
  };
  if (runtimeContract.sdkFeatures?.miniAppSigning !== 1) throw new Error("The shared runtime must advertise Mini App signing v1.");
  let signingSdk;
  function SigningProbe() {
    signingSdk = sdkModule.useMiniAppSdk();
    return null;
  }
  const signingProps = {
    ...routeProps,
    session: { ...routeProps.session, isConnected: true, address: "0x1111111111111111111111111111111111111111" },
  };
  renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, signingProps, createElement(SigningProbe)));
  deepStrictEqual(signingSdk.signing, undefined, "Signing must require host opt-in.");

  async function requestSignature(open) {
    renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, {
      ...signingProps,
      signing: { open },
    }, createElement(SigningProbe)));
    return signingSdk.signing.open();
  }

  const signature = "0x" + "Aa".repeat(65);
  deepStrictEqual(
    await requestSignature(async () => ({ status: "ready", signature, extra: "internal" })),
    { status: "ready", signature },
    "Successful signing must preserve the signature exactly and omit adapter-only data.",
  );
  for (const malformed of ["0x1234", signature + "ab", "0x" + "gg".repeat(65), [signature], undefined]) {
    deepStrictEqual(
      await requestSignature(async () => ({ status: "ready", signature: malformed })),
      { status: "failed" },
      "Signing must reject malformed or non-string signatures.",
    );
  }
  deepStrictEqual(
    await requestSignature(async () => { throw new Error("Signing adapter failure"); }),
    { status: "failed" },
    "Signing adapter exceptions must become failed results.",
  );
  for (const status of ["busy", "cancelled", "unavailable", "wrong-chain", "context-changed", "failed", "popup-blocked"]) {
    deepStrictEqual(
      await requestSignature(async () => ({ status, signature })),
      { status },
      `A ${status} result must omit the signature.`,
    );
  }
  function BinanceMarketProbe() {
    const sdk = sdkModule.useMiniAppSdk();
    for (const method of binanceMethods) {
      if (typeof sdk[method] !== "function") throw new Error(`The packed Mini App SDK must expose ${method}.`);
    }
    return null;
  }
  renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, routeProps, createElement(BinanceMarketProbe)));
  function RouteProbe() { const route = sdkModule.useMiniAppRouter(); return createElement("output", null, `${route.pathname}${route.search}`); }
  const routeMarkup = renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, { ...routeProps, router: hostModule.createMiniAppMemoryRouter("/orders/42?tab=history") }, createElement(RouteProbe)));
  if (!routeMarkup.includes("/orders/42?tab=history")) throw new Error("The packed Mini App routing provider/hook must share one context.");
  let unsupportedRoute = false;
  try { renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, routeProps, createElement(RouteProbe))); }
  catch (error) { unsupportedRoute = error instanceof Error && error.message.includes("mini-app-routing-unsupported"); }
  if (!unsupportedRoute) throw new Error("Routing-dependent Apps must fail explicitly when the host supplies no route adapter.");
  const erc20Token = "0x1111111111111111111111111111111111111111";
  let erc20Sdk;
  let erc20ReadCount = 0;
  function Erc20ReadProbe() { erc20Sdk = sdkModule.useFlapSdk({ chainId: 56 }); return null; }
  renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, {
    ...routeProps,
    runtime: {
      chains: [{ id: 56, name: "BNB Smart Chain" }],
      getAccount: () => routeProps.session,
      async readContract(chainId, { address, functionName }) {
        erc20ReadCount++;
        if (chainId !== 56 || address !== erc20Token || functionName !== "decimals") throw new Error("Unexpected ERC-20 read.");
        return 6;
      },
    },
  }, createElement(Erc20ReadProbe)));
  if (typeof erc20Sdk?.readErc20Balance !== "function") throw new Error("The packed chain SDK must expose ERC-20 balance reads.");
  const precision = await erc20Sdk.readErc20Metadata(erc20Token, { decimalsOnly: true });
  if (precision.decimals !== 6 || erc20ReadCount !== 1) throw new Error("The packed chain SDK must read ERC-20 precision once for a guest.");
  const readme = await readText(path.join(packageDir, "README.md"));
  for (const term of ["useMiniAppRouter()", "createMiniAppMemoryRouter", "createMiniAppBrowserRouter", "sdkFeatures.miniAppRouting"]) {
    if (!readme.includes(term)) throw new Error(`The published README must document ${term}.`);
  }
  for (const term of ["readErc20Metadata(", "decimalsOnly: true", "readErc20Balance(", "sdkFeatures.appErc20Read", "readErc20Approval(", "approveErc20(", "sdkFeatures.appErc20Approval"]) {
    if (!readme.includes(term)) throw new Error(`The published README must document ${term}.`);
  }
  for (const term of [...binanceMethods.map((method) => method + "("), "sdkFeatures.binanceTokenDynamicInfo", "sdkFeatures.binanceTokenMarketData"]) {
    if (!readme.includes(term)) throw new Error(`The published README must document ${term}.`);
  }
  for (const term of ["CardImage", "useCardImageBitmap(", "uiFeatures.cardImageMedia"]) {
    if (!readme.includes(term)) throw new Error(`The published README must document ${term}.`);
  }
  if ("writeCopyText" in uiModule) throw new Error("Clipboard writes must remain private to CopyButton.");
  // Render the packed component/provider, not just their source exports. This also
  // catches an incorrect JSX transform that would require global React at runtime.
  const copyMarkup = renderToStaticMarkup(createElement(sdkModule.MiniAppRuntimeProvider, {
    manifest: {
      schemaVersion: 2, mode: "mini-app", appModel: "standalone", slug: "copy-package-test",
      artifactId: "vaultui_copy-package-test_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      name: "Copy package test", i18n: ["en"], match: { bindings: [] },
    },
    session: { isConnected: false, isAuthenticated: false, isLoading: false, connect() {}, async signIn() {} },
    i18n: { locale: "en", t: (_key, fallback) => fallback },
    notify: { info() {}, success() {}, warning() {}, error() {} },
  }, createElement(uiModule.CopyButton, { value: "Package copy verification" })));
  if (!copyMarkup.includes('data-flap-ui="copy-button"') || !copyMarkup.includes('aria-label="Copy"')) {
    throw new Error("The packed shared CopyButton must render inside the shared Mini App provider.");
  }

  for (const name of ["readVideoSessionLength", "readVideoSessionSlice", "createConsumerVideoSessionReader"]) {
    if (typeof sdkModule[name] !== "function") throw new Error(`The shared SDK export must include ${name}.`);
  }


  const robinhoodTestnet = hostModule.getTaxVaultHostChainConfig?.(46630);
  const expectedRobinhoodTestnet = {
    portal: "0x26605f322f7fF986f381bB9A6e3f5DAb0bEaEb09",
    taxTokenHelperAddress: "0xb10bD2672aE63735d677164A54B573a016f0203C",
    vaultPortal: "0xe9F7AB7DE8FB8756acbB6a1cd13316a43308197B",
    wrappedNativeTokenAddress: "0x7943e237c7F95DA44E0301572D358911207852Fa",
    hostChainSlug: "robinhood-testnet",
    ipfsGateway: "https://flap.mypinata.cloud",
  };

  if (JSON.stringify(robinhoodTestnet) !== JSON.stringify(expectedRobinhoodTestnet)) {
    throw new Error(`Robinhood Testnet runtime config mismatch: ${JSON.stringify(robinhoodTestnet)}.`);
  }
  if (hostModule.explorerForChain?.(46630) !== "https://explorer.testnet.chain.robinhood.com") {
    throw new Error("Robinhood Testnet explorer mapping is missing from the runtime host export.");
  }
  if (hostModule.chainLabelForChain?.(46630) !== "Robinhood Chain Testnet") {
    throw new Error("Robinhood Testnet chain label is missing from the runtime host export.");
  }

  const serverModule = await import(`${pathToFileURL(path.join(packageDir, "server.js")).href}?verify=${Date.now()}`);
  if (typeof serverModule.loadNftMetadata !== "function") {
    throw new Error("Vault V2 NFT metadata resolver is missing from the runtime server export.");
  }
  if (typeof serverModule.createRuntimeUploadHandler !== "function") {
    throw new Error("Controlled image/text upload handler is missing from the runtime server export.");
  }
  const sdkTypes = await readDeclarationGraph(path.join(packageDir, "sdk.d.mts"));
  if (!sdkTypes.includes("encryptUint64?(")) throw new Error("Missing Vault encryption method in the shared SDK types.");
  if (!sdkTypes.includes("decryptPublicValues?(") || !sdkTypes.includes("ZamaPublicValues")) {
    throw new Error("Missing public decryption method or result in the shared SDK types.");
  }
  if (!sdkTypes.includes("encodeVaultAssemblyFarmCode")) {
    throw new Error("Vault assembly farm code encoding is missing from the public SDK types.");
  }
  if (!sdkTypes.includes("uploadImage(") || !sdkTypes.includes("uploadText(") || !sdkTypes.includes("createLocalMediaUploader")) {
    throw new Error("Controlled image/text upload API is missing from the public SDK types.");
  }
  const uploadCid = "bafkreigo6g3mkveu5w3l7ud56qr4oq3sa62hawcdmybdhbi5agurqwm5ye";
  const uploadForm = new FormData();
  uploadForm.set("kind", "text");
  uploadForm.set("chainId", "56");
  uploadForm.set("file", new Blob(["Runtime upload package proof"], { type: "text/plain" }), "text.txt");
  const uploadResponse = await serverModule.createRuntimeUploadHandler({
    pinataJwt: "package-verification-only",
    fetchImpl: async () => Response.json({ IpfsHash: uploadCid }),
  })(new Request("https://flap.sh/api/runtime/upload", { method: "POST", body: uploadForm }));
  const uploadPayload = await uploadResponse.json();
  if (uploadResponse.status !== 200 || uploadPayload.data?.cid !== uploadCid || uploadPayload.data?.gatewayUrl !== `https://flap.mypinata.cloud/ipfs/${uploadCid}`) {
    throw new Error("Packed runtime upload handler did not return the uploaded file CID and approved gateway.");
  }

  const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><rect width="2" height="2" fill="#123456"/></svg>';
  const safeMetadata = {
    name: "Runtime NFT",
    image: `data:image/svg+xml;base64,${Buffer.from(safeSvg).toString("base64")}`,
  };
  const safeSnapshot = await serverModule.loadNftMetadata({
    chainId: 56,
    tokenUri: `data:application/json;base64,${Buffer.from(JSON.stringify(safeMetadata)).toString("base64")}`,
  });
  if (safeSnapshot?.name !== "Runtime NFT" || safeSnapshot?.imageMediaType !== "image/svg+xml" || !safeSnapshot?.imageDataUrl?.startsWith("data:image/svg+xml;base64,")) {
    throw new Error("Vault V2 NFT metadata resolver did not normalize safe inline JSON/SVG metadata.");
  }

  const dangerousMetadata = {
    image: `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString("base64")}`,
  };
  await expectRejection(
    () => serverModule.loadNftMetadata({
      chainId: 56,
      tokenUri: `data:application/json;base64,${Buffer.from(JSON.stringify(dangerousMetadata)).toString("base64")}`,
    }),
    /unsupported active or external content/i,
    "Dangerous inline NFT SVG",
  );

  let privateFetchCalled = false;
  await expectRejection(
    () => serverModule.loadNftMetadata({
      chainId: 56,
      tokenUri: "https://127.0.0.1/metadata.json",
      fetchImpl: async () => {
        privateFetchCalled = true;
        throw new Error("private fetch should not run");
      },
    }),
    /host is not public/i,
    "Private-network NFT metadata URL",
  );
  if (privateFetchCalled) throw new Error("Vault V2 NFT metadata resolver fetched a blocked private-network URL.");

  const requestedUrls = [];
  const customPinataSnapshot = await serverModule.loadNftMetadata({
    chainId: 56,
    tokenUri: "https://tan-calm-firefly-664.mypinata.cloud/ipfs/bafybeibrjbbng32y6qnu4vruloudrbnretvbn2nkpcy2xwgu5fxx2txhva/1.json",
    fetchImpl: async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith("/1.json")) {
        return new Response(JSON.stringify({ image: "1.jpg" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      });
    },
  });
  if (
    customPinataSnapshot?.imageMediaType !== "image/jpeg" ||
    requestedUrls.length !== 2 ||
    requestedUrls.some((url) => !url.startsWith("https://gateway.pinata.cloud/ipfs/"))
  ) {
    throw new Error(`Custom Pinata IPFS URLs were not normalized through the controlled gateway: ${JSON.stringify(requestedUrls)}.`);
  }

  await expectRejection(
    () => serverModule.loadNftMetadata({
      chainId: 56,
      imageUri: "https://images.example/oversized.jpg",
      fetchImpl: async () => new Response(new Uint8Array(3_000_001), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    }),
    /resource is too large/i,
    "Oversized NFT image response",
  );

  const responseBudgetSnapshot = await serverModule.loadNftMetadata({
    chainId: 56,
    imageUri: "https://images.example/max.jpg",
    fetchImpl: async () => new Response(new Uint8Array(3_000_000), {
      status: 200,
      headers: { "content-type": "image/jpeg" },
    }),
  });
  const serializedResponseBytes = Buffer.byteLength(JSON.stringify({ data: responseBudgetSnapshot }));
  if (serializedResponseBytes > 4 * 1024 * 1024 + 128 * 1024) {
    throw new Error(`Maximum accepted NFT image exceeds the host response budget: ${serializedResponseBytes} bytes.`);
  }

  const packPreview = await createPackPreview(packageDir);

  for (const previewEntry of packPreview) {
    if (previewEntry?.name !== EXPECTED_PACKAGE_NAME) {
      throw new Error(`npm pack preview returned unexpected package name ${previewEntry?.name}.`);
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        packageDir: path.relative(ROOT, packageDir),
        packageAbsolutePath: packageDir,
        packageName: manifest.name,
        packageVersion: manifest.version,
        mode,
        publishable: manifest.private !== true,
        gitHead: manifest.gitHead,
        runtimeContractVersion: runtimeContract.runtimeContractVersion,
        sharedRuntimeContextChunk,
        exports: EXPECTED_EXPORTS,
        packPreview,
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
        code: "runtime-package/verify-failed",
        error: error instanceof Error ? error.message : String(error),
        fixHint: "Build the runtime package first, then verify the generated exports, metadata, and npm pack preview.",
      },
      null,
      2,
    ),
  );
  process.exit(1);
});
