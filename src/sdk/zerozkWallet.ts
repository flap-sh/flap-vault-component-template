/** Version of the experimental, host-gated 0zk wallet API. */
export const ZEROZK_WALLET_VERSION = 1;

export type ZerozkAddress = `0zk1${string}`;

export type ZerozkWalletState =
  | Readonly<{ status: "unavailable" | "idle" | "opening" }>
  | Readonly<{ status: "ready" | "signing"; address: ZerozkAddress }>;

export type ZerozkWalletErrorCode =
  | "cancelled"
  | "context-changed"
  | "unavailable"
  | "busy"
  | "not-ready"
  | "failed";

export type ZerozkWalletFailure = Readonly<{ status: "error"; code: ZerozkWalletErrorCode }>;
export type ZerozkWalletOpenResult =
  | Readonly<{ status: "ready"; address: ZerozkAddress }>
  | ZerozkWalletFailure;
export type ZerozkWalletSignResult =
  | Readonly<{ status: "signed"; address: ZerozkAddress }>
  | ZerozkWalletFailure;

export interface ZerozkWalletSdk {
  getState(): ZerozkWalletState;
  subscribe(listener: () => void): () => void;
  /** Requests a new wallet session and resolves with its public address. */
  open(): Promise<ZerozkWalletOpenResult>;
  /** Requests the host's fixed ownership check for the opened 0zk wallet. */
  sign(): Promise<ZerozkWalletSignResult>;
  /** Cancels the pending operation and clears the current session. */
  close(): void;
}
