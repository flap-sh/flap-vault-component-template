import type { BinanceTokenMarketSdk } from "./binanceTokenMarketData";
import type { ManifestResolvedContract, ResolvedContractHandle } from "./resolvedContractTypes";
import type { ManifestNftAccountWithdrawal, NftAccountWithdrawalRequest, NftAccountWithdrawalReceipt } from "./nftAccountTypes";
import type { Abi, PublicClient } from "viem";
import type { LocalVaultProofRequester } from "./localVaultProof";
import type { LocalVaultActionExecutor, LocalVaultActionKind } from "./localVaultAction";

export type Address = `0x${string}`;

export interface PaymentToken {
  address: Address;
  symbol: string;
  decimals: number;
  isNative?: boolean;
}

export type FeeMode = "creator" | "holder" | "gift" | "unknown";

export type VaultRenderSurface = "standard-taxinfo" | "vault-taxinfo" | "feeinfo" | "unavailable";

export type TokenMarketPhase = "unknown" | "internal-market" | "dex-listed";

export type ActionAvailabilityStage = "internal-market" | "dex-listed" | "both" | "read-only";

export interface FlapTokenInfo {
  exists: boolean;
  isTaxToken: boolean;
  taxRate: number;
  taxRateRaw?: bigint;
  quoteTokenAddress?: Address;
  status: number;
  tokenVersion: number;
}

export interface FlapFeeVaultInfo {
  addr?: Address | null;
  factory?: Address | null;
  riskLevel?: number | null;
  isOfficialVault?: boolean | null;
  isVault?: boolean | null;
  isAIConsumer?: boolean | null;
}

export interface FlapTaxInfo {
  marketBps: number;
  deflationBps: number;
  lpBps: number;
  dividendBps: number;
  feeRate: number;
  buyTaxRate?: number;
  sellTaxRate?: number;
  burntTokenAmount?: bigint;
  totalQuoteSentToDividend?: bigint;
  totalQuoteAddedToLiquidity?: bigint;
  totalTokenAddedToLiquidity?: bigint;
  totalQuoteSentToMarketing?: bigint;
  marketingWallet?: Address;
  dividendToken?: Address;
  quoteToken?: Address;
  minimumShareBalance?: bigint;
  vaultInfo?: FlapFeeVaultInfo | null;
}

export interface FlapVaultPortalInfo {
  found: boolean;
  vault?: Address;
  vaultFactory?: Address;
  description?: string;
  isOfficial?: boolean;
  riskLevel?: number;
}

export interface VaultHostContext {
  tokenInfo?: FlapTokenInfo;
  taxInfo?: FlapTaxInfo | null;
  vaultInfo?: FlapVaultPortalInfo | null;
  feeMode?: FeeMode;
  renderSurface?: VaultRenderSurface;
  vaultType?: string;
  copyScope?: "tax" | "fee";
  isListed?: boolean;
  marketPhase?: TokenMarketPhase;
}

export interface TokenMetadataSnapshot {
  tokenSymbol?: string;
  tokenName?: string;
}

export interface TokenRuntimeSnapshot extends TokenMetadataSnapshot {
  tokenInfo?: FlapTokenInfo | null;
  taxInfo?: FlapTaxInfo | null;
  vaultInfo?: FlapVaultPortalInfo | null;
  host?: VaultHostContext;
  giftVaultFactory?: Address;
  paymentToken?: PaymentToken;
  copyScope: "tax";
  hasTaxVaults: boolean;
  hostReadSupported: boolean;
  hostReadFromChain: boolean;
}

export type HostRuntimeStatus = "full-host" | "onchain" | "unavailable";

export type HostRuntimePolicy = "prefer-full-host" | "require-full-host";

export type HostRuntimeDegradeReason =
  | "invalid-token-address"
  | "unsupported-chain"
  | "chain-read-unavailable"
  | "token-not-found"
  | "token-not-tax"
  | "host-presentation-not-configured"
  | "host-presentation-unavailable"
  | "host-presentation-required";

export type HostRuntimeWarning =
  | "tax-info-unavailable"
  | "payment-token-unavailable"
  | "vault-address-unavailable"
  | "factory-address-unavailable";

export type HostRuntimeDataSource = "host-proxy" | "onchain" | "unavailable";

export interface HostRuntimeSources {
  tokenMetadata: HostRuntimeDataSource;
  taxState: HostRuntimeDataSource;
  vaultState: HostRuntimeDataSource;
  presentation: HostRuntimeDataSource;
}

