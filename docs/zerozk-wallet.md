# Experimental 0zk wallet SDK

Vault UI can ask the Flap host to open a 0zk wallet and receive its public
address. Call the optional `sdk.zerozk` capability from a user action. The
host opts in per reviewed context and supplies its own signing and derivation
implementation. A package declaration grants no signing permission.

```ts
const wallet = sdk.zerozk;
if (!wallet) return;

const opened = await wallet.open();
if (opened.status === "ready") {
  // Display the public address or pass it to an approved recipient field.
  showAddress(opened.address);
}

// On a separate user action, check control of that address.
const signed = await wallet.sign();
if (signed.status === "signed") showVerified(signed.address);
```

| Method | Behavior |
| --- | --- |
| `getState()` and `subscribe(listener)` | Read a snapshot and subscribe to transitions. React components can use `useSyncExternalStore`. Ready and signing snapshots carry the public address. |
| `open()` | Ask the host to open the wallet. On success returns `{ status: "ready", address }`. |
| `sign()` | Ask for the fixed ownership check after opening a wallet. On success returns `{ status: "signed", address }`. This confirmation is for UI; it is not a proof that a third party can verify. |
| `close()` | Cancel a pending request and clear the address. |

Handle `{ status: "error", code }` as part of the interaction. Show a retry
after `cancelled` or `failed`. On `context-changed`, clear local display state
and wait for the user to open again. `unavailable` means the host or a
compatible account is missing, `not-ready` means the wallet must be opened
before signing, and `busy` means an operation is already in progress. Read
the address from the latest state rather than storing a copy that can go
stale when the wallet switches.

## Host integration

Import `createZerozkWalletHost` from `@flapsdk/vault-runtime/host`. Provide
reviewed `open` and `sign` callbacks, bind their settings to the authentic
host context, and pass `controller.sdk` as the optional `zerozkWallet` prop
to `VaultRuntimeProvider`. The callbacks receive an abort signal. Keep the
provider and signing logic under host control. Pass the current account,
network and a host-controlled context identity to `updateScope`. Update it
on account, chain, or artifact changes. Use `updateScope(null)` at disconnect
or teardown.

The capability accepts fixed operations. The artifact receives the public
address and outcome. Keep derivation material, private keys, and the raw
approval and challenge signatures inside the isolated host. An SDK with
`sdkFeatures.zerozkWallet = 1` supports the interface. A host must still
enable the capability for a particular context.

## Run and package the demo

```sh
yarn zerozk:demo
yarn zerozk:demo:pack
yarn runtime:pack:canary
```

The demo runs on `http://127.0.0.1:32218` and opens wallet operations on
`http://localhost:32219`. Use an unfunded account on BNB Smart Chain.
The demo workflow covers connection, real message approval and derivation,
separate ownership signing, cancellation, and account or chain changes.
It uses an independent versioned derivation message. Changing its bytes
changes the derived address.

The runnable ZIP is `dist/zerozk-wallet-demo.zip`. Extract it and run
`node serve.mjs`. The SDK canary tarball goes under `dist/npm` and requires
a clean commit. Both artifacts are for local integration testing. Follow
the standard runtime release and matching consumer rollout for deployed
hosts and Workbench.
