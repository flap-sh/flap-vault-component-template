import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node's type-stripping runner requires the source extension.
import { createLocalVaultProofRequester, readLocalVaultProofResult, type LocalVaultProofKind, type LocalVaultProofResult } from "./localVaultProof.ts";

const proofBytes = `0x${"ab".repeat(512)}` as const;

function makeProof(kind: LocalVaultProofKind): LocalVaultProofResult {
  return {
    root: "1",
    nullifier: "2",
    proofBytes,
    publicSignals: ["1", "2", "3", "4", kind === "shield" ? "0" : "1"],
  };
}

test("returns a copy containing only public fields and checks the operation mode", () => {
  const result = { ...makeProof("shield"), extra: { sample: "must not be copied" } };
  const publicResult = readLocalVaultProofResult(result, "shield");
  assert.deepEqual(publicResult, makeProof("shield"));
  assert.notEqual(publicResult?.publicSignals, result.publicSignals);
  assert.equal(readLocalVaultProofResult(result, "exit"), null);
});

test("rejects malformed proof bytes, conflicting public signals and non-canonical field strings", () => {
  const proof = makeProof("exit");
  const invalidResults = [
    { ...proof, proofBytes: "0x1234" },
    { ...proof, proofBytes: `0x${"xx".repeat(512)}` },
    { ...proof, proofBytes: proofBytes + "\n" },
    { ...proof, root: "01" },
    { ...proof, root: "1\n", publicSignals: ["1\n", "2", "3", "4", "1"] },
    { ...proof, publicSignals: ["9", "2", "3", "4", "1"] },
    { ...proof, publicSignals: ["1", "2", "3", "4", "1", "5"] },
    { ...proof, publicSignals: ["1", "2", (1n << 248n).toString(), "4", "1"] },
    { ...proof, nullifier: "0", publicSignals: ["1", "0", "3", "4", "1"] },
    { ...proof, root: (1n << 255n).toString(), publicSignals: [(1n << 255n).toString(), "2", "3", "4", "1"] },
    { ...proof, publicSignals: ["1", "2", 3, "4", "1"] },
  ];
  for (const result of invalidResults) {
    assert.equal(readLocalVaultProofResult(result, "exit"), null);
  }
});

test("exposes the requester only with a host adapter and forwards only valid operation kinds", async () => {
  assert.equal(createLocalVaultProofRequester(undefined), undefined);
  const received: unknown[][] = [];
  const request = createLocalVaultProofRequester(async (...args) => {
    received.push(args);
    return { ...makeProof(args[0]), extra: true };
  });
  assert.ok(request);
  await assert.rejects(request("unknown" as LocalVaultProofKind), /local-vault-proof\/invalid-kind/);
  const response = await Reflect.apply(request, undefined, ["exit", { sample: "not forwarded" }]);
  assert.deepEqual(response, makeProof("exit"));
  assert.deepEqual(received, [["exit"]]);
});

test("rejects malformed host results and keeps host errors out of component output", async () => {
  const invalidResponse = createLocalVaultProofRequester(async () => makeProof("shield"));
  assert.ok(invalidResponse);
  await assert.rejects(invalidResponse("exit"), /local-vault-proof\/invalid-result/);

  const failingRequest = createLocalVaultProofRequester(async () => {
    throw new Error("private diagnostic");
  });
  assert.ok(failingRequest);
  await assert.rejects(failingRequest("shield"), { message: "local-vault-proof/request-failed" });
});

test("rejects a captured preview requester after its host approval is revoked", async () => {
  let active = true;
  let requests = 0;
  const request = createLocalVaultProofRequester(async (kind) => {
    requests++;
    active = false;
    return makeProof(kind);
  }, () => active);
  assert.ok(request);

  await assert.rejects(request("exit"), { message: "local-vault-proof/stale-preview" });
  await assert.rejects(request("exit"), { message: "local-vault-proof/stale-preview" });
  assert.equal(requests, 1);
});