export interface HostTokenPresentation {
  tokenSymbol?: string;
  tokenName?: string;
  tokenImageUrl?: string;
  tokenDetailHref?: string;
  chainHref?: string;
  extraConfig?: Record<string, unknown>;
}

export interface HostRuntimeAddresses {
  chainId: number;
  tokenAddress: Address;
  factoryAddress?: Address;
  vaultAddress?: Address;
  factoryAddressHint?: Address;
  vaultAddressHint?: Address;
}

export interface HostRuntimePresentationRequest {
  chainId: number;
  tokenAddress: Address;
  factoryAddress?: Address;
  vaultAddress?: Address;
  snapshot: TokenRuntimeSnapshot;
}

export type HostRuntimePresentationFetcher = (request: HostRuntimePresentationRequest) => Promise<HostTokenPresentation | null>;

export interface HostRuntimeInput {
  publicClient: PublicClient;
  chainId: number;
  tokenAddress: Address;
  factoryAddressHint?: Address;
  vaultAddressHint?: Address;
  policy?: HostRuntimePolicy;
  presentationFetcher?: HostRuntimePresentationFetcher;
}

export interface HostRuntimeResult {
  status: HostRuntimeStatus;
  policy: HostRuntimePolicy;
  degradeReason?: HostRuntimeDegradeReason;
  warnings: HostRuntimeWarning[];
  addresses: HostRuntimeAddresses;
  snapshot: TokenRuntimeSnapshot | null;
  host?: VaultHostContext;
  paymentToken?: PaymentToken;
  tokenSymbol?: string;
  tokenName?: string;
  tokenImageUrl?: string;
  tokenDetailHref?: string;
  chainHref?: string;
  presentation?: HostTokenPresentation | null;
  sources: HostRuntimeSources;
}

export interface VaultRuntimeExtraConfig extends Record<string, unknown> {
  previewFixture?: boolean;
  tokenUnavailable?: boolean;
  tokenDetailHref?: string;
  chainHref?: string;
  /** Legacy preview-only fallback. Prefer runtime-level oracleReader provisioning. */
  oracleEndpoints?: Record<string, string>;
  hostRuntimeStatus?: HostRuntimeStatus;
  hostRuntimePolicy?: HostRuntimePolicy;
  hostRuntimeDegradeReason?: HostRuntimeDegradeReason;
  hostRuntimeWarnings?: HostRuntimeWarning[];
}

export interface ManifestBindingEntry {
  chainId: number;
  factoryAddress?: Address;
  vaultAddresses?: Address[];
  tokenAddresses?: Address[];
  externalContracts?: ManifestExternalContract[];
  nftAccountWithdrawals?: ManifestNftAccountWithdrawal[];
  resolvedContracts?: ManifestResolvedContract[];
}

export interface ManifestExternalContract {
  address: Address;
  label: string;
}

export type VaultManifestLayout = "fullscreen";
export type VaultManifestMode = "mini-app";
export type VaultManifestCapability = "three-r3f-v1";
export type VaultArtifactSurface = "vault-ui" | "launch-config";
export interface VaultManifestDisplayTitle {
  zh: string;
  en: string;
}

export interface VaultManifest {
  schemaVersion?: 2;
  appModel?: "standalone";
  slug?: string;
  /** Standalone App networks that may request wallet writes. Omitted means read-only. */
  walletChains?: number[];
  walletContracts?: import("./appWalletPolicy.mjs").AppWalletContract[];
  artifactId: string;
  name: string;
  displayTitle?: VaultManifestDisplayTitle;
  match: {
    bindings: ManifestBindingEntry[];
  };
  mode?: VaultManifestMode;
  capabilities?: VaultManifestCapability[];
  /** Requests host-mediated Vault actions for Flap deployment review. */
  localVaultActions?: LocalVaultActionKind[];
  /** Omitted manifests keep the legacy vault-ui-only behavior. */
  surfaces?: VaultArtifactSurface[];
  layout?: VaultManifestLayout;
  endpoints?: EndpointPolicy;
  i18n: string[];
}

export interface VaultLaunchSchemaField {
  name: string;
  fieldType: string;
  description?: string;
  /** On-chain display metadata; values returned by components remain base-unit values. */
  decimals?: number;
}

export interface VaultLaunchSchema {
  fields: VaultLaunchSchemaField[];
  isArray: boolean;
  description?: string;
}

