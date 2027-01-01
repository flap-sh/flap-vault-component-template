"use client";
import { useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import type { Address, FlapI18n, FlapNotify, VaultManifest } from "./types";
import { MiniAppContext, MiniAppRoutingContext } from "./runtimeStore";
import { createFlapChainSdk, type FlapChainSdk, type FlapWalletRuntime } from "./flapChainRuntime";
import type { ReleaseContext } from "./appNftApproval";
import { cloneWalletInput, hasAppErc1155Approval } from "./appWalletPolicy.mjs";
import { isStandaloneMiniApp } from "./miniApp";
import { createIpfsTextReader } from "./ipfsText";
import { createBinanceTokenMarketSdk, type BinanceTokenMarketSdk } from "./binanceTokenMarketData";
import type { MiniAppRouterAdapter } from "./miniAppRoutingTypes";

export interface MiniAppSession {
  address?: Address;
  isConnected: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  connect(): void;
  /** Uses the host's existing session; only prompts for a signature when needed. */
  signIn(): Promise<void>;
}
export type MiniAppSigningResult =
  | { status: "ready"; signature: `0x${string}` }
  | { status: "busy" | "cancelled" | "unavailable" | "wrong-chain" | "context-changed" | "failed" | "popup-blocked" };
export interface MiniAppSigning {
  /** Requests the host-approved message for the active App and connected wallet. */
  open(): Promise<MiniAppSigningResult>;
}

export interface MiniAppSdk extends BinanceTokenMarketSdk {
  context: { appId: string; slug: string; manifest: VaultManifest };
  session: MiniAppSession;
  signing?: MiniAppSigning;
  i18n: FlapI18n;
  notify: FlapNotify;
  readIpfsText(cid: string, path?: string): Promise<string>;
  forChain(chainId: number): FlapChainSdk;
}
export function MiniAppRuntimeProvider({ manifest, session, i18n, notify, runtime, router, signing, releaseContext: hostRelease, children }: {
  manifest: VaultManifest; session: MiniAppSession; i18n: FlapI18n; notify: FlapNotify; children: ReactNode; runtime?: FlapWalletRuntime; router?: MiniAppRouterAdapter; signing?: MiniAppSigning;
  /** Host-verified release only. Never sourced from the App manifest or exposed via sdk.context. */
  releaseContext?: ReleaseContext;
}) {
  const signingAccount = session.isConnected ? session.address : undefined;
  const releaseContext = hasAppErc1155Approval(manifest.walletContracts) ? hostRelease : undefined;
  const wallet = releaseContext && (!releaseContext.preview || releaseContext.reviewedNftApproval)
    ? runtime?.getAccount() : undefined;
  const walletAddress = wallet?.isConnected ? wallet.address : undefined;
  const walletChainId = wallet?.chainId;
  const current = useRef({ manifest, runtime, signing, signingAccount, releaseContext, walletAddress, walletChainId });
  current.current = { manifest, runtime, signing, signingAccount, releaseContext, walletAddress, walletChainId };
  const lifetime = useRef({ active: true, revision: 0, nftApprovalBusy: false });
  // Invalidate requests at commit, even if the next render restores the original context.
  useLayoutEffect(() => {
    const scope = lifetime.current;
    scope.active = true;
    return () => {
      scope.active = false;
      scope.revision += 1;
    };
  }, [manifest, runtime, signing, signingAccount, releaseContext, walletAddress, walletChainId]);
  const binanceTokenMarket = useMemo(() => createBinanceTokenMarketSdk(() => current.current.manifest.endpoints), []);
  const sdk = useMemo<MiniAppSdk>(() => {
    const writableChains = [...(manifest.walletChains ?? [])];
    const chainSdks = new Map<number, FlapChainSdk>();
    const readIpfsText = createIpfsTextReader();
    return { context: { appId: manifest.artifactId, slug: manifest.slug!, manifest: cloneWalletInput(manifest) }, session, i18n, notify, readIpfsText,
      ...(signing ? { signing: { async open(): Promise<MiniAppSigningResult> {
        const revision = lifetime.current.revision;
        const active = () => lifetime.current.active && lifetime.current.revision === revision &&
          current.current.manifest === manifest && current.current.runtime === runtime &&
          current.current.signing === signing && current.current.signingAccount === signingAccount;
        if (!active()) return { status: "context-changed" };
        if (!signingAccount) return { status: "unavailable" };
        try {
          const result = await signing.open();
          if (!active()) return { status: "context-changed" };
          if (result.status === "ready") {
            const { signature } = result;
            return typeof signature === "string" && /^0x[0-9a-f]{130}$/i.test(signature)
              ? { status: "ready", signature }
              : { status: "failed" };
          }
          return { status: result.status };
        } catch {
          return { status: active() ? "failed" : "context-changed" };
        }
      } } } : {}), ...binanceTokenMarket, forChain: (chainId) => {
      if (!runtime) throw new Error("This host has not enabled wallet operations for Apps.");
      let chainSdk = chainSdks.get(chainId);
      if (!chainSdk) {
        const verifiedWallet = walletAddress && walletAddress.toLowerCase() === signingAccount?.toLowerCase() && walletChainId === chainId;
        chainSdk = createFlapChainSdk({
          ...runtime,
          assertActive() {
            const now = current.current;
            const account = verifiedWallet ? runtime.getAccount() : undefined;
            const walletChanged = verifiedWallet && (!account?.isConnected || account.address !== walletAddress ||
              account.chainId !== walletChainId || now.signingAccount !== signingAccount ||
              now.walletAddress !== walletAddress || now.walletChainId !== walletChainId);
            if (now.manifest !== manifest || now.runtime !== runtime || now.releaseContext !== releaseContext || walletChanged) {
              throw new Error("The host wallet or App context changed. Review the transaction again.");
            }
            runtime.assertActive?.();
          },
        }, {
          chainId, manifest, writableChains, i18n, notify, readIpfsText, binanceTokenMarket,
          // Keep the preview write restriction even when the wallet is ineligible.
          releaseContext: verifiedWallet ? releaseContext : releaseContext?.preview ? { preview: true } : undefined,
          approvalScope: lifetime.current,
        });
        chainSdks.set(chainId, chainSdk);
      }
      return chainSdk;
    } };
  }, [manifest, runtime, signing, signingAccount, releaseContext, walletAddress, walletChainId, session, i18n, notify, binanceTokenMarket]);
  if (!isStandaloneMiniApp(manifest)) throw new Error("A standalone Mini App v2 manifest is required.");
  return <MiniAppContext.Provider value={sdk}><MiniAppRoutingContext.Provider value={router ?? null}>{children}</MiniAppRoutingContext.Provider></MiniAppContext.Provider>;
}
export function useMiniAppSdk(): MiniAppSdk {
  const sdk = useContext(MiniAppContext);
  if (!sdk) throw new Error("useMiniAppSdk requires MiniAppRuntimeProvider.");
  return sdk;
}
