import type { Address } from "./types";
import type {
  ZerozkAddress,
  ZerozkWalletErrorCode,
  ZerozkWalletFailure,
  ZerozkWalletOpenResult,
  ZerozkWalletSdk,
  ZerozkWalletSignResult,
  ZerozkWalletState,
} from "./zerozkWallet";

export interface ZerozkWalletHostScope {
  readonly account: Address;
  readonly chainId: number;
  /** Trusted identifier for the artifact, deployment and wallet connection. */
  readonly contextId: string;
}

export interface ZerozkWalletHostRequest {
  readonly scope: ZerozkWalletHostScope;
  readonly signal: AbortSignal;
}

export interface ZerozkWalletHostActions {
  open(request: ZerozkWalletHostRequest): Promise<ZerozkWalletOpenResult>;
  sign(request: ZerozkWalletHostRequest & { readonly address: ZerozkAddress }): Promise<ZerozkWalletSignResult>;
}

export interface ZerozkWalletHost {
  readonly sdk: ZerozkWalletSdk;
  /** Supply null whenever access is disabled, the wallet disconnects or the host unmounts. */
  updateScope(scope: ZerozkWalletHostScope | null): void;
}

const ADDRESS = /^0zk1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{123}$/;
const ACCOUNT = /^0x(?!0{40}$)[0-9a-f]{40}$/i;
const ERROR_CODES: ReadonlySet<string> = new Set<ZerozkWalletErrorCode>([
  "cancelled", "context-changed", "unavailable", "busy", "not-ready", "failed",
]);

function failure(code: ZerozkWalletErrorCode): ZerozkWalletFailure {
  return { status: "error", code };
}

function normalizeScope(scope: ZerozkWalletHostScope | null): ZerozkWalletHostScope | null {
  if (!scope || typeof scope.account !== "string" || !ACCOUNT.test(scope.account) || !Number.isSafeInteger(scope.chainId)
      || scope.chainId <= 0 || typeof scope.contextId !== "string" || !scope.contextId.trim()) {
    return null;
  }
  return Object.freeze({ account: scope.account.toLowerCase() as Address, chainId: scope.chainId, contextId: scope.contextId });
}

function normalizeFailure(result: ZerozkWalletOpenResult | ZerozkWalletSignResult): ZerozkWalletFailure {
  return result?.status === "error" && ERROR_CODES.has(result.code) ? failure(result.code) : failure("failed");
}

function isZerozkAddress(value: unknown): value is ZerozkAddress {
  return typeof value === "string" && ADDRESS.test(value);
}

function sameState(current: ZerozkWalletState, next: ZerozkWalletState): boolean {
  const currentAddress = "address" in current ? current.address : undefined;
  const nextAddress = "address" in next ? next.address : undefined;
  return current.status === next.status && currentAddress === nextAddress;
}

export function projectZerozkWalletState(state: ZerozkWalletState, previous: ZerozkWalletState): ZerozkWalletState {
  let next: ZerozkWalletState;
  if (state?.status === "ready" || state?.status === "signing") {
    next = isZerozkAddress(state.address) ? { status: state.status, address: state.address } : { status: "unavailable" };
  } else {
    next = { status: state?.status === "idle" || state?.status === "opening" ? state.status : "unavailable" };
  }
  return sameState(previous, next) ? previous : Object.freeze(next);
}

export function projectZerozkOpenResult(result: ZerozkWalletOpenResult): ZerozkWalletOpenResult {
  return result?.status === "ready" && isZerozkAddress(result.address)
    ? { status: "ready", address: result.address }
    : normalizeFailure(result);
}

export function projectZerozkSignResult(result: ZerozkWalletSignResult, expectedAddress?: ZerozkAddress): ZerozkWalletSignResult {
  return result?.status === "signed" && isZerozkAddress(result.address) && result.address === expectedAddress
    ? { status: "signed", address: result.address }
    : normalizeFailure(result);
}

type PendingOperation = {
  controller: AbortController;
  cancel(result: ZerozkWalletFailure): void;
  cancellation?: ZerozkWalletFailure;
};

/** Host-side lifecycle controller. Publish only sdk to a Vault component. */
export function createZerozkWalletHost(actions: ZerozkWalletHostActions): ZerozkWalletHost {
  const listeners = new Set<() => void>();
  const runOpen = actions.open.bind(actions);
  const runSign = actions.sign.bind(actions);
  let scope: ZerozkWalletHostScope | null = null;
  let generation = 0;
  let pending: PendingOperation | undefined;
  let state: ZerozkWalletState = Object.freeze({ status: "unavailable" });

  function assignState(next: ZerozkWalletState): boolean {
    if (sameState(state, next)) return false;
    state = Object.freeze(next);
    return true;
  }

  function notify() {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // Component subscribers cannot interrupt host state changes.
      }
    }
  }

  function publish(next: ZerozkWalletState) {
    if (assignState(next)) notify();
  }

  function clear(code: "context-changed" | "cancelled") {
    generation += 1;
    const operation = pending;
    pending = undefined;
    const changed = assignState({ status: scope ? "idle" : "unavailable" });
    if (operation) {
      operation.cancellation = failure(code);
      operation.cancel(operation.cancellation);
      operation.controller.abort();
    }
    if (changed) notify();
  }

  async function run<Result extends ZerozkWalletOpenResult | ZerozkWalletSignResult>(
    busyState: ZerozkWalletState,
    action: (signal: AbortSignal) => Promise<Result>,
    normalize: (result: Result) => Result,
  ): Promise<Result | ZerozkWalletFailure> {
    const operationGeneration = generation;
    const controller = new AbortController();
    let cancel!: PendingOperation["cancel"];
    const cancellation = new Promise<ZerozkWalletFailure>((resolve) => { cancel = resolve; });
    const operation: PendingOperation = { controller, cancel };
    pending = operation;
    publish(busyState);

    if (operation.cancellation) return operation.cancellation;
    const task = (async () => {
      try {
        return normalize(await action(controller.signal));
      } catch {
        return failure("failed");
      }
    })();
    const result = await Promise.race([task, cancellation]);
    if (pending !== operation) return operation.cancellation ?? failure("context-changed");
    pending = undefined;

    if (result.status === "ready" || result.status === "signed") {
      publish({ status: "ready", address: result.address });
    } else if (busyState.status === "signing" && result.code !== "context-changed" && result.code !== "unavailable") {
      publish({ status: "ready", address: busyState.address });
    } else {
      publish({ status: "idle" });
    }
    return generation === operationGeneration ? result : failure("context-changed");
  }

  const sdk: ZerozkWalletSdk = Object.freeze<ZerozkWalletSdk>({
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async open() {
      if (!scope) return failure("unavailable");
      if (pending) return failure("busy");
      const activeScope = scope;
      return run({ status: "opening" }, (signal) => runOpen({ scope: activeScope, signal }), projectZerozkOpenResult);
    },
    async sign() {
      if (!scope) return failure("unavailable");
      if (pending) return failure("busy");
      if (state.status !== "ready") return failure("not-ready");
      const activeScope = scope;
      const { address } = state;
      return run({ status: "signing", address }, (signal) => runSign({ scope: activeScope, address, signal }), (result) => projectZerozkSignResult(result, address));
    },
    close() { clear("cancelled"); },
  });

  return Object.freeze({
    sdk,
    updateScope(nextScope: ZerozkWalletHostScope | null) {
      const next = normalizeScope(nextScope);
      if (scope?.account === next?.account && scope?.chainId === next?.chainId && scope?.contextId === next?.contextId) return;
      scope = next;
      clear("context-changed");
    },
  });
}
