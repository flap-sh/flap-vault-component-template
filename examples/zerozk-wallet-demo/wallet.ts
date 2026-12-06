import { bytesToHex, hexToBytes, isAddress, recoverMessageAddress, stringToHex, type Address, type Hex } from "viem";
import type { DemoWorkerReply, DemoWorkerRequest, DemoZerozkAddress } from "./derive";

export const ZEROZK_DEMO_CHAIN_ID = 56;

/** Versioned and fixed. Editing these exact bytes changes derived addresses. */
export const ZEROZK_DEMO_PERSONAL_MESSAGE = [
  "Flap 0zk development wallet",
  "Profile: flap-0zk-local-demo-v1",
  "Purpose: derive a local test wallet and test its ownership signature.",
  "Anyone with this signature can reproduce the test wallet.",
  "This message does not authorize a transaction. Use only an empty test account.",
].join("\n");

const WALLET_EVENTS = ["accountsChanged", "chainChanged", "disconnect"] as const;
const ADDRESS_PATTERN = /^0zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{123}$/;
const MAX_LOW_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

type WalletEvent = typeof WALLET_EVENTS[number];
type WalletListener = (...values: unknown[]) => void;
type ErrorCode = "cancelled" | "context-changed" | "unavailable" | "failed";

export interface DemoWalletProvider {
  request(args: { method: string; params?: readonly unknown[] }): Promise<unknown>;
  on?(name: WalletEvent, listener: WalletListener): unknown;
  removeListener?(name: WalletEvent, listener: WalletListener): unknown;
}

export interface DemoWalletScope {
  account: Address;
  chainId: typeof ZEROZK_DEMO_CHAIN_ID;
}

export class DemoWalletError extends Error {
  constructor(readonly code: ErrorCode) {
    super(code);
    this.name = "DemoWalletError";
  }
}

function asDemoError(error: unknown): DemoWalletError {
  if (error instanceof DemoWalletError) return error;
  if (typeof error === "object" && error && "code" in error && error.code === 4001) {
    return new DemoWalletError("cancelled");
  }
  return new DemoWalletError("failed");
}

function firstAccount(value: unknown): Address | undefined {
  const account: unknown = Array.isArray(value) ? value[0] : undefined;
  return typeof account === "string" && isAddress(account, { strict: false }) ? account : undefined;
}

function isDemoChain(value: unknown): boolean {
  return typeof value === "string" && /^0x[0-9a-f]{1,16}$/i.test(value) && BigInt(value) === BigInt(ZEROZK_DEMO_CHAIN_ID);
}

export async function connectDemoWallet(provider: DemoWalletProvider): Promise<DemoWalletScope> {
  if (typeof provider?.request !== "function") throw new DemoWalletError("unavailable");

  try {
    const account = firstAccount(await provider.request({ method: "eth_requestAccounts" }));
    const chainId = await provider.request({ method: "eth_chainId" });
    if (!account || !isDemoChain(chainId)) throw new DemoWalletError("unavailable");
    return { account, chainId: ZEROZK_DEMO_CHAIN_ID };
  } catch (error) {
    throw asDemoError(error);
  }
}

function ensureActive(signal: AbortSignal): void {
  if (signal.aborted) throw new DemoWalletError("context-changed");
}

function untilAbort<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DemoWalletError("context-changed"));
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function validateScope(provider: DemoWalletProvider, scope: DemoWalletScope, signal: AbortSignal): Promise<void> {
  ensureActive(signal);
  const [accounts, chainId] = await untilAbort(Promise.all([
    provider.request({ method: "eth_accounts" }),
    provider.request({ method: "eth_chainId" }),
  ]), signal);
  ensureActive(signal);
  if (!isDemoChain(chainId) || firstAccount(accounts)?.toLowerCase() !== scope.account.toLowerCase()) {
    throw new DemoWalletError("context-changed");
  }
}

function canonicalSignature(value: unknown): Uint8Array<ArrayBuffer> {
  if (typeof value !== "string" || !/^0x[0-9a-f]{130}$/i.test(value) || BigInt(`0x${value.slice(66, 130)}`) > MAX_LOW_S) {
    throw new DemoWalletError("failed");
  }

  const bytes = Uint8Array.from(hexToBytes(value as Hex));
  if (bytes[64] === 0 || bytes[64] === 1) bytes[64] += 27;
  if (bytes[64] === 27 || bytes[64] === 28) return bytes;

  bytes.fill(0);
  throw new DemoWalletError("failed");
}

