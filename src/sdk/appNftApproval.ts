import { isAddress, parseAbi } from "viem";
import type { createAppWalletContracts } from "./appWalletContracts";
import { startReview } from "./appNftReview";
import { cloneWalletInput } from "./appWalletPolicy.mjs";
import type { FlapChainSdk, FlapWalletRuntime } from "./flapChainRuntime";
import { isStandaloneMiniApp } from "./miniApp";
import type { Address, VaultManifest } from "./types";

type ReleaseIdentity = Readonly<{
  registryChainId: number;
  slug: string;
  artifactId: string;
  version: string;
  releaseManifestHash: `0x${string}`;
  assetHashes: Readonly<{ manifestSha256: string; componentSha256: string }>;
}>;

export type ReleaseContext =
  | (ReleaseIdentity & Readonly<{ preview: false }>)
  | Readonly<{
      preview: true;
      /** Host-verified package, exact preview origin and independently authorized tester. */
      reviewedNftApproval?: ReleaseIdentity & Readonly<{ origin: string; tester: Address }>;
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
// Keep host validation and confirmation private across App mounts.
const confirmGrant = typeof globalThis.confirm === "function" ? globalThis.confirm.bind(globalThis) : undefined;
// Capture the host origin before App import. Workbench must independently
// authorize this exact origin and the Worker checks its own origin too.
const hostLocation = globalThis.location;
const previewOrigin = hostLocation?.protocol === "https:" && hostLocation.hostname !== "flap.sh"
  && !hostLocation.hostname.endsWith(".flap.sh") && !hostLocation.hostname.endsWith(".") ? hostLocation.origin : undefined;
const lowerCase = String.prototype.toLowerCase;
const { apply, ownKeys } = Reflect;
const { defineProperties, freeze, getPrototypeOf, getOwnPropertyDescriptor, hasOwn, keys: objectKeys, prototype: objectPrototype } = Object;
const DecisionPromise = Promise;
const promisePrototype = DecisionPromise.prototype;
const then = promisePrototype.then;
const functionPrototype = Function.prototype;

// Simulations and wallet calls share the fixed ABI, never an App-owned object.
for (const method of ABI) {
  for (const field of [...method.inputs, ...method.outputs]) freeze(field);
  freeze(method.inputs);
  freeze(method.outputs);
  freeze(method);
}
freeze(ABI);

function requireRule(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new Error(`app-wallet/erc1155-${reason}`);
}

function requireTrustedPromises() {
  // Inspect descriptors without invoking a replacement getter.
  requireRule(!hasOwn(objectPrototype, "then") && !hasOwn(functionPrototype, "then")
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

function approvalTarget(context: ReleaseContext | undefined, manifest: VaultManifest, chainId: number, contractId: string, pair: Pair, account: Address) {
  requireRule(context && hasOwn(context, "preview"), "unverified-release");
  const preview = context.preview === true ? context.reviewedNftApproval : undefined;
  if (context.preview === true) {
    requireRule(exactKeys(context, ["preview", "reviewedNftApproval"])
      && exactKeys(preview, ["registryChainId", "slug", "artifactId", "version", "releaseManifestHash", "assetHashes", "origin", "tester"])
      && exactKeys(preview.assetHashes, ["manifestSha256", "componentSha256"])
      && previewOrigin && preview.origin === previewOrigin && typeof preview.tester === "string"
      && isAddress(preview.tester, { strict: false }) && !/^0x0{40}$/i.test(preview.tester)
      && apply(lowerCase, preview.tester, []) === apply(lowerCase, account, []), "preview-unavailable");
  } else {
    requireRule(context.preview === false && !hasOwn(context, "reviewedNftApproval"), "unverified-release");
  }
  const release = context.preview ? preview : context;
  requireRule(release && chainId === 56 && release.registryChainId === chainId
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
    ...(preview ? { previewOrigin: preview.origin } : {}),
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

// Never resolve risk copy via an App's i18n dictionary.
function confirmApproval(locale: string, chain: string, { contractId, token, operator }: ApprovalTarget, preview = false) {
  const pair = `${chain} (56)\nNFT: ${token}\n${contractId}: ${operator}`;
  const warning = !preview ? "" : locale.startsWith("zh")
    ? "预览环境也会在 BSC 主网进行真实授权。\n"
    : locale.startsWith("ko")
      ? "미리보기에서도 BSC 메인넷에 실제 승인이 등록됩니다.\n"
      : "This preview grants real approval on BSC mainnet.\n";
  const message = locale.startsWith("zh")
    ? "授权后，此市场可以转移你在该合约中当前及未来持有的全部 NFT，包括未挂单的份额。撤单、下架或平台撤回审批均不会取消授权，直至你在链上撤销。是否继续？"
    : locale.startsWith("ko")
      ? "이 마켓은 판매 등록하지 않은 지분을 포함해 이 계약에서 현재 보유하거나 앞으로 받는 모든 NFT를 전송할 수 있습니다. 주문 취소, 앱 삭제 또는 플랫폼 승인 철회 후에도 온체인에서 직접 취소할 때까지 권한이 유지됩니다. 계속하시겠습니까?"
      : "This market can transfer every NFT you hold now or receive later in this contract, including unlisted shares. Cancelling orders, delisting the app or withdrawing platform approval leaves this permission active until you revoke it on-chain. Continue?";
  requireRule(confirmGrant?.(`${warning}${pair}\n\n${message}`) === true, "cancelled");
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
      let canBuild = false;
      try {
        const revision = scope.revision;
        const account = writeAccount();
        const pair = resolve(input, true);
        const { approved } = input;
        requireRule(typeof approved === "boolean", "invalid-request");
        const target = approvalTarget(release, manifest, chainId, pair.contractId, pair, account);
        let walletChanged = false;
        // A final account snapshot cannot detect a change away and back while
        // a request is pending. Subscribe before the first asynchronous step.
        requireRule(hasOwn(runtime, "watchAccount") && typeof runtime.watchAccount === "function", "account-observation-unavailable");
        requireRule(hasOwn(runtime, "writeNftApproval") && typeof runtime.writeNftApproval === "function", "writer-unavailable");
        const unsubscribe = runtime.watchAccount(() => { walletChanged = true; });
        requireRule(typeof unsubscribe === "function", "account-observation-unavailable");
        stopWatching = unsubscribe;
        const assertActive = () => {
          writeAccount(account);
          requireRule(scope.active && scope.revision === revision && !walletChanged, "context-changed");
          const current = resolve(input, true);
          requireRule(input.approved === approved && matchesTarget(
            approvalTarget(releaseContext, manifest, chainId, current.contractId, current, account), target,
          ), "context-changed");
          requireTrustedPromises();
        };
        requireRule(await hostResult(read(pair, account)) !== approved, "already-in-requested-state");
        assertActive();
        if (approved) confirmApproval(locale, chainName, target, release?.preview);
        assertActive();
        const call = () => {
          const args = [target.operator, approved];
          freeze(args);
          return freeze({ account, address: target.token, abi: ABI, functionName: "setApprovalForAll", args, value: 0n });
        };
        // ERC-1155 has no boolean return. A reverted simulation rejects.
        await hostResult(runtime.simulateContract(chainId, call()));
        assertActive();
        const review = startReview(target, approved);
        await hostResult(review.ready);
        review.assertApproved();
        assertActive();
        // The bridge acquires the wallet before requesting this exact call.
        // Never resolve a promise with a reusable wallet writer.
        let built = false;
        canBuild = true;
        const hash = await hostResult(runtime.writeNftApproval(chainId, account, () => {
          requireRule(canBuild, "writer-unavailable");
          canBuild = false;
          assertActive();
          review.assertApproved();
          built = true;
          return call();
        }));
        requireRule(built, "writer-unavailable");
        return hash;
      } finally {
        canBuild = false;
        scope.nftApprovalBusy = false;
        stopWatching?.();
      }
    },
  };
}
