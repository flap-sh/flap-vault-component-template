# Vault encryption and public decryption

Vault components can encrypt a single unsigned 64-bit value and read outputs that a contract has authorized for public decryption. The current Canary provides these operations through Zama on BSC Testnet (chain 97).

To run the local demo, see the [Milla example and setup instructions](../examples/milla-zama/README.md).

## Use the SDK in a Vault component

Call either method from an event handler after checking that the host enabled it.

```ts
import type { Hex } from "viem"
import { useFlapSdk } from "@/src/sdk"

// Inside your Vault component
const sdk = useFlapSdk()

async function encryptValue(value: bigint) {
  if (!sdk.encryptUint64) throw new Error("Connect a wallet on the bound Vault's network")
  return sdk.encryptUint64(value)
}

async function readPublicOutputs(handles: readonly Hex[]) {
  if (!sdk.decryptPublicValues) throw new Error("Public decryption unavailable")
  return sdk.decryptPublicValues(handles)
}
```

- `encryptUint64(value)` returns a ciphertext handle and an input proof bound to the connected sender and Vault. The component chooses the input value and constructs any subsequent contract call.
- `decryptPublicValues(handles)` also works for guests. Supply computed, publicly decryptable handles in the order the contract expects. The result contains clear values keyed by handle, ABI-encoded values in request order, and a decryption proof. The contract defines the meaning of each output.

## Enable the adapter in a browser host

Install the Canary runtime with optional dependencies using Node 22.13 or later. Configure the provider for a bound BSC Testnet Vault. The component imports only the public SDK.

```tsx
import { encryptZamaUint64, decryptZamaPublicValues } from "@flapsdk/vault-runtime/zama"

<VaultRuntimeProvider
  {...providerProps}
  zamaEncryption={{ encrypt: encryptZamaUint64, decryptPublicValues: decryptZamaPublicValues }}
>
  {children}
</VaultRuntimeProvider>
```

Pass either adapter on its own to expose only that operation. Existing configurations with `mode: "wallet"` remain compatible. The sample address, contract ABI and application-specific formatting live in the [example](../examples/milla-zama/).
