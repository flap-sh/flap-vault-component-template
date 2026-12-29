# Try Zama offer encryption on BSC Testnet

From a clone of [the Vault template](https://github.com/flap-sh/flap-vault-component-template), use Node.js 22.13+ and Yarn Classic. This branch includes the SDK source. You can skip the separate demo ZIP and runtime tarball.

```sh
git fetch origin
git switch --track origin/feat/local-vault-zama-canary
yarn install --frozen-lockfile
yarn dev --hostname 127.0.0.1
```

Open [the sample](http://127.0.0.1:3000/example?localZama=1&lang=en) in a recent Chrome browser. Click **Encrypt sample price** and keep the tab open while the browser downloads public keys and prepares the proof. Allow access to BSC Testnet, Sepolia, the Zama key service and the testnet relayer.

You should see one 32-byte ciphertext handle, a variable-length input proof and unsigned calldata beginning with `0x5e9c414d`. Expand the proof and calldata to inspect them. Each page load uses a random sender and a fixed offer of 12,345 ticks. The sample needs no wallet or funds. Round 2 is closed and lock 165 is historical. **Never submit the sample calldata.**

## Use your own Vault

Open your registered Vault preview at `http://127.0.0.1:3000/<folder>?localZama=1&chainId=97&tokenAddress=<token>&lang=en`. Replace both placeholders and use your actual BSC Testnet token. Check that the resolved Vault is the proxy that accepts the offer. Connect the submitting wallet on chain 97. The special `/example?localZama=1` route always uses the sample address.

Call `useFlapSdk()` in your component and encrypt on a user action. The preview host supplies the current sender and bound Vault. Keep the plaintext out of URLs, logs, storage, analytics and server requests.

```ts
const sdk = useFlapSdk()

async function prepareOffer(totalWei: bigint, quoteTickWei: bigint, capTicks: bigint) {
  if (!sdk.encryptUint64) throw new Error("Check the wallet, chain and Vault binding")
  if (totalWei <= 0n || quoteTickWei <= 0n || totalWei % quoteTickWei !== 0n) {
    throw new Error("Enter a positive whole number of ticks")
  }
  const ticks = totalWei / quoteTickWei
  if (ticks > capTicks) throw new Error("Offer exceeds the current cap")
  const { handle, inputProof } = await sdk.encryptUint64(ticks)
  return { encryptedAsk: handle, inputProof }
}
```

Read the current tick size and cap from the contract. Use the total price for the whole lock. Keep the returned pair together for `registerEncryptedOffer(roundId, lockId, encryptedAsk, inputProof)`. The encryption binds the sender and Vault. Round and lock IDs are separate arguments.

Before submitting, recheck the wallet, chain, Vault, round, lock eligibility, deadline and capacity. Discard stale results. Simulate the call with `sdk.simulateContract`, then use the existing `sdk.writeContract` and `sdk.waitForTx` flow and check the receipt status. Local encoding alone cannot confirm contract acceptance.

## For runtime hosts

The private Canary package exposes `encryptZamaUint64` from `@flapsdk/vault-runtime/zama`. Install with optional dependencies on Node 22.13+ and opt in on the host provider with `zamaEncryption={{ mode: "wallet", encrypt: encryptZamaUint64 }}`. Keep the adapter in the browser host. Vault components only need `@/src/sdk`. This branch is for local testing and does not enable production uploads.