export type VaultLaunchConfigValues = Record<string, unknown> | Record<string, unknown>[];

export interface VaultLaunchConfigSummaryItem {
  label: string;
  value: string;
}

export type VaultLaunchConfigResult =
  | {
      status: "invalid";
      errors?: string[];
    }
  | {
      status: "valid";
      /** Structured values are encoded and validated by the Flap host. */
      values: VaultLaunchConfigValues;
      summary?: VaultLaunchConfigSummaryItem[];
    };

export interface VaultLaunchConfigContext {
  chainId: number;
  factoryAddress: Address;
  locale: string;
  tokenName?: string;
  tokenSymbol?: string;
  schema: VaultLaunchSchema;
}

export interface VaultLaunchConfigComponentProps {
  context: VaultLaunchConfigContext;
  messages: Record<string, string>;
  onChange: (result: VaultLaunchConfigResult) => void;
}

export type EndpointPolicy = string | string[];

export interface VaultRuntimeContext {
  chainId: number;
  factoryAddress: Address;
  tokenAddress: Address;
  vaultAddress: Address;
  userAddress?: Address;
  tokenSymbol?: string;
  tokenName?: string;
  tokenImageUrl?: string;
  explorerBaseUrl?: string;
  paymentToken?: PaymentToken;
  host?: VaultHostContext;
  extraConfig?: VaultRuntimeExtraConfig;
  manifest: VaultManifest;
}

export interface VaultRuntimeContextOverrides extends Partial<Omit<VaultRuntimeContext, "manifest" | "extraConfig">> {
  extraConfig?: VaultRuntimeExtraConfig;
  previewWallet?: {
    address?: Address;
    chainId?: number;
    isConnected?: boolean;
    canSwitchChain?: boolean;
  };
}

export interface OracleProvision {
  endpoint: string;
  allowedParams?: string[];
  fixedParams?: Record<string, string>;
}

export type RuntimeOracleRegistry = Record<string, OracleProvision | string>;

export interface OracleReadRequest {
  oracleId: string;
  params?: Record<string, string>;
  context: VaultRuntimeContext;
}

export type OracleReader = <T = unknown>(request: OracleReadRequest) => Promise<T>;

export type NftMetadataSource = "data-json" | "ipfs" | "https";

export interface NftMetadataAttribute {
  trait_type?: string;
  display_type?: string;
  value: string | number | boolean | null;
}

export interface NftMetadataSnapshot {
  tokenUri: string;
  source: NftMetadataSource;
  name?: string;
  description?: string;
  attributes?: NftMetadataAttribute[];
  imageDataUrl: string;
  imageMediaType: string;
}

export interface NftMetadataReadRequest {
  tokenId: bigint;
}

export interface NftMetadataReaderRequest extends NftMetadataReadRequest {
  chainId: number;
  nftAddress: Address;
  tokenUri: string;
  context: VaultRuntimeContext;
}

export type NftMetadataReader = (request: NftMetadataReaderRequest) => Promise<NftMetadataSnapshot>;

export interface CreateVaultRuntimeContextInput {
  manifest: VaultManifest;
  connectedChainId?: number;
  hostRuntimeResult?: HostRuntimeResult | null;
  runtimeOverrides?: VaultRuntimeContextOverrides;
}

export interface ContractReadRequest {
  /** Advisory label for a permitted raw target, or a genuine SDK-resolved handle without address. */
  contract?: string | ResolvedContractHandle;
  address?: Address;
  abi?: Abi;
  functionName: string;
  args?: unknown[];
  /** Optional call account for view functions that depend on msg.sender. */
  account?: Address;
  /** Optional legacy gas price used as the eth_call transaction context. */
  gasPrice?: bigint;
}

export interface ContractEventRequest {
  /** Optional human-readable label for the target contract. */
  contract?: string;
  address: Address;
  abi: Abi;
  eventName: string;
  args?: Record<string, unknown> | readonly unknown[];
  fromBlock: bigint;
  toBlock?: bigint | "latest";
  strict?: boolean;
}

export interface ContractWriteRequest extends ContractReadRequest {
  value?: bigint;
  /** Optional gas limit. The runtime rejects values above its component safety ceiling. */
  gas?: bigint;
}

export interface SimulateResult {
  request: ContractWriteRequest;
  result?: unknown;
}

export interface TxReceipt {
  hash: Address;
  status: "success" | "reverted";
}

