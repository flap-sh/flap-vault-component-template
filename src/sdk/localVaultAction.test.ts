import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's type-stripping runner requires the source extension.
import { createLocalVaultActionExecutor, type LocalVaultActionKind, type LocalVaultActionResult } from "./localVaultAction.ts";

function receipt(kind: LocalVaultActionKind): LocalVaultActionResult {
  return {
    kind,
    transactionHash: `0x${"ab".repeat(32)}`,
    amountWei: kind === "draw" ? "0" : "1000000000000000000",
    blockNumber: "123456",
    status: "success",
  };
}

test("only an injected host can run the action, and it receives only the kind", async () => {
  assert.equal(createLocalVaultActionExecutor(undefined), undefined);

  const received: unknown[][] = [];
  const run = createLocalVaultActionExecutor(async (...args) => {
    received.push(args);
    return { ...receipt(args[0]), extra: "host-only" };
  });
  assert.ok(run);

  for (const args of [
    [], ["refund"], [{ kind: "exit" }], ["exit", { extra: "component input" }],
    ["settle", { extra: "component input" }], ["claim", { extra: "component input" }],
  ]) {
    await assert.rejects(Reflect.apply(run, undefined, args), { message: "local-vault-action/invalid-kind" });
  }
  assert.deepEqual(await run("shield"), receipt("shield"));
  assert.deepEqual(await run("exit"), receipt("exit"));
  assert.deepEqual(await run("draw"), receipt("draw"));
  assert.deepEqual(await run("settle"), receipt("settle"));
  assert.deepEqual(await run("claim"), receipt("claim"));
  assert.deepEqual(received, [["shield"], ["exit"], ["draw"], ["settle"], ["claim"]]);
});

test("accepts a draw receipt without a payout and requires positive settlement and claim amounts", async () => {
  const draw = createLocalVaultActionExecutor(async () => receipt("draw"));
  assert.ok(draw);
  assert.deepEqual(await draw("draw"), receipt("draw"));
  for (const kind of ["settle", "claim"] as const) {
    const run = createLocalVaultActionExecutor(async () => ({ ...receipt(kind), amountWei: "0" }));
    assert.ok(run);
    await assert.rejects(run(kind), { message: "local-vault-action/invalid-result" });
  }
});

test("returns only a matching, canonical, successful public receipt", async () => {
  const result = receipt("shield");
  const invalidResults = [
    { kind: "exit" },
    { transactionHash: "0x1234" },
    { transactionHash: `0x${"xy".repeat(32)}` },
    { transactionHash: result.transactionHash + "\n" },
    { amountWei: "0" },
    { amountWei: "01" },
    { amountWei: 1n },
    { amountWei: "1\n" },
    { amountWei: (1n << 256n).toString() },
    { blockNumber: "" },
    { blockNumber: "-1" },
    { blockNumber: 123456 },
    { blockNumber: "0123456" },
    { status: "reverted" },
  ];
  for (const fields of invalidResults) {
    const run = createLocalVaultActionExecutor(async () => ({ ...result, ...fields }) as LocalVaultActionResult);
    assert.ok(run);
    await assert.rejects(run("shield"), { message: "local-vault-action/invalid-result" });
  }
  const run = createLocalVaultActionExecutor(async () => ({ ...result, blockNumber: "0" }));
  assert.ok(run);
  assert.deepEqual(await run("shield"), { ...result, blockNumber: "0" });
});

test("projections sanitize failures during execution and while reading host output", async () => {
  const failingHost = createLocalVaultActionExecutor(async () => {
    throw new Error("host-only diagnostic");
  });
  const failingResult = createLocalVaultActionExecutor(async () => Object.defineProperty(receipt("shield"), "amountWei", {
    get() { throw new Error("host-only diagnostic"); },
  }));
  for (const run of [failingHost, failingResult]) {
    assert.ok(run);
    await assert.rejects(run("shield"), { message: "local-vault-action/execution-failed" });
  }
});
