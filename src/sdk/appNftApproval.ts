import { isAddress, parseAbi } from "viem";
import type { createAppWalletContracts } from "./appWalletContracts";
import { cloneWalletInput } from "./appWalletPolicy.mjs";
import type { FlapChainSdk, FlapWalletRuntime } from "./flapChainRuntime";
import { isStandaloneMiniApp } from "./miniApp";
import type { Address, VaultManifest } from "./types";

export type ReleaseContext =
  | Readonly<{ preview: true }>
  | Readonly<{
      preview: false;
      registryChainId: number;
      slug: string;
      artifactId: string;
      version: string;
      releaseManifestHash: `0x${string}`;
      assetHashes: Readonly<{ manifestSha256: string; componentSha256: string }>;
    }>;
export interface FlapNftApprovalTarget { contractId: string; token: Address }
export interface FlapNftApprovalRequest extends FlapNftApprovalTarget { approved: boolean }

type NftPolicy = ReturnType<typeof createAppWalletContracts>["nftApproval"];
type Pair = ReturnType<NftPolicy>;
type ApprovalTarget = ReturnType<typeof approvalTarget>;
const ABI = parseAbi([
  "function isApprovedForAll(address account,address operator) view returns (bool)",
  "function setApprovalForAll(address operator,bool approved)",
]);
const APPROVAL_URL = "https://workbench.utter.cash/api/runtime/approval";
const MAX_BYTES = 8 * 1024;
const TIMEOUT_MS = 10_000;

// The host imports this module before evaluating any App. Keep the host's
// transport and confirmation private, even across subsequent App mounts.
const fetchDecision = typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined;
const confirmGrant = typeof globalThis.confirm === "function" ? globalThis.confirm.bind(globalThis) : undefined;
const parseDecision = JSON.parse;
const now = Date.now;
// Retain the actual methods, too. Fetch responses and newly constructed
// decoders still share their prototypes with the App.
const { apply, ownKeys } = Reflect;
const { defineProperties, getPrototypeOf, getOwnPropertyDescriptor, hasOwn, keys: objectKeys, prototype: objectPrototype } = Object;
const isSafeInteger = Number.isSafeInteger;
const DecisionPromise = Promise;
const promisePrototype = DecisionPromise.prototype;
const then = promisePrototype.then;
const DecisionDecoder = globalThis.TextDecoder;
const decode = DecisionDecoder?.prototype.decode;
const getBody = globalThis.Response && getOwnPropertyDescriptor(Response.prototype, "body")?.get;
const getReader = globalThis.ReadableStream?.prototype.getReader;
const readChunk = globalThis.ReadableStreamDefaultReader?.prototype.read;
const releaseLock = globalThis.ReadableStreamDefaultReader?.prototype.releaseLock;
const canReadStream = [getReader, readChunk, releaseLock, decode].every(method => typeof method === "function");

function requireRule(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(`app-wallet/erc1155-${reason}`);
}

function requireTrustedPromises() {
  // Inspect descriptors without invoking a replacement getter.
  requireRule(!hasOwn(objectPrototype, "then")
    && getOwnPropertyDescriptor(promisePrototype, "constructor")?.value === DecisionPromise
    && getOwnPropertyDescriptor(promisePrototype, "then")?.value === then, "decision-unavailable");
}

// Native await consults the constructor before deciding whether to call .then.
// Subscribe with the host method and await only a private promise with both
// properties pinned. Never change the wallet's promise or the page's globals.
function hostResult<T>(source: Promise<T>): Promise<T> {
  const result = new DecisionPromise<T>((resolve, reject) => {
    apply(then, source, [resolve, reject]);
  });
  return defineProperties(result, {
    constructor: { value: DecisionPromise },
    then: { value: then },
  });
}

function exactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || getPrototypeOf(value) !== objectPrototype
    || ownKeys(value).length !== keys.length) return false;
  for (let i = 0; i < keys.length; i++) {
    const property = getOwnPropertyDescriptor(value, keys[i]);
    if (!property?.enumerable || !hasOwn(property, "value")) return false;
  }
  return true;
}

