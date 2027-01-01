"use client";
import { useMemo, useRef } from "react";
import { useAccount, useConfig, type Config } from "wagmi";
import { getAccount, getPublicClient, getWalletClient, switchChain, disconnect, watchAccount } from "wagmi/actions";
import { decodeFunctionResult, encodeFunctionData } from "viem";
import type { Address, ContractReadRequest, MediaUploader } from "./types";
import type { FlapWalletRuntime } from "./flapChainRuntime";
import { createLocalMediaUploader } from "./mediaUpload";
import { pollTransactionReceipt } from "./transactionReceipt";

const defaultUploader = createLocalMediaUploader();
type WalletClient = Awaited<ReturnType<typeof getWalletClient>>;
export interface FlapWalletSession { dispose(): void }
type BoundWallet = (config: Config, chainId: number, account: Address) => WalletClient;
const sessions = new WeakMap<FlapWalletSession, BoundWallet>();
const getSession = sessions.get.bind(sessions);
const forgetSession = sessions.delete.bind(sessions);
const lower = String.prototype.toLowerCase;
const { apply } = Reflect;
const sameAddress = (a: Address | undefined, b: Address) => typeof a === "string" && apply(lower, a, []) === apply(lower, b, []);

/**
 * Host bootstrap only. Await in a clean host document BEFORE importing any
 * artifact, including its top-level code. Never refresh from an App document.
 * Wagmi's own promises can resolve with providers and clients, so inspecting
 * the result after await in an already-running App would be too late.
 */
export async function prepareFlapWalletSession(config: Config): Promise<FlapWalletSession> {
  const { status, connector, chainId, address } = getAccount(config);
  if (status !== "connected" || !connector || !address || !chainId || Object.hasOwn(Object.prototype, "then")) {
    throw new Error("app-wallet/session-unavailable");
  }
  const uid = connector.uid;
  let active = true;
  let unsubscribe: (() => void) | undefined;
  const session: FlapWalletSession = Object.freeze(Object.assign(Object.create(null), {
    dispose() {
      if (!active) return;
      active = false;
      forgetSession(session);
      unsubscribe?.();
    },
  }));
  try {
    unsubscribe = watchAccount(config, { onChange: session.dispose });
    const client = await getWalletClient(config, { chainId, account: address });
    const bound: BoundWallet = (host, chain, expected) => {
      const current = getAccount(config);
      if (!active || host !== config || chain !== chainId || !sameAddress(expected, address)
          || current.status !== "connected" || current.connector !== connector || current.connector.uid !== uid
          || current.chainId !== chainId || !sameAddress(current.address, address)
          || client.chain.id !== chainId || !sameAddress(client.account.address, address)) {
        session.dispose();
        throw new Error("app-wallet/session-changed");
      }
      return client;
    };
    bound(config, chainId, address);
    sessions.set(session, bound);
    return session;
  } catch (error) {
    session.dispose();
    throw error;
  }
}

