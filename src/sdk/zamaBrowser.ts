import { createConfig, MemoryStorage, ZamaSDK } from "@zama-fhe/sdk";
import { bscTestnet } from "@zama-fhe/sdk/chains";
import { ViemProvider } from "@zama-fhe/sdk/viem";
import { web } from "@zama-fhe/sdk/web";
import { createPublicClient, http, type Hex } from "viem";
import type { ZamaInput } from "./zamaEncryption";
import { zamaChainId } from "./zamaContext";

const timeout = 180_000;
const publicClient = createPublicClient({ transport: http(bscTestnet.network), ccipRead: false });

function createBrowserSdk() {
  return new ZamaSDK(createConfig({
    chains: [bscTestnet],
    provider: new ViemProvider({ publicClient }),
    storage: new MemoryStorage(),
    telemetry: "off",
    relayers: { [bscTestnet.id]: web({ offloadEncrypt: "auto", timeout }) },
  }));
}

// Reuse public keys and the worker. Each call binds fresh input to its own account and Vault.
let sdk: ReturnType<typeof createBrowserSdk> | undefined;

async function getTestnetSdk() {
  if (bscTestnet.id !== zamaChainId || await publicClient.getChainId() !== zamaChainId) throw new Error("zama/wrong-chain");
  return sdk ??= createBrowserSdk();
}

export async function encryptZamaInput({ sender, vaultAddress, value }: ZamaInput) {
  const client = await getTestnetSdk();
  return client.encrypt({
    contractAddress: vaultAddress,
    userAddress: sender,
    values: [{ type: "euint64", value }],
  }, { timeout });
}

export async function decryptPublicOutputs(handles: readonly Hex[]) {
  const client = await getTestnetSdk();
  return client.decryption.decryptPublicValues([...handles], { proof: true, timeout: 120_000 });
}
