import assert from "node:assert/strict";
import test from "node:test";
import { isHostActionId, isHostActionList, MAX_HOST_ACTIONS } from "./hostActionPolicy.mjs";
// @ts-expect-error Node's type-stripping runner requires the source extension.
import { createHostActionExecutor, resolveHostActionIds, type HostActionApproval, type HostActionId, type HostActionResult } from "./hostAction.ts";

const deposit = "vault.deposit";
const recover = "vault.recover";
const renew = "membership.renew";
const actionIds = [deposit, recover, renew] as const;
const context = {
  chainId: 56,
  factoryAddress: "0x1000000000000000000000000000000000000001",
  tokenAddress: "0x1000000000000000000000000000000000000002",
  vaultAddress: "0x10000000000000000000000000000000000000c3",
} as const;
const approval: HostActionApproval = {
  artifactId: "vaultui-approval-fixture",
  ...context,
  vaultAddress: "0x10000000000000000000000000000000000000C3",
  actionIds: [deposit, recover],
};
const manifest = {
  artifactId: approval.artifactId,
  hostActions: [deposit, renew] satisfies HostActionId[],
};

test("accepts bounded distinct action IDs across namespaces", () => {
  for (const id of actionIds) assert.equal(isHostActionId(id), true);
  for (const id of ["deposit", "Vault.deposit", "vault.deposit.now", "vault.deposit ", "vault.*", "vault.deposit\n"]) {
    assert.equal(isHostActionId(id), false);
  }
  const maximum = Array.from({ length: MAX_HOST_ACTIONS }, (_, index) => `review.item-${index}`);
  assert.equal(isHostActionList(maximum), true);
  for (const list of [[], [deposit, deposit], new Array(1), [...maximum, "review.overflow"], [null], ["vault.*"]]) {
    assert.equal(isHostActionList(list), false);
  }
});

test("requires matching host approval and an explicit declaration", () => {
  assert.deepEqual(resolveHostActionIds(manifest, context), []);
  assert.deepEqual(resolveHostActionIds({ artifactId: approval.artifactId }, context, approval), []);
  assert.deepEqual(resolveHostActionIds({ ...manifest, mode: "mini-app" }, context, approval), []);
  assert.deepEqual(resolveHostActionIds({ ...manifest, artifactId: "different-artifact" }, context, approval), []);
  for (const binding of [
    { chainId: 97 },
    { factoryAddress: context.vaultAddress },
    { tokenAddress: context.factoryAddress },
    { vaultAddress: context.tokenAddress },
  ]) {
    assert.deepEqual(resolveHostActionIds(manifest, { ...context, ...binding }, approval), []);
  }
  assert.deepEqual(resolveHostActionIds({ ...manifest, hostActions: [deposit, deposit] }, context, approval), []);
  assert.deepEqual(resolveHostActionIds(manifest, context, { ...approval, actionIds: [deposit, deposit] }), []);
  assert.deepEqual(resolveHostActionIds(manifest, context, approval), [deposit]);
});

test("allows a missing factory only when the host approval and current binding both omit it", () => {
  const noFactoryContext = { ...context, factoryAddress: undefined };
  const noFactoryApproval = { ...approval, factoryAddress: undefined };
  assert.deepEqual(resolveHostActionIds(manifest, noFactoryContext, noFactoryApproval), [deposit]);
  assert.deepEqual(resolveHostActionIds(manifest, noFactoryContext, approval), []);
  assert.deepEqual(resolveHostActionIds(manifest, context, noFactoryApproval), []);
  const zeroFactory = "0x0000000000000000000000000000000000000000";
  assert.deepEqual(resolveHostActionIds(manifest, { ...context, factoryAddress: zeroFactory }, noFactoryApproval), []);
  assert.deepEqual(resolveHostActionIds(
    manifest, { ...context, factoryAddress: zeroFactory }, { ...approval, factoryAddress: zeroFactory },
  ), []);
});

test("approvals name each action explicitly", async () => {
  const received: HostActionId[] = [];
  const run = createHostActionExecutor(async (id) => {
    received.push(id);
    return { id, status: "success" };
  }, resolveHostActionIds(manifest, context, approval));
  assert.ok(run);
  assert.deepEqual(await run(recover), { id: recover, status: "invalid" });
  assert.deepEqual(await run(renew), { id: renew, status: "invalid" });
  assert.deepEqual(await run(deposit), { id: deposit, status: "success" });
  assert.deepEqual(received, [deposit]);
});

test("the host receives only the approved ID and the result exposes only ID and status", async () => {
  assert.equal(createHostActionExecutor(undefined, actionIds), undefined);
  assert.equal(createHostActionExecutor(async (id) => ({ id, status: "success" }), []), undefined);
  const received: unknown[][] = [];
  const run = createHostActionExecutor(async (...args) => {
    received.push(args);
    return {
      id: args[0],
      status: "success",
      get details() { throw new Error("Host-only fields must never be read"); },
    };
  }, actionIds);
  assert.ok(run);
  for (const args of [[], ["deposit"], [{ id: deposit }], [deposit, { recipient: "component input" }]]) {
    await assert.rejects(Reflect.apply(run, undefined, args), { message: "host-action/invalid-id" });
  }
  for (const id of actionIds) {
    assert.deepEqual(await run(id), { id, status: "success" });
  }
  assert.deepEqual(received, actionIds.map((id) => [id]));
});

test("returns safe status values", async () => {
  for (const status of ["success", "submitted", "pending", "unknown", "cancelled", "busy", "stale", "invalid", "reverted"] as const) {
    const run = createHostActionExecutor(async (id) => ({ id, status }), actionIds);
    assert.ok(run);
    assert.deepEqual(await run(deposit), { id: deposit, status });
  }
});

test("retiring a handle keeps the pending operation busy across handle replacements", async () => {
  let current = true;
  let calls = 0;
  let finish: ((result: HostActionResult) => void) | undefined;
  const flight = { current: false };
  const old = createHostActionExecutor((id) => {
    calls++;
    return new Promise((resolve) => { finish = () => resolve({ id, status: "success" }); });
  }, [deposit], () => current, flight);
  assert.ok(old);

  const running = old(deposit);
  assert.deepEqual(await old(deposit), { id: deposit, status: "busy" });
  current = false;
  assert.deepEqual(await old(deposit), { id: deposit, status: "stale" });
  const replacement = createHostActionExecutor(async (id) => {
    calls++;
    return { id, status: "success" };
  }, actionIds, () => true, flight);
  assert.ok(replacement);
  assert.deepEqual(await replacement(renew), { id: renew, status: "busy" });
  assert.ok(finish);
  finish({ id: deposit, status: "success" });
  assert.deepEqual(await running, { id: deposit, status: "unknown" });
  assert.equal(calls, 1);
  assert.deepEqual(await replacement(renew), { id: renew, status: "success" });
  assert.equal(calls, 2);
});

test("keeps uncertain outcomes unknown when the host fails", async () => {
  const invalidResult = Object.defineProperty({ id: deposit }, "status", {
    get() { throw new Error("host-only diagnostic"); },
  });
  for (const getResult of [
    () => undefined,
    () => ({ id: recover, status: "success" }),
    () => ({ id: deposit, status: "host-only diagnostic" }),
    () => invalidResult,
    () => { throw new Error("host-only diagnostic"); },
  ]) {
    const run = createHostActionExecutor(async () => getResult() as HostActionResult, actionIds);
    assert.ok(run);
    assert.deepEqual(await run(deposit), { id: deposit, status: "unknown" });
  }
});