async function signFixedMessage(
  provider: DemoWalletProvider,
  scope: DemoWalletScope,
  signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  await validateScope(provider, scope, signal);
  const signed = await untilAbort(provider.request({
    method: "personal_sign",
    params: [stringToHex(ZEROZK_DEMO_PERSONAL_MESSAGE), scope.account],
  }), signal);

  const signature = canonicalSignature(signed);
  try {
    const recovered = await untilAbort(recoverMessageAddress({
      message: ZEROZK_DEMO_PERSONAL_MESSAGE,
      signature: bytesToHex(signature),
    }), signal);
    if (recovered.toLowerCase() !== scope.account.toLowerCase()) throw new DemoWalletError("failed");
    await validateScope(provider, scope, signal);
    return signature;
  } catch (error) {
    signature.fill(0);
    throw error;
  }
}

function runWorker(request: DemoWorkerRequest, signal: AbortSignal): Promise<DemoWorkerReply> {
  ensureActive(signal);

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./derive.worker.js", import.meta.url), { type: "module" });
    const finish = () => {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const abort = () => {
      finish();
      reject(new DemoWalletError("context-changed"));
    };
    const fail = () => {
      finish();
      reject(new DemoWalletError("failed"));
    };
    const timeout = setTimeout(fail, 15_000);

    signal.addEventListener("abort", abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<DemoWorkerReply>) => {
      finish();
      resolve(data);
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;

    try {
      worker.postMessage(request, [request.signature]);
    } catch {
      fail();
    }
  });
}

async function authorize(
  provider: DemoWalletProvider,
  scope: DemoWalletScope,
  callerSignal: AbortSignal | undefined,
  workerRequest: (signature: ArrayBuffer) => DemoWorkerRequest,
): Promise<DemoWorkerReply> {
  if (typeof provider?.request !== "function" || scope.chainId !== ZEROZK_DEMO_CHAIN_ID || !isAddress(scope.account, { strict: false })) {
    throw new DemoWalletError("unavailable");
  }

  // Observe switching away and back, not only the final wallet snapshot.
  const aborter = new AbortController();
  const abort = () => aborter.abort();
  const signal = aborter.signal;
  const listeners: Record<WalletEvent, WalletListener> = {
    accountsChanged(accounts) {
      if (firstAccount(accounts)?.toLowerCase() !== scope.account.toLowerCase()) abort();
    },
    chainChanged(chainId) {
      if (!isDemoChain(chainId)) abort();
    },
    disconnect: abort,
  };
  const events = typeof provider.on === "function" && typeof provider.removeListener === "function"
    ? WALLET_EVENTS
    : [];
  let first: Uint8Array<ArrayBuffer> | undefined;
  let second: Uint8Array<ArrayBuffer> | undefined;

  callerSignal?.addEventListener("abort", abort, { once: true });
  if (callerSignal?.aborted) abort();

  try {
    for (const event of events) provider.on?.(event, listeners[event]);
    // Each origin needs separate authorization to see the connected EVM account.
    ensureActive(signal);
    if (firstAccount(await untilAbort(provider.request({ method: "eth_requestAccounts" }), signal))?.toLowerCase() !== scope.account.toLowerCase()) {
      throw new DemoWalletError("context-changed");
    }

    first = await signFixedMessage(provider, scope, signal);
    second = await signFixedMessage(provider, scope, signal);
    if (!first.every((byte, index) => byte === second?.[index])) throw new DemoWalletError("failed");
    second.fill(0);

    const reply = await runWorker(workerRequest(first.buffer), signal);
    await validateScope(provider, scope, signal);
    return reply;
  } catch (error) {
    ensureActive(signal);
    throw asDemoError(error);
  } finally {
    // Successful transfer detaches the buffer in this document. The worker wipes it there.
    if (first?.byteLength) first.fill(0);
    second?.fill(0);
    for (const event of events) provider.removeListener?.(event, listeners[event]);
    callerSignal?.removeEventListener("abort", abort);
  }
}

export async function deriveDemoWallet(
  provider: DemoWalletProvider,
  scope: DemoWalletScope,
  signal?: AbortSignal,
): Promise<{ address: DemoZerozkAddress }> {
  const reply = await authorize(provider, scope, signal, (signature) => ({ operation: "derive", signature }));

  if (reply?.status !== "derived" || !ADDRESS_PATTERN.test(reply.address)) throw new DemoWalletError("failed");
  return { address: reply.address };
}

export async function signDemoWallet(
  provider: DemoWalletProvider,
  scope: DemoWalletScope,
  address: DemoZerozkAddress,
  signal?: AbortSignal,
): Promise<{ status: "signed" }> {
  if (!ADDRESS_PATTERN.test(address)) throw new DemoWalletError("failed");

  const reply = await authorize(provider, scope, signal, (signature) => ({ operation: "sign", signature, address }));
  if (reply?.status !== "signed") throw new DemoWalletError("failed");
  return { status: "signed" };
}
