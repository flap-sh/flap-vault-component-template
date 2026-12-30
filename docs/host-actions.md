# Host-approved actions

An ordinary Vault UI can request an action that Flap handles in the host. The SDK accepts a reviewed action ID and exposes the result as `{ id, status }`.

## Declare and call an action

Add the action IDs the component uses to its manifest. Each ID has two segments separated by a dot. Each segment starts with a lowercase letter, uses lowercase letters, digits or hyphens, and has at most 32 characters. A declaration contains between 1 and 32 unique IDs. This field is available to ordinary Vault UI only.

```json
{
  "hostActions": ["rewards.claim", "rewards.renew"]
}
```

Call the optional SDK method from a user interaction:

```tsx
const { executeHostAction } = useFlapSdk();

async function claimReward() {
  const result = await executeHostAction?.("rewards.claim");
  return result?.status;
}
```

Show an unavailable state when the host does not offer the method. For `submitted`, `pending`, or `unknown`, use the host's display to follow the original request.

## Host integration

The manifest lists actions for review. The Flap host separately supplies `hostActionApproval` with the approved `actionIds`, artifact, chain, token, Vault, and any factory binding. The provider requires the active deployment from the host's runtime context or resolved addresses. Omit the factory address for a deployment with no factory. Only actions present in both lists and approved for the active deployment are available.

The host supplies the `executeHostAction` handler and owns action details, wallet approval, and transaction receipts. For workflows that need proofs or encrypted backups, use the host's trusted UI to collect and verify them. The component passes a single action ID and receives its status.

Build a private test package with `yarn runtime:pack:canary` when verifying a new runtime in a host checkout. This tests the integration against a selected commit.
