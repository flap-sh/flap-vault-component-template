import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node type-stripping runner needs the source extension.
import { createZerozkWalletHost } from "./zerozkWalletHost.ts";
import type { ZerozkWalletHostActions, ZerozkWalletHostScope } from "./zerozkWalletHost";
import type { ZerozkAddress, ZerozkWalletOpenResult, ZerozkWalletSignResult } from "./zerozkWallet";

const firstScope: ZerozkWalletHostScope = {
  account: "0x0000000000000000000000000000000000000001",
  chainId: 1,
  contextId: "reviewed-example",
};
const secondScope: ZerozkWalletHostScope = {
  ...firstScope,
  account: "0x0000000000000000000000000000000000000002",
};
const firstAddress: ZerozkAddress = `0zk1${"q".repeat(123)}`;
const secondAddress: ZerozkAddress = `0zk1${"p".repeat(123)}`;
const ready = (address = firstAddress) => ({ status: "ready", address } as const);
const signed = (address = firstAddress) => ({ status: "signed", address } as const);

function deferred<Result>() {
  let resolve!: (value: Result) => void;
  const task = new Promise<Result>((complete) => { resolve = complete; });
  return { task, resolve };
}

function fixture(overrides: Partial<ZerozkWalletHostActions> = {}) {
  return createZerozkWalletHost({
    open: async () => ready(),
    sign: async ({ address }) => signed(address),
    ...overrides,
  });
}

test("withholds access without the trusted scope and signs only an open address", async () => {
  const host = fixture({ sign: async ({ scope, address }) => {
    assert.deepEqual(scope, firstScope);
    assert.equal(address, firstAddress);
    return signed();
  } });
  assert.deepEqual(Object.keys(host.sdk).sort(), ["close", "getState", "open", "sign", "subscribe"]);
  assert.deepEqual(host.sdk.getState(), { status: "unavailable" });
  assert.deepEqual(await host.sdk.open(), { status: "error", code: "unavailable" });
  host.updateScope(firstScope);
  assert.deepEqual(await host.sdk.sign(), { status: "error", code: "not-ready" });
  assert.deepEqual(await host.sdk.open(), ready());
  assert.deepEqual(await host.sdk.sign(), signed());
  host.sdk.close();
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
  host.updateScope(null);
  assert.deepEqual(host.sdk.getState(), { status: "unavailable" });
});

test("shares immutable, stable snapshots and ignores an equivalent scope update", async () => {
  const host = fixture();
  const snapshots: string[] = [];
  const unsubscribe = host.sdk.subscribe(() => snapshots.push(host.sdk.getState().status));
  host.updateScope(firstScope);
  await host.sdk.open();
  const readyState = host.sdk.getState();
  assert.ok(Object.isFrozen(readyState));
  host.updateScope({ ...firstScope });
  assert.equal(host.sdk.getState(), readyState);
  await host.sdk.sign();
  assert.deepEqual(snapshots, ["idle", "opening", "ready", "signing", "ready"]);
  unsubscribe();
  host.sdk.close();
  assert.equal(snapshots.length, 5);
});

test("aborts and settles obsolete opens immediately, even after switching back", async () => {
  const first = deferred<ZerozkWalletOpenResult>();
  let originalSignal: AbortSignal | undefined;
  const host = fixture({
    open: ({ scope, signal }) => {
      if (scope.account !== firstScope.account) return Promise.resolve(ready(secondAddress));
      originalSignal = signal;
      return first.task;
    },
  });
  host.updateScope(firstScope);
  const obsolete = host.sdk.open();
  assert.deepEqual(host.sdk.getState(), { status: "opening" });
  assert.deepEqual(await host.sdk.open(), { status: "error", code: "busy" });
  host.updateScope(secondScope);
  assert.equal(originalSignal?.aborted, true);
  assert.deepEqual(await obsolete, { status: "error", code: "context-changed" });
  assert.deepEqual(await host.sdk.open(), ready(secondAddress));
  host.updateScope(firstScope);
  first.resolve(ready());
  await first.task;
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
});

test("clears the session for chain, artifact and connection changes", async () => {
  const host = fixture();
  host.updateScope(firstScope);
  await host.sdk.open();
  host.updateScope({ ...firstScope, chainId: 97 });
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
  await host.sdk.open();
  host.updateScope({ ...firstScope, chainId: 97, contextId: "another-approved-context" });
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
  await host.sdk.open();
  host.updateScope(null);
  assert.deepEqual(host.sdk.getState(), { status: "unavailable" });
});

test("preserves a still-current address when signature approval is rejected", async () => {
  const host = fixture({ sign: async () => ({ status: "error", code: "cancelled" }) });
  host.updateScope(firstScope);
  await host.sdk.open();
  assert.deepEqual(await host.sdk.sign(), { status: "error", code: "cancelled" });
  assert.deepEqual(host.sdk.getState(), ready());
});

test("closing cancels a pending signature and ignores its later result", async () => {
  const approval = deferred<ZerozkWalletSignResult>();
  let signingSignal: AbortSignal | undefined;
  const host = fixture({
    sign: ({ signal }) => { signingSignal = signal; return approval.task; },
  });
  host.updateScope(firstScope);
  await host.sdk.open();
  const pending = host.sdk.sign();
  assert.deepEqual(host.sdk.getState(), { status: "signing", address: firstAddress });
  host.sdk.close();
  assert.equal(signingSignal?.aborted, true);
  assert.deepEqual(await pending, { status: "error", code: "cancelled" });
  approval.resolve(signed());
  await approval.task;
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
});

test("sanitizes successful and failed replies and disallows signing another address", async () => {
  const host = fixture({
    open: async () => ({ ...ready(), extra: "not part of the public result" }),
    sign: async () => signed(secondAddress),
  });
  host.updateScope(firstScope);
  assert.deepEqual(await host.sdk.open(), ready());
  assert.deepEqual(await host.sdk.sign(), { status: "error", code: "failed" });
  assert.deepEqual(host.sdk.getState(), ready());

  const failingHost = fixture({ open: async () => { throw new Error("internal detail"); } });
  failingHost.updateScope(firstScope);
  assert.deepEqual(await failingHost.sdk.open(), { status: "error", code: "failed" });
  assert.deepEqual(failingHost.sdk.getState(), { status: "idle" });
});

test("rejection during opening leaves the component without an address", async () => {
  const host = fixture({ open: async () => ({ status: "error", code: "cancelled" }) });
  host.updateScope(firstScope);
  assert.deepEqual(await host.sdk.open(), { status: "error", code: "cancelled" });
  assert.deepEqual(host.sdk.getState(), { status: "idle" });
});