function approvalTarget(release: ReleaseContext | undefined, manifest: VaultManifest, chainId: number, contractId: string, pair: Pair) {
  requireRule(release?.preview === false && chainId === 56 && release.registryChainId === chainId
    && release.slug === manifest.slug && release.artifactId === manifest.artifactId
    && /^vaultui_[a-z0-9]+(?:-[a-z0-9]+)*_[0-9A-HJKMNPQRSTVWXYZ]{26}$/.test(release.artifactId)
    && typeof release.version === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(release.version)
    && typeof release.releaseManifestHash === "string" && /^0x(?!0{64}$)[0-9a-fA-F]{64}$/.test(release.releaseManifestHash)
    && [release.assetHashes?.manifestSha256, release.assetHashes?.componentSha256]
      .every(hash => typeof hash === "string" && /^(?!0{64}$)[0-9a-fA-F]{64}$/.test(hash)), "unverified-release");
  return {
    protocolVersion: 1, permission: "erc1155Approval", registryChainId: release.registryChainId,
    slug: release.slug, artifactId: release.artifactId, version: release.version,
    releaseManifestHash: release.releaseManifestHash.toLowerCase(),
    manifestSha256: release.assetHashes.manifestSha256.toLowerCase(),
    componentSha256: release.assetHashes.componentSha256.toLowerCase(),
    chainId, contractId, token: pair.token, operator: pair.operator,
  };
}

function matchesTarget(value: unknown, target: ApprovalTarget) {
  const keys = objectKeys(target) as (keyof ApprovalTarget)[];
  if (!exactKeys(value, keys)) return false;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (value[key] !== target[key]) return false;
  }
  return true;
}

async function readDecision(response: Response, validate: (text: string) => void): Promise<void> {
  requireTrustedPromises();
  requireRule(getBody && canReadStream
    && response.status === 200 && !response.redirected
    && response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json"
    && Number(response.headers.get("content-length")) <= MAX_BYTES, "decision-unavailable");
  const body = apply(getBody, response, []) as Response["body"];
  requireRule(body, "decision-unavailable");
  const decoder = new DecisionDecoder("utf-8", { fatal: true });
  const reader = apply(getReader, body, []);
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await hostResult(apply(readChunk, reader, []));
      requireTrustedPromises();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      requireRule(bytes <= MAX_BYTES, "decision-too-large");
      text += apply(decode, decoder, [chunk.value, { stream: true }]);
    }
    // Neither the review text nor its parsed object goes through a promise.
    validate(text + apply(decode, decoder, []));
  } finally {
    apply(releaseLock, reader, []);
  }
}

async function checkDecision(target: ApprovalTarget, approved: boolean) {
  requireTrustedPromises();
  requireRule(fetchDecision, "decision-unavailable");
  const query = new URLSearchParams();
  const keys = objectKeys(target) as (keyof ApprovalTarget)[];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    query.set(key, String(target[key]));
  }
  const controller = new AbortController();
  const deadline = now() + TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let verified = false;
  const load = async () => {
    const response = await hostResult(fetchDecision(`${APPROVAL_URL}?${query}`, {
      method: "GET", cache: "no-store", redirect: "error", credentials: "omit",
      referrerPolicy: "no-referrer", signal: controller.signal,
    }));
    await hostResult(readDecision(response, text => {
      const result: unknown = parseDecision(text);
      verified = exactKeys(result, ["status", "revision", "target"])
        && typeof result.revision === "number" && isSafeInteger(result.revision) && result.revision > 0
        && matchesTarget(result.target, target)
        && (result.status === "approved" || (!approved && (result.status === "revoked" || result.status === "expired")));
    }));
  };
  try {
    await hostResult(new DecisionPromise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("app-wallet/erc1155-decision-timeout")), TIMEOUT_MS);
      apply(then, load(), [resolve, reject]);
    }));
    requireTrustedPromises();
    requireRule(verified && now() < deadline, "not-approved");
    return deadline;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

// Never resolve risk copy via an App's i18n dictionary.
function confirmApproval(locale: string, chain: string, { contractId, token, operator }: ApprovalTarget) {
  const pair = `${chain} (56)\nNFT: ${token}\n${contractId}: ${operator}`;
  const message = locale.startsWith("zh")
    ? "授权后，此市场可以转移你在该合约中当前及未来持有的全部 NFT，包括未挂单的份额。撤单、下架或平台撤回审批均不会取消授权，直至你在链上撤销。是否继续？"
    : locale.startsWith("ko")
      ? "이 마켓은 판매 등록하지 않은 지분을 포함해 이 계약에서 현재 보유하거나 앞으로 받는 모든 NFT를 전송할 수 있습니다. 주문 취소, 앱 삭제 또는 플랫폼 승인 철회 후에도 온체인에서 직접 취소할 때까지 권한이 유지됩니다. 계속하시겠습니까?"
      : "This market can transfer every NFT you hold now or receive later in this contract, including unlisted shares. Cancelling orders, delisting the app or withdrawing platform approval leaves this permission active until you revoke it on-chain. Continue?";
  requireRule(confirmGrant?.(`${pair}\n\n${message}`) === true, "cancelled");
}

