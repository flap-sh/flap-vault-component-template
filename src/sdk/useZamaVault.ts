import { useEffect, useMemo, useRef, type RefObject } from "react";
import { resolveManifestBinding } from "./taxInfo";
import type { Address, FlapVaultSdk, VaultManifest, VaultRuntimeContext } from "./types";
import { isZamaVault } from "./zamaContext";
import { createZamaEncryptor, type ZamaEncrypt } from "./zamaEncryption";
import { createZamaPublicDecryptor, type ZamaPublicDecrypt } from "./zamaPublic";

export interface ZamaVaultAdapter {
  /** Older hosts explicitly selected the connected wallet. It is now the default. */
  mode?: "wallet";
  encrypt?: ZamaEncrypt;
  decryptPublicValues?: ZamaPublicDecrypt;
}

interface ZamaVaultOptions {
  adapter?: ZamaVaultAdapter;
  context: VaultRuntimeContext;
  manifest: VaultManifest;
  sender?: Address;
  walletRuntime: RefObject<{ assertWallet(expected: Address): Promise<Address> } | undefined>;
}

export function useZamaVault({ adapter, context, manifest, sender, walletRuntime }: ZamaVaultOptions) {
  const { chainId, vaultAddress } = context;
  const enabled = Boolean(adapter && (adapter.mode === undefined || adapter.mode === "wallet")
    && !manifest.mode && isZamaVault(chainId, vaultAddress) && resolveManifestBinding(manifest, context));
  const encrypt = enabled ? adapter?.encrypt : undefined;
  const decrypt = enabled ? adapter?.decryptPublicValues : undefined;
  const current = useRef<Pick<FlapVaultSdk, "encryptUint64" | "decryptPublicValues">>({});

  const encryptUint64 = useMemo(() => {
    if (!encrypt || !sender) return;
    const method = createZamaEncryptor({
      chainId,
      vaultAddress,
      isCurrent: () => current.current.encryptUint64 === method,
      getSender: async () => {
        if (!walletRuntime.current) throw new Error("zama/wallet-unavailable");
        return walletRuntime.current.assertWallet(sender);
      },
      encrypt,
    });
    return method;
  }, [chainId, encrypt, sender, vaultAddress, walletRuntime]);

  const decryptPublicValues = useMemo(() => {
    if (!decrypt) return;
    const method = createZamaPublicDecryptor({
      chainId,
      vaultAddress,
      isCurrent: () => current.current.decryptPublicValues === method,
      decrypt,
    });
    return method;
  }, [chainId, decrypt, vaultAddress]);

  useEffect(() => {
    current.current = { encryptUint64, decryptPublicValues };
    return () => { current.current = {}; };
  }, [encryptUint64, decryptPublicValues]);

  return { encryptUint64, decryptPublicValues };
}
