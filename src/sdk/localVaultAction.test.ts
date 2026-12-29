import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's type-stripping runner requires the source extension.
import { createLocalVaultActionExecutor, resolveLocalVaultActionKinds, type LocalVaultActionApproval, type LocalVaultActionKind, type LocalVaultActionResult } from "./localVaultAction.ts";

const allKinds = ["shield", "exit", "draw", "settle", "claim", "redraw"] as const;
const context = {
  chainId: 56,
  factoryAddress: "0x1000000000000000000000000000000000000001",
  tokenAddress: "0x1000000000000000000000000000000000000002",
  vaultAddress: "0x10000000000000000000000000000000000000c3",
} as const;
const approval: LocalVaultActionApproval = {
  artifactId: "vaultui-approval-fixture",
  ...context,
  vaultAddress: "0x10000000000000000000000000000000000000C3",
  kinds: ["exit", "draw"],
};

test("requires matching host approval and an explicit artifact declaration", () => {
  const manifest = { artifactId: approval.artifactId, localVaultActions: ["exit", "shield"] as LocalVaultActionKind[] };
  assert.deepEqual(resolveLocalVaultActionKinds(manifest, context), []);
  assert.deepEqual(resolveLocalVaultActionKinds({ artifactId: approval.artifactId }, context, approval), []);
  assert.deepEqual(resolveLocalVaultActionKinds({ ...manifest, mode: "mini-app" }, context, approval), []);
  assert.deepEqual(resolveLocalVaultActionKinds({ ...manifest, artifactId: "different-artifact" }, context, approval), []);
  for (const binding of [
    { chainId: 97 },
    { factoryAddress: context.vaultAddress },
    { tokenAddress: context.factoryAddress },
    { vaultAddress: context.tokenAddress },
  ]) {
    assert.deepEqual(resolveLocalVaultActionKinds(manifest, { ...context, ...binding }, approval), []);
  }
  assert.deepEqual(resolveLocalVaultActionKinds(manifest, context, approval), ["exit"]);
});

test("requires a separate declaration and host approval for redraw", async () => {
  const drawManifest = { artifactId: approval.artifactId, localVaultActions: ["draw"] as LocalVaultActionKind[] };
  const redrawManifest = { ...drawManifest, localVaultActions: [...drawManifest.localVaultActions, "redraw"] as LocalVaultActionKind[] };
  const redrawApproval = { ...approval, kinds: ["draw", "redraw"] as const };
  assert.deepEqual(resolveLocalVaultActionKinds(drawManifest, context, redrawApproval), ["draw"]);
  assert.deepEqual(resolveLocalVaultActionKinds(redrawManifest, context, approval), ["draw"]);
  assert.deepEqual(resolveLocalVaultActionKinds(redrawManifest, context, redrawApproval), ["draw", "redraw"]);

  const received: LocalVaultActionKind[] = [];
  const run = createLocalVaultActionExecutor(async (kind) => {
    received.push(kind);
    return { kind, status: "success" };
  }, resolveLocalVaultActionKinds(redrawManifest, context, approval));
  assert.ok(run);
  assert.deepEqual(await run("redraw"), { kind: "redraw", status: "invalid" });
  assert.deepEqual(await run("draw"), { kind: "draw", status: "success" });
  assert.deepEqual(received, ["draw"]);
});

test("only an injected host can run the action, and it receives only the kind", async () => {
  assert.equal(createLocalVaultActionExecutor(undefined, allKinds), undefined);
  assert.equal(createLocalVaultActionExecutor(async (kind) => ({ kind, status: "success" }), []), undefined);

  const received: unknown[][] = [];
  const run = createLocalVaultActionExecutor(async (...args) => {
    received.push(args);
    return {
      kind: args[0],
      status: "success",
      transactionHash: "host-only",
      amountWei: "100",
      blockNumber: "123",
      receipt: {},
    };
  }, allKinds);
  assert.ok(run);

  for (const args of [
    [], ["refund"], [{ kind: "exit" }], ["exit", { recipient: "component input" }],
    ["settle", { extra: "component input" }], ["claim", { extra: "component input" }],
    ["redraw", { amount: "component input" }],
  ]) {
    await assert.rejects(Reflect.apply(run, undefined, args), { message: "local-vault-action/invalid-kind" });
  }
  for (const kind of allKinds) {
    assert.deepEqual(await run(kind), { kind, status: "success" });
  }
  assert.deepEqual(received, allKinds.map((kind) => [kind]));
});

test("returns an approved safe status without host fields", async () => {
  for (const status of ["success", "submitted", "pending", "unknown", "cancelled", "busy", "stale", "invalid", "reverted"] as const) {
    const run = createLocalVaultActionExecutor(async (kind) => ({
      kind,
      status,
      get transactionHash() { throw new Error("This field must never be read"); },
    }), allKinds);
    assert.ok(run);
    assert.deepEqual(await run("exit"), { kind: "exit", status });
  }
});

test("blocks competing and stale calls without invoking the host again", async () => {
  let current = true;
  let calls = 0;
  let finish: ((result: LocalVaultActionResult) => void) | undefined;
  const run = createLocalVaultActionExecutor((kind) => {
    calls++;
    return new Promise((resolve) => { finish = () => resolve({ kind, status: "success" }); });
  }, ["shield", "draw"], () => current);
  assert.ok(run);

  const pending = run("shield");
  assert.deepEqual(await run("claim"), { kind: "claim", status: "invalid" });
  assert.deepEqual(await run("draw"), { kind: "draw", status: "busy" });
  current = false;
  assert.deepEqual(await run("shield"), { kind: "shield", status: "stale" });
  assert.ok(finish);
  finish({ kind: "shield", status: "success" });
  assert.deepEqual(await pending, { kind: "shield", status: "unknown" });
  assert.equal(calls, 1);
});

test("keeps uncertain outcomes non-retryable when the host fails", async () => {
  const invalidResult = Object.defineProperty({ kind: "shield" }, "status", {
    get() { throw new Error("host-only diagnostic"); },
  });
  for (const getResult of [
    () => undefined,
    () => ({ kind: "exit", status: "success" }),
    () => ({ kind: "shield", status: "host-only diagnostic" }),
    () => invalidResult,
    () => { throw new Error("host-only diagnostic"); },
  ]) {
    const run = createLocalVaultActionExecutor(async () => getResult() as LocalVaultActionResult, allKinds);
    assert.ok(run);
    assert.deepEqual(await run("shield"), { kind: "shield", status: "unknown" });
  }
});
