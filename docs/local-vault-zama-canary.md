# Try Zama offer encryption and public settlement on BSC Testnet

From a clone of [the Vault template](https://github.com/flap-sh/flap-vault-component-template), use Node.js 22.13+ and Yarn Classic. This branch includes the SDK source. You can skip the separate demo ZIP and runtime tarball.

```sh
git fetch origin
git switch --track origin/feat/local-vault-zama-canary
yarn install --frozen-lockfile
yarn dev --hostname 127.0.0.1
```

If you already have the branch, switch to it and run `git pull --ff-only origin feat/local-vault-zama-canary` before starting the dev server.

Open [the sample](http://127.0.0.1:3000/example?localZama=1&lang=en) in a recent Chrome browser. The two demos work independently. Allow access to BSC Testnet, Sepolia, the Zama key service and the testnet relayer.

**Get settlement proof** requests the public results of [a completed auction](https://testnet.bscscan.com/tx/0x8dfd2b305aead1f9cba7a018927109c9339000edd30561e46dbff0051177fe30). Expect mask `6` (slots 1 and 2 won), payouts `[0, 20337, 19294]` in ticks and a nonempty decryption proof. Expand the details to inspect the four ABI words and unsigned `verifySelection` calldata beginning with `0x8f2d653f`. The zero hides the losing price. This round was [already verified](https://testnet.bscscan.com/tx/0xc9e885afb36c45aea938e1fbb8ff4e1f9f65eb83ff58c22558689ba70265effb). The demo makes no transaction.

**Encrypt sample price** downloads the public keys and prepares a fresh encrypted offer. Keep the tab open while it runs.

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

## Read public settlement results

On a matching BSC Testnet Vault, guests can request the proof without a wallet. Read the computed public handles from the correct auction engine and round. Never send bidders' raw input handles. For this auction, the winning mask comes first, followed by one payout per slot in the original order.

```ts
if (!sdk.decryptPublicValues) throw new Error("Public settlement unavailable")
const { clearValues, abiEncodedClearValues, decryptionProof } =
  await sdk.decryptPublicValues([maskHandle, ...payoutHandles])
const mask = clearValues[maskHandle]
const payouts = payoutHandles.map(handle => clearValues[handle])
```

Keep the handles together in a single request. The proof covers exactly that sequence. Read values by handle, preserve integer precision and keep all zero payouts. The SDK returns flat ABI words in `abiEncodedClearValues`. The Vault call takes `verifySelection(roundId, mask, payouts, decryptionProof)` with a dynamic payout array. See [the typed example](../src/shell/localZamaSettlement.ts) for value checks and encoding. The offer's `inputProof` belongs to a different action.

For a live round, recheck the chain, Vault, engine, round status, handles and deadline before submitting. Only the contract can confirm settlement.

## For runtime hosts

Install the private Canary package with optional dependencies on Node 22.13+. Import `encryptZamaUint64` and `decryptZamaPublicValues` from `@flapsdk/vault-runtime/zama` in the browser host. Pass `zamaEncryption={{ mode: "wallet", encrypt: encryptZamaUint64, decryptPublicValues: decryptZamaPublicValues }}` to the host provider. Omitting the new adapter keeps the existing encryption-only behavior. Vault components only need `@/src/sdk`. This branch is for local testing and does not enable production uploads.