/** Host-only bridge. Always uses the enclosing WagmiProvider's connector/config. */
export function useFlapWalletRuntime({ connect, readOnly = false, mediaUploader = defaultUploader, resolvePresaleApproval, walletSession }: {
  connect(): void; readOnly?: boolean; mediaUploader?: MediaUploader; resolvePresaleApproval?: FlapWalletRuntime["resolvePresaleApproval"];
  /** Omit for legacy hosts. Pass null for an unbound, read-only session. */
  walletSession?: FlapWalletSession | null;
}): FlapWalletRuntime {
  const config = useConfig();
  const account = useAccount();
  const connectRef = useRef(connect); connectRef.current = connect;
  return useMemo(() => {
    const publicClient = (chainId: number) => { const client = getPublicClient(config, { chainId }); if (!client) throw new Error(`No host public client for ${chainId}.`); return client; };
    const sessionClient = (chainId: number, expected: Address) => {
      const bound = walletSession && getSession(walletSession);
      if (!bound || readOnly) throw new Error("app-wallet/session-unavailable");
      return bound(config, chainId, expected);
    };
    const ordinaryWrite = async (chainId: number, expected: Address, submit: (client: WalletClient) => Promise<Address>) => {
      if (readOnly) throw new Error("Preview fixtures cannot authorize transactions.");
      // A prepared session covers *all* writes. Never reacquire after expiry.
      if (walletSession !== undefined) return submit(sessionClient(chainId, expected));
      // Compatibility for older Apps and bound Vaults without this capability.
      const client = await getWalletClient(config, { chainId });
      const current = getAccount(config);
      if (!current.isConnected || current.chainId !== chainId || current.address?.toLowerCase() !== expected.toLowerCase() || client.account.address.toLowerCase() !== expected.toLowerCase() || client.chain.id !== chainId) throw new Error("The host wallet changed. Review the account and network again.");
      return submit(client);
    };
    const readContract = async (chainId: number, request: ContractReadRequest, blockNumber?: bigint) => {
      const client = publicClient(chainId);
      if (request.gasPrice !== undefined) {
        const { data } = await client.call({ to: request.address, data: encodeFunctionData(request as never), account: request.account, gasPrice: request.gasPrice, ...(blockNumber !== undefined ? { blockNumber } : {}) });
        return decodeFunctionResult({ abi: request.abi!, functionName: request.functionName, data: data ?? "0x" });
      }
      return client.readContract(blockNumber === undefined ? request as never : { ...request, blockNumber } as never);
    };
    return {
      chains: config.chains.map((chain) => ({ id: chain.id, name: chain.name, explorerBaseUrl: chain.blockExplorers?.default.url })), readOnly: readOnly || walletSession === null,
      resolvePresaleApproval,
      getAccount: () => { const current = getAccount(config); return { address: current.address, chainId: current.chainId, isConnected: current.isConnected }; },
      watchAccount: onChange => watchAccount(config, { onChange }),
      generation: `${account.address ?? ""}:${account.chainId ?? ""}:${account.isConnected}`,
      connect: () => connectRef.current(), disconnect: () => { void disconnect(config); },
      switchChain: async (chainId) => { if (readOnly) throw new Error("Preview fixtures cannot switch a wallet."); await switchChain(config, { chainId }); },
      readContract,
      simulateContract: async (chainId, request) => (await publicClient(chainId).simulateContract(request as never)).result,
      assertWalletSession: (chainId, address) => { sessionClient(chainId, address); return true as const; },
      writeContract: (chainId, request) => ordinaryWrite(chainId, request.account, client => client.writeContract(request as never)),
      writeNftApproval: walletSession && getSession(walletSession) ? async (chainId, address, buildRequest) => {
        const request = buildRequest();
        return sessionClient(chainId, address).writeContract(request as never);
      } : undefined,
      sendTransaction: (chainId, request) => ordinaryWrite(chainId, request.account, client => client.sendTransaction(request as never)),
      waitForTx: async (chainId, hash) => { const receipt = await pollTransactionReceipt(publicClient(chainId), hash); return { hash: receipt.transactionHash, status: receipt.status, blockNumber: receipt.blockNumber, logs: receipt.logs }; },
      getCode: (chainId, address) => publicClient(chainId).getCode({ address }),
      createDisplayReadSnapshot: async chainId => {
        const client = publicClient(chainId);
        const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
        return {
          getCode: address => client.getCode({ address, blockNumber }),
          readContract: request => readContract(chainId, request, blockNumber),
        };
      },
      getGasPrice: (chainId) => publicClient(chainId).getGasPrice(), getBlockNumber: (chainId) => publicClient(chainId).getBlockNumber(),
      getBalance: (chainId, address) => publicClient(chainId).getBalance({ address }),
      getContractEvents: async (chainId, request) => publicClient(chainId).getContractEvents(request as never),
      upload: mediaUploader,
      openUrl: (url) => { window.open(url, "_blank", "noopener,noreferrer"); },
    };
  }, [config, readOnly, mediaUploader, resolvePresaleApproval, walletSession, account.address, account.chainId, account.isConnected]);
}