export function createNftApprovalSdk({
  runtime, manifest, chainId, chainName, locale, policy, writeAccount, releaseContext,
  scope = { active: true, revision: 0, nftApprovalBusy: false },
}: {
  runtime: FlapWalletRuntime; manifest: VaultManifest; chainId: number; chainName: string; locale: string;
  policy?: NftPolicy; writeAccount(expected?: Address): Address; releaseContext?: ReleaseContext;
  scope?: { active: boolean; revision: number; nftApprovalBusy: boolean };
}): Pick<FlapChainSdk, "isNftApprovedForAll" | "setNftApprovalForAll"> {
  // Identity, policy and releases belong to the host. Never read from sdk.context.
  const enabled = isStandaloneMiniApp(manifest) && manifest.walletChains?.includes(chainId);
  const release = releaseContext && cloneWalletInput(releaseContext);
  function resolve(input: FlapNftApprovalTarget, write: boolean) {
    const keys = write ? ["contractId", "token", "approved"] : ["contractId", "token"];
    requireRule(enabled && policy && exactKeys(input, keys), "invalid-request");
    const { token, contractId } = input;
    return { contractId, ...policy(contractId, token) };
  }
  async function read(pair: Pair, owner: Address) {
    requireRule(isAddress(owner, { strict: false }) && !/^0x0{40}$/i.test(owner), "invalid-owner");
    await pair.checkContracts();
    const approved = await runtime.readContract(chainId, {
      address: pair.token, abi: ABI, functionName: "isApprovedForAll", args: [owner, pair.operator],
    });
    requireRule(typeof approved === "boolean", "invalid-state");
    return approved;
  }
  return {
    async isNftApprovedForAll(input) {
      runtime.assertActive?.();
      const { isConnected, address } = runtime.getAccount();
      requireRule(isConnected && address, "disconnected");
      const approved = await read(resolve(input, false), address);
      runtime.assertActive?.();
      const current = runtime.getAccount();
      requireRule(current.isConnected && current.address?.toLowerCase() === address.toLowerCase(), "account-changed");
      return approved;
    },
    async setNftApprovalForAll(input) {
      requireTrustedPromises();
      requireRule(scope.active && !scope.nftApprovalBusy, "unavailable");
      scope.nftApprovalBusy = true;
      let stopWatching: (() => void) | undefined;
      try {
        const revision = scope.revision;
        const account = writeAccount();
        const pair = resolve(input, true);
        const { approved } = input;
        requireRule(typeof approved === "boolean", "invalid-request");
        const target = approvalTarget(release, manifest, chainId, pair.contractId, pair);
        let walletChanged = false;
        // A final account snapshot cannot detect a change away and back while
        // a request is pending. Subscribe before the first asynchronous step.
        requireRule(typeof runtime.watchAccount === "function", "account-observation-unavailable");
        requireRule(typeof runtime.prepareContractWrite === "function", "writer-unavailable");
        const unsubscribe = runtime.watchAccount(() => { walletChanged = true; });
        requireRule(typeof unsubscribe === "function", "account-observation-unavailable");
        stopWatching = unsubscribe;
        const assertActive = () => {
          writeAccount(account);
          requireRule(scope.active && scope.revision === revision && !walletChanged, "context-changed");
          const current = resolve(input, true);
          requireRule(input.approved === approved && matchesTarget(
            approvalTarget(releaseContext, manifest, chainId, current.contractId, current), target,
          ), "context-changed");
          requireTrustedPromises();
        };
        requireRule(await hostResult(read(pair, account)) !== approved, "already-in-requested-state");
        assertActive();
        if (approved) confirmApproval(locale, chainName, target);
        assertActive();
        const call = () => ({
          account, address: target.token, abi: ABI, functionName: "setApprovalForAll",
          args: [target.operator, approved], value: 0n,
        });
        // ERC-1155 has no boolean return. A reverted simulation rejects.
        await hostResult(runtime.simulateContract(chainId, call()));
        assertActive();
        const deadline = await hostResult(checkDecision(target, approved));
        assertActive();
        // Acquire the wallet first. Only hand over the call after the SDK has
        // rechecked the context, independent of optional adapter callbacks.
        const submit = await hostResult(runtime.prepareContractWrite(chainId, account));
        requireRule(typeof submit === "function", "writer-unavailable");
        assertActive();
        requireRule(now() < deadline, "decision-timeout");
        return await hostResult(submit(call()));
      } finally {
        scope.nftApprovalBusy = false;
        stopWatching?.();
      }
    },
  };
}