export interface FlapNotify {
  info(message: string): void;
  success(message: string): void;
  warning(message: string): void;
  error(message: string): void;
}

export interface FlapI18n {
  locale: string;
  t(key: string, fallback?: string, params?: Record<string, string | number>): string;
}

export interface FlapWallet {
  address?: Address;
  chainId?: number;
  chainLabel?: string;
  requiredChainId: number;
  requiredChainLabel: string;
  isConnected: boolean;
  isWrongNetwork: boolean;
  canSwitchChain: boolean;
  isSwitchingChain: boolean;
  balance: string;
  connect(): void;
  disconnect(): void;
  switchChain(): Promise<void>;
}

export interface IpfsUploadResult {
  /** CID of the uploaded file itself, not a token metadata document. */
  cid: string;
  uri: `ipfs://${string}`;
  gatewayUrl: string;
}

export interface MediaUploadOptions {
  signal?: AbortSignal;
}

export interface MediaUploadRequest extends MediaUploadOptions {
  kind: "image" | "text";
  file: Blob;
  chainId: number;
}

/** Optional host override for the controlled upload service. */
export type MediaUploader = (request: MediaUploadRequest) => Promise<IpfsUploadResult>;

export interface FlapVaultSdk extends BinanceTokenMarketSdk {
  forChain(chainId: number): import("./flapChainRuntime").FlapChainSdk;
  context: VaultRuntimeContext;
  i18n: FlapI18n;
  notify: FlapNotify;
  wallet: FlapWallet;
  /** Returns the current legacy gas-price suggestion for the runtime chain. */
  getGasPrice(): Promise<bigint>;
  /** Returns the latest block number visible to the runtime chain client. */
  getBlockNumber(): Promise<bigint>;
  /** Reads bounded, provider-friendly contract event ranges. */
  getContractEvents<T = unknown>(request: ContractEventRequest): Promise<T[]>;
  resolveContract(id: string, args: readonly unknown[]): Promise<ResolvedContractHandle>;
  readContract<T = unknown>(request: ContractReadRequest): Promise<T>;
  simulateContract(request: ContractWriteRequest): Promise<SimulateResult>;
  writeContract(request: ContractWriteRequest): Promise<Address>;
  waitForTx(hash: Address): Promise<TxReceipt>;
  /** Reviewed NULL profile only; returns after receipt and balance refresh. */
  withdrawNftAccount(request: NftAccountWithdrawalRequest): Promise<NftAccountWithdrawalReceipt>;
  readOracle<T = unknown>(oracleId: string, params?: Record<string, string>): Promise<T>;
  /** GET JSON under the reviewed FSI /fsi/v1 prefix; path is relative, query values are strings. */
  readFsi<T = unknown>(path: string, params?: Record<string, string>): Promise<T>;
  /** Reads at most 256 KiB of UTF-8 text/JSON from platform-owned IPFS gateways. CID and path may be dynamic. */
  readIpfsText(cid: string, path?: string): Promise<string>;
  readNftMetadata(request: NftMetadataReadRequest): Promise<NftMetadataSnapshot>;
  /** Optional host-owned test-vector prover that returns public proof fields. */
  requestLocalVaultProof?: LocalVaultProofRequester;
  /** Opens a host-confirmed Vault action and returns only its safe public status. */
  executeLocalVaultAction?: LocalVaultActionExecutor;
  /** Uploads PNG/JPEG/GIF/WebP (up to 3 MiB) and returns the file CID. */
  uploadImage(file: Blob, options?: MediaUploadOptions): Promise<IpfsUploadResult>;
  /** Uploads UTF-8 plain text (up to 256 KiB) and returns the file CID. */
  uploadText(text: string, options?: MediaUploadOptions): Promise<IpfsUploadResult>;
  /**
   * Triggers a reload by incrementing `refetchNonce`. Components that want
   * automatic reloads should include `sdk.refetchNonce` in their effect deps.
   * The optional `keys` argument is reserved for future scoped invalidation and
   * is currently advisory only.
   */
  refetch(keys?: string[]): Promise<void>;
  /**
   * Monotonic counter that changes every time `refetch()` is called. Add it to a
   * `useEffect` dependency array to re-run reads after `refetch()`.
   */
  refetchNonce: number;
  openExplorerTx(hash: Address): void;
}

export interface VaultComponentProps {
  sdk?: FlapVaultSdk;
  context?: VaultRuntimeContext;
}
