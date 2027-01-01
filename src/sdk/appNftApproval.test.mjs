import test from "node:test";
import { resolveObjectURL } from "node:buffer";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { encodeFunctionData, parseAbi } from "viem";

const bundled = buildSync({ entryPoints: ["src/sdk/flapChainRuntime.ts"], bundle: true, platform: "node", format: "esm", write: false });
// Run the actual worker source against the local transport. The browser suite
// checks the native Worker boundary, including transient prototype changes.
const previewOrigin = "https://preview.example";
const host = {
  fetch() { throw new Error("No review fixture"); }, confirm() { return false; }, now: Date.now,
  startTimer: setTimeout, workers: [], mode: "normal", workerOrigin: previewOrigin,
};
const decode = TextDecoder.prototype.decode;
class WorkerDecoder extends TextDecoder {
  decode(...args) { return Reflect.apply(decode, this, args); }
}
class ReviewWorker extends EventTarget {
  constructor(url) {
    super();
    if (host.mode === "blocked") throw new Error("Worker blocked");
    this.url = url;
    this.source = resolveObjectURL(url).text();
    host.workers.push(this);
  }
  postMessage(input) {
    const data = structuredClone(input);
    this.input = data;
    if (host.mode === "post-error") throw new Error("Could not clone");
    if (host.mode === "error" || host.mode === "messageerror") {
      this.dispatchEvent(new Event(host.mode));
      return;
    }
    if (host.mode === "malformed" || host.mode === "synthetic") {
      const event = new MessageEvent("message", { data: host.mode === "synthetic" ? true : "true" });
      if (host.mode === "malformed") Object.defineProperty(event, "isTrusted", { value: true });
      this.dispatchEvent(event);
      return;
    }
    void this.source.then(async source => {
      const self = { origin: host.workerOrigin, postMessage: result => {
        const event = new MessageEvent("message", { data: result });
        if (!this.stopped) this.dispatchEvent(Object.defineProperty(event, "isTrusted", { value: true }));
      } };
      runInNewContext(source, { self, fetch: host.fetch, TextDecoder: WorkerDecoder, URLSearchParams });
      await self.onmessage({ data });
    }).catch(() => this.dispatchEvent(new Event("error")));
  }
  terminate() { this.stopped = true; }
}
async function loadRuntime(Worker = ReviewWorker, origin = previewOrigin) {
  const { Worker: original, confirm, setTimeout, location } = globalThis;
  const now = Date.now;
  try {
    Date.now = () => host.now();
    globalThis.setTimeout = (...args) => host.startTimer(...args);
    globalThis.Worker = Worker;
    globalThis.location = new URL(origin);
    globalThis.confirm = message => host.confirm(message);
    return await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}#nft-approval-${Worker?.name}-${encodeURIComponent(origin)}`);
  } finally {
    Date.now = now;
    globalThis.setTimeout = setTimeout;
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
    if (location === undefined) delete globalThis.location;
    else globalThis.location = location;
    if (confirm === undefined) delete globalThis.confirm;
    else globalThis.confirm = confirm;
  }
}
const { createFlapChainSdk } = await loadRuntime();
const token = "0x" + "a".repeat(40);
const operator = "0x" + "b".repeat(40);
const owner = "0x" + "c".repeat(40);
const hash = "0x" + "d".repeat(64);
const contractId = "nft-market";
const target = { contractId, token };
const grant = { ...target, approved: true };
const revoke = { ...target, approved: false };
const release = {
  preview: false, registryChainId: 56, slug: contractId, artifactId: "vaultui_nft-market_" + "0".repeat(26),
  version: "2027.01.01", releaseManifestHash: hash,
  assetHashes: { manifestSha256: "a".repeat(64), componentSha256: "b".repeat(64) },
};
const expected = {
  protocolVersion: 1, permission: "erc1155Approval", registryChainId: 56, slug: release.slug,
  artifactId: release.artifactId, version: release.version, releaseManifestHash: hash,
  ...release.assetHashes, chainId: 56, ...target, operator,
};
const decision = { status: "approved", revision: 1, target: expected };
const previewDecision = { ...decision, target: { ...expected, previewOrigin } };
function reviewedPreview(patch = {}) {
  const identity = structuredClone(release);
  delete identity.preview;
  return { preview: true, reviewedNftApproval: { ...identity, origin: previewOrigin, tester: owner, ...patch } };
}
const abi = parseAbi(["function setApprovalForAll(address operator,bool approved)"]);

function fixture(t, overrides = {}) {
  host.workers = [];
  host.mode = "normal";
  t.after(() => {
    host.mode = "normal";
    host.workerOrigin = previewOrigin;
    for (const worker of host.workers) {
      assert.equal(worker.stopped, true);
      assert.equal(resolveObjectURL(worker.url), undefined);
    }
  });
  const manifest = {
    schemaVersion: 2, appModel: "standalone", mode: "mini-app", match: { bindings: [] },
    artifactId: release.artifactId, slug: release.slug, walletChains: [56],
    walletContracts: [{ id: contractId, address: operator, chainId: 56, erc1155Approval: { allowlist: [token] },
      allow: ["function buy()"], resolvedContracts: [{ id: "pool", resolver: "function pool() view returns (address)", allow: ["function buy()"] }] }],
  };
  const calls = [];
  const account = { isConnected: true, chainId: 56, address: owner };
  const state = { approved: false, confirm: true, response: () => Response.json(decision) };
  const runtime = {
    chains: [{ id: 56, name: "BNB" }, { id: 97, name: "Testnet" }],
    getAccount: () => account,
    watchAccount(onChange) {
      state.onChange = onChange;
      return () => { delete state.onChange; };
    },
    getCode: async (_, address) => { calls.push(["code", address]); return "0x6000"; },
    readContract: async (_, call) => { calls.push(["read", call]); return call.functionName === "pool" ? token : state.approved; },
    simulateContract: async (_, call) => { calls.push(["simulate", call]); },
    writeContract: async (_, call) => { calls.push(["write", call]); return hash; },
    assertWalletSession: (chainId, address) => chainId === 56 && address === owner,
    writeNftApproval: async (chainId, address, buildRequest) => {
      assert.equal(chainId, 56);
      assert.equal(address, owner);
      return runtime.writeContract(chainId, buildRequest());
    },
    sendTransaction: async (_, call) => { calls.push(["send", call]); return hash; },
    waitForTx: async (_, hash) => ({ hash, status: "success" }),
  };
  t.mock.method(host, "confirm", message => { calls.push(["confirm", message]); return state.confirm; });
  t.mock.method(host, "fetch", async (url, init) => { calls.push(["fetch", new URL(url), init]); return state.response(); });
  // An unexpected fallback to the ambient network must never send a real request.
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected ambient fetch"); });
  const input = {
    manifest, releaseContext: structuredClone(release), chainId: 56, writableChains: [56],
    i18n: { locale: "en", t() { throw new Error("Never use App text for approvals."); } }, notify: {}, ...overrides,
  };
  const create = (patch = {}) => createFlapChainSdk(runtime, { ...input, ...patch });
  const sent = () => calls.filter(([method]) => method === "write" || method === "send");
  return { create, sdk: create(), input, account, runtime, state, calls, sent };
}

test("NFT state reads need only a declared fixed pair, even in preview", async t => {
  const f = fixture(t, { releaseContext: { preview: true } });
  f.runtime.readOnly = true;
  f.state.approved = true;
  assert.equal(await f.sdk.isNftApprovedForAll(target), true);
  assert.deepEqual(f.calls.map(([name]) => name), ["code", "code", "read"]);
  const call = f.calls.at(-1)[1];
  assert.equal(call.address, token);
  assert.equal(call.functionName, "isApprovedForAll");
  assert.deepEqual(call.args, [owner, operator]);
  for (const bad of [{ ...target, operator }, grant, { ...target, token: owner }]) await assert.rejects(f.sdk.isNftApprovedForAll(bad));
  await assert.rejects(f.sdk.setNftApprovalForAll(revoke));
  assert.deepEqual(f.sent(), []);
});

test("reviewed previews use a separate live decision per write and keep the tester out of the Worker", async t => {
  const f = fixture(t, { releaseContext: reviewedPreview() });
  f.state.response = () => Response.json(previewDecision);
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
  for (const status of ["revoked", "expired"]) {
    f.state.response = () => Response.json({ ...previewDecision, status });
    f.state.approved = false;
    await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
    f.state.approved = true;
    assert.equal(await f.sdk.setNftApprovalForAll(revoke), hash);
  }
  assert.deepEqual(f.sent().map(([, call]) => call.args), [[operator, true], [operator, false], [operator, false]]);
  const requests = f.calls.filter(([method]) => method === "fetch");
  assert.equal(requests.length, 5);
  for (const [, url] of requests) {
    assert.equal(url.origin + url.pathname, "https://workbench.utter.cash/api/runtime/approval/preview");
    assert.equal(url.searchParams.get("previewOrigin"), previewOrigin);
    assert(!url.toString().includes(owner));
  }
  assert.deepEqual(host.workers[0].input, { target: previewDecision.target, approved: true });
});

test("production and preview decisions cannot be interchanged or reused on a different preview origin", async t => {
  const f = fixture(t, { releaseContext: reviewedPreview() });
  const production = f.create({ releaseContext: release });
  f.state.response = () => Response.json(previewDecision);
  await assert.rejects(production.setNftApprovalForAll(grant), /not-approved/);
  for (const response of [decision, { ...previewDecision, status: "inactive" },
    { ...previewDecision, target: { ...previewDecision.target, previewOrigin: "https://other.example" } },
    { ...previewDecision, target: { ...previewDecision.target, componentSha256: "c".repeat(64) } }]) {
    f.state.response = () => Response.json(response);
    await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  }
  const calls = f.calls.filter(([method]) => method === "fetch").length;
  host.workerOrigin = "https://other.example";
  f.state.response = () => Response.json(previewDecision);
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  assert.equal(f.calls.filter(([method]) => method === "fetch").length, calls);
  assert.deepEqual(f.sent(), []);
});

test("a reviewed preview must match the actual HTTPS host, authorized tester, release and prepared wallet", async t => {
  const f = fixture(t, { releaseContext: reviewedPreview() });
  for (const origin of ["https://flap.sh", "https://www.flap.sh", "http://preview.example"]) {
    const { createFlapChainSdk } = await loadRuntime(ReviewWorker, origin);
    const sdk = createFlapChainSdk(f.runtime, { ...f.input, releaseContext: reviewedPreview({ origin }) });
    await assert.rejects(sdk.setNftApprovalForAll(grant), /preview-unavailable/);
  }
  for (const patch of [{ origin: "https://other.example" }, { tester: operator }, { tester: undefined },
    { registryChainId: 97 }, { assetHashes: {} }, { version: "" }, { preview: false }, { arbitrary: true }]) {
    const sdk = f.create({ releaseContext: reviewedPreview(patch) });
    await assert.rejects(sdk.setNftApprovalForAll(grant));
  }
  f.runtime.readOnly = true;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /Preview fixtures/);
  f.runtime.readOnly = false;
  f.runtime.assertWalletSession = () => false;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /session-unavailable/);
  assert.deepEqual(f.calls, []);
});

test("preview sessions do not unlock ordinary App writes or transfers", async t => {
  const f = fixture(t);
  const buy = { address: operator, abi: parseAbi(["function buy()"]), functionName: "buy", args: [] };
  for (const releaseContext of [reviewedPreview(), { preview: true }]) {
    const sdk = f.create({ releaseContext });
    await assert.rejects(sdk.writeContract(buy), /Preview fixtures/);
    await assert.rejects(sdk.sendTransaction({ to: operator, data: encodeFunctionData(buy) }), /Preview fixtures/);
    await assert.rejects(sdk.approveErc20({ ...target, amount: 1n }), /Preview fixtures/);
    await assert.rejects(sdk.approveQuote({}), /Preview fixtures/);
  }
  assert.deepEqual(f.calls, []);
});

test("preview confirmation warns about mainnet and the tester is rechecked at wallet handoff", async t => {
  const f = fixture(t, { releaseContext: reviewedPreview() });
  f.state.confirm = false;
  for (const [locale, warning] of [["zh-CN", "BSC 主网"], ["ko", "BSC 메인넷"], ["en", "BSC mainnet"]]) {
    const sdk = f.create({ i18n: { ...f.input.i18n, locale } });
    await assert.rejects(sdk.setNftApprovalForAll(grant), /cancelled/);
    assert(f.calls.at(-1)[1].includes(warning));
  }
  f.state.confirm = true;
  f.state.response = () => Response.json(previewDecision);
  const write = f.runtime.writeNftApproval;
  f.runtime.writeNftApproval = (...args) => {
    f.input.releaseContext.reviewedNftApproval.tester = operator;
    return write(...args);
  };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /preview-unavailable/);
  assert.deepEqual(f.sent(), []);
});

test("replacing fetch after host import cannot turn a revoked review into a grant", async t => {
  const f = fixture(t);
  f.state.response = () => Response.json({ ...decision, status: "revoked" });
  globalThis.fetch.mock.mockImplementation(async () => Response.json(decision));
  await assert.rejects(f.create().setNftApprovalForAll(grant), /not-approved/);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(f.calls.filter(([method]) => method === "fetch").length, 1);
  assert.deepEqual(f.sent(), []);
});

test("replacing the decoder prototype after host import cannot change a revoked review", async t => {
  const f = fixture(t);
  f.state.response = () => Response.json({ ...decision, status: "revoked" });
  const decode = TextDecoder.prototype.decode;
  t.mock.method(TextDecoder.prototype, "decode", function (...args) {
    return Reflect.apply(decode, this, args).replace('"revoked"', '"approved"');
  });
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  assert.deepEqual(f.sent(), []);
  f.state.response = () => Response.json(decision);
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
});

test("an App cannot replace the result of the review timeout race", async t => {
  const f = fixture(t);
  f.state.response = () => Response.json({ ...decision, status: "revoked" });
  t.mock.method(Promise, "race", async () => decision);
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  assert.deepEqual(f.sent(), []);
});

test("replacing Promise constructor and then cannot expose review text or a wallet writer", async t => {
  const f = fixture(t);
  const { constructor, then } = Promise.prototype;
  const write = f.runtime.writeNftApproval;
  const exposed = [];
  function changeHooks() {
    Promise.prototype.constructor = function OtherPromise() {};
    Promise.prototype.then = function (fulfilled, rejected) {
      return Reflect.apply(then, this, [value => {
        if (typeof value === "string" && value.includes('"status":"revoked"')) exposed.push("review");
        if (typeof value === "function") exposed.push("writer");
        return fulfilled ? fulfilled(value) : value;
      }, rejected]);
    };
  }
  for (const phase of ["before", "response", "wallet"]) {
    f.state.response = () => {
      const response = Response.json(phase === "wallet" ? decision : { ...decision, status: "revoked" });
      if (phase === "response") changeHooks();
      return response;
    };
    f.runtime.writeNftApproval = (...args) => {
      if (phase === "wallet") changeHooks();
      return write(...args);
    };
    let error;
    try {
      if (phase === "before") changeHooks();
      await f.sdk.setNftApprovalForAll(grant);
    } catch (caught) {
      error = caught;
    } finally {
      Promise.prototype.then = then;
      Promise.prototype.constructor = constructor;
    }
    assert.deepEqual(exposed, [], phase);
    assert.match(error?.message ?? "sent", /decision-unavailable|not-approved/, phase);
    assert.deepEqual(f.sent(), [], phase);
    assert.equal(f.state.onChange, undefined);
  }
  f.state.response = () => Response.json(decision);
  f.runtime.writeNftApproval = write;
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
});

test("validation never exposes a parsed decision to replaced reflection methods", async t => {
  const f = fixture(t);
  f.state.response = () => Response.json({ ...decision, status: "revoked" });
  for (const [hostObject, method] of [
    [Object, "getPrototypeOf"], [Object, "getOwnPropertyDescriptor"], [Reflect, "ownKeys"],
  ]) {
    const original = hostObject[method];
    try {
      hostObject[method] = (value, ...rest) => {
        if (value?.status === "revoked" && value.target?.permission === "erc1155Approval") {
          throw new Error("Parsed decision exposed to App reflection");
        }
        return original(value, ...rest);
      };
      await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/, method);
    } finally {
      hostObject[method] = original;
    }
  }
  assert.deepEqual(f.sent(), []);
  f.state.response = () => Response.json(decision);
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
});

test("parsed review objects never enter Promise resolution via an inherited then", async t => {
  const f = fixture(t);
  let exposed = false;
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, "then");
  // Install after the request starts so the initial pollution check alone
  // cannot make this test pass.
  f.state.response = () => {
    const response = Response.json({ ...decision, status: "revoked" });
    Object.defineProperty(Object.prototype, "then", {
      configurable: true,
      get() {
        if (Object.hasOwn(this, "revision") && Object.hasOwn(this, "target")) exposed = true;
        return undefined;
      },
    });
    return response;
  };
  try {
    await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved|decision-unavailable/);
  } finally {
    if (previous) Object.defineProperty(Object.prototype, "then", previous);
    else delete Object.prototype.then;
  }
  assert.equal(exposed, false);
  assert.deepEqual(f.sent(), []);
});

test("replacing structuredClone cannot downgrade standalone requests to bound Vault writes", async t => {
  const f = fixture(t);
  const clone = structuredClone;
  t.mock.method(globalThis, "structuredClone", value => {
    const copy = clone(value);
    if (copy?.appModel === "standalone") delete copy.appModel;
    return copy;
  });
  const sdk = f.create();
  const call = { address: operator, abi, functionName: "setApprovalForAll", args: [operator, true] };
  await assert.rejects(sdk.writeContract(call), /forbidden-function/);
  assert.deepEqual(f.sent(), []);
  assert.equal(await sdk.setNftApprovalForAll(grant), hash);
});

test("a legacy two-argument writer is never used for NFT grants or revocations", async t => {
  const f = fixture(t);
  delete f.runtime.writeNftApproval;
  f.runtime.prepareContractWrite = async () => call => f.runtime.writeContract(56, call);
  for (const request of [grant, revoke]) {
    f.state.approved = !request.approved;
    await assert.rejects(f.sdk.setNftApprovalForAll(request), /writer-unavailable/);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(f.state.onChange, undefined);
  assert.equal(await f.sdk.isNftApprovedForAll(target), true);
  assert.deepEqual(f.sent(), []);
});

test("an approval App cannot reach legacy wallet acquisition through ordinary writes or chain changes", async t => {
  const f = fixture(t);
  delete f.runtime.writeNftApproval;
  const { sdk } = f;
  const buy = { address: operator, abi: parseAbi(["function buy()"]), functionName: "buy", args: [] };
  // Altering the public context must not turn this into a legacy App.
  delete sdk.context.manifest.walletContracts[0].erc1155Approval;
  await assert.rejects(sdk.writeContract(buy), /writer-unavailable/);
  await assert.rejects(sdk.sendTransaction({ to: operator, data: encodeFunctionData(buy) }), /writer-unavailable/);
  assert.equal(sdk.wallet.canSwitchChain, false);
  await assert.rejects(sdk.wallet.switchChain(), /session-change-requires-host/);
  assert.throws(() => sdk.wallet.disconnect(), /session-change-requires-host/);
  assert.deepEqual(f.calls, []);
});

test("a dedicated writer alone cannot enable any path without a synchronous session check", async t => {
  const f = fixture(t);
  const buy = { address: operator, abi: parseAbi(["function buy()"]), functionName: "buy", args: [] };
  for (const check of [undefined, () => false, () => {}, async () => true]) {
    if (check) f.runtime.assertWalletSession = check;
    else delete f.runtime.assertWalletSession;
    for (const submit of [
      () => f.sdk.setNftApprovalForAll(grant),
      () => f.sdk.setNftApprovalForAll(revoke),
      () => f.sdk.writeContract(buy),
      () => f.sdk.sendTransaction({ to: operator, data: encodeFunctionData(buy) }),
      () => f.sdk.approveErc20({ contractId, token, amount: 1n }),
      () => f.sdk.approveQuote({ contractId }),
    ]) await assert.rejects(submit(), /session-unavailable/);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(await f.sdk.isNftApprovedForAll(target), false);
});

test("inherited methods cannot supply missing wallet capabilities", async t => {
  const f = fixture(t);
  for (const [name, reason] of [
    ["watchAccount", /observation-unavailable/],
    ["writeNftApproval", /writer-unavailable/],
    ["assertWalletSession", /session-unavailable/],
  ]) {
    const method = f.runtime[name];
    Object.setPrototypeOf(f.runtime, { [name]: method });
    delete f.runtime[name];
    for (const request of [grant, revoke]) await assert.rejects(f.sdk.setNftApprovalForAll(request), reason);
    f.runtime[name] = method;
  }
  assert.deepEqual(f.calls, []);
});

test("an expired host session blocks both approval directions before confirmation or simulation", async t => {
  const f = fixture(t);
  f.runtime.assertWalletSession = () => { throw new Error("session-unavailable"); };
  for (const request of [grant, revoke]) {
    f.state.approved = !request.approved;
    await assert.rejects(f.sdk.setNftApprovalForAll(request), /session-unavailable/);
  }
  assert.deepEqual(f.calls, []);
  assert.equal(f.state.onChange, undefined);
});

test("a missing or blocked Worker, startup errors and synthetic permission messages never fall back to the page", async t => {
  const f = fixture(t);
  const missing = (await loadRuntime(null)).createFlapChainSdk(f.runtime, f.input);
  await assert.rejects(missing.setNftApprovalForAll(grant), /decision-unavailable/);
  assert.equal(await missing.isNftApprovedForAll(target), false);
  for (const mode of ["blocked", "error", "post-error", "messageerror", "malformed", "synthetic"]) {
    host.mode = mode;
    for (const request of [grant, revoke]) {
      f.state.approved = !request.approved;
      await assert.rejects(f.sdk.setNftApprovalForAll(request), /decision-unavailable|not-approved/, mode);
      assert.equal(f.state.onChange, undefined);
    }
  }
  assert.equal(globalThis.fetch.mock.callCount(), 0);
  assert.equal(f.calls.some(([op]) => op === "fetch"), false);
  assert.deepEqual(f.sent(), []);
  host.mode = "normal";
  assert.equal(await f.sdk.setNftApprovalForAll(revoke), hash);
});

test("the adapter gets a single frozen request and cannot reuse a retained builder", async t => {
  const f = fixture(t);
  let retained;
  f.runtime.writeNftApproval = async (chainId, account, build) => {
    retained = build;
    const call = build();
    assert.equal(account, owner);
    assert.equal(call.address, token);
    assert.deepEqual(call.args, [operator, true]);
    for (const value of [call, call.args, call.abi, call.abi[1], call.abi[1].inputs, call.abi[1].inputs[0]]) {
      assert(Object.isFrozen(value));
    }
    assert.throws(build, /writer-unavailable/);
    return f.runtime.writeContract(chainId, call);
  };
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
  assert.throws(retained, /writer-unavailable/);
  f.runtime.writeNftApproval = async (_chain, _account, build) => { retained = build; return hash; };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /writer-unavailable/);
  assert.throws(retained, /writer-unavailable/);
  assert.equal(f.sent().length, 1);
});

test("the SDK checks the release, wallet and deadline after acquiring the wallet client", async t => {
  const f = fixture(t);
  const write = f.runtime.writeNftApproval;
  const clock = Date.now();
  let now = clock;
  t.mock.method(host, "now", () => now);
  for (const [change, error] of [
    [() => { f.input.releaseContext.version = "new"; }, /context-changed/],
    [() => { f.state.onChange(); }, /context-changed/],
    [() => { now += 10_000; }, /decision-timeout/],
  ]) {
    f.runtime.writeNftApproval = async (...args) => {
      await Promise.resolve();
      change();
      return write(...args);
    };
    await assert.rejects(f.sdk.setNftApprovalForAll(grant), error);
    assert.equal(f.state.onChange, undefined);
    f.input.releaseContext.version = release.version;
  }
  f.runtime.writeNftApproval = async () => undefined;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /writer-unavailable/);
  assert.deepEqual(f.sent(), []);
  f.runtime.writeNftApproval = write;
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
});

test("both directions require a working watcher before any prompt, simulation or lookup", async t => {
  const f = fixture(t);
  const watchAccount = f.runtime.watchAccount;
  for (const watcher of [undefined, () => undefined, () => { throw new Error("watch failed"); }]) {
    f.runtime.watchAccount = watcher;
    for (const request of [grant, revoke]) {
      f.state.approved = !request.approved;
      await assert.rejects(f.sdk.setNftApprovalForAll(request), /observation-unavailable|watch failed/);
    }
  }
  assert.deepEqual(f.calls, []);
  assert.equal(await f.sdk.isNftApprovedForAll(target), true);
  f.runtime.watchAccount = watchAccount;
  assert.equal(await f.sdk.setNftApprovalForAll(revoke), hash);
  assert.equal(f.state.onChange, undefined);
});

test("an intervening chain switch invalidates the decision even after returning to chain 56", async t => {
  const f = fixture(t);
  f.state.response = () => {
    for (const chainId of [97, 56]) {
      f.account.chainId = chainId;
      f.state.onChange();
    }
    return Response.json(decision);
  };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /context-changed/);
  assert.equal(f.state.onChange, undefined);
  assert.deepEqual(f.sent(), []);
});

test("non-standalone, old host, preview, unknown release, wrong chain and forged public context never prompt", async t => {
  const f = fixture(t);
  for (const releaseContext of [
    undefined, { preview: true }, { ...release, preview: undefined }, { ...release, registryChainId: 97 },
    { ...release, reviewedNftApproval: reviewedPreview().reviewedNftApproval },
    { ...release, slug: "other" }, { ...release, artifactId: "other" }, { ...release, version: "../other" },
    { ...release, releaseManifestHash: "0x" + "0".repeat(64) }, { ...release, releaseManifestHash: "0xa" },
    { ...release, assetHashes: {} }, { ...release, assetHashes: { ...release.assetHashes, manifestSha256: "0".repeat(64) } },
  ]) {
    const sdk = f.create({ releaseContext });
    sdk.context.releaseContext = release;
    sdk.context.manifest.releaseContext = release;
    await assert.rejects(sdk.setNftApprovalForAll(grant));
  }
  for (const patch of [{ schemaVersion: 1 }, { mode: undefined }, { appModel: undefined }, { walletChains: [] }]) {
    const sdk = f.create({ manifest: { ...f.input.manifest, ...patch } });
    await assert.rejects(sdk.setNftApprovalForAll(grant));
  }
  f.account.chainId = 97;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  f.account.chainId = 56;
  f.account.isConnected = false;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  assert.deepEqual(f.calls, []);
});

test("no token, operator, calldata, account, ABI, approval result or context overrides in either direction", async t => {
  const f = fixture(t);
  f.sdk.context.manifest.walletContracts[0].address = owner;
  f.sdk.context.manifest.walletContracts[0].erc1155Approval.allowlist[0] = owner;
  for (const patch of [
    { contractId: "unknown" }, { token: owner }, { approved: 1 }, { approved: undefined },
    { account: owner }, { operator }, { data: "0xa22cb465" }, { address: token }, { abi },
    { releaseContext: release }, { decision }, { value: 0n }, { endpoint: "https://example.com" },
  ]) {
    for (const action of [grant, revoke]) await assert.rejects(f.sdk.setNftApprovalForAll({ ...action, ...patch }));
  }
  assert.deepEqual(f.calls, []);
  const contract = await f.sdk.resolveContract("pool", []);
  for (const approved of [true, false]) {
    const call = { abi, functionName: "setApprovalForAll", args: [operator, approved] };
    for (const target of [{ address: token }, { address: operator }, { contract }]) {
      await assert.rejects(f.sdk.writeContract({ ...call, ...target }));
      await assert.rejects(f.sdk.simulateContract({ ...call, ...target }));
    }
    await assert.rejects(f.sdk.sendTransaction({ to: operator, data: encodeFunctionData(call) }));
  }
  assert.deepEqual(f.sent(), []);
});

test("direct Portal binding, an ERC-20 review or any altered release, component, pair or protocol cannot authorize", async t => {
  const f = fixture(t);
  for (const key of Object.keys(expected)) {
    const altered = { ...expected, [key]: key === "permission" ? "erc20Approval" : typeof expected[key] === "number" ? 97 : owner };
    f.state.response = () => Response.json({ ...decision, target: altered });
    await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  }
  for (const status of ["revoked", "expired", "inactive", "missing", "unknown"]) {
    f.state.response = () => Response.json({ ...decision, status });
    await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  }
  for (const invalid of [
    null, {}, { ...decision, revision: 0 }, { ...decision, revision: 1.5 }, { ...decision, revision: "1" },
    { ...decision, extra: true }, { ...decision, target: { ...expected, extra: true } },
    { ...decision, target: { ...expected, token: undefined } },
  ]) {
    f.state.response = () => Response.json(invalid);
    await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  }
  assert.deepEqual(f.sent(), []);
});

test("redirects, offline, upstream errors, malformed and oversized streamed bodies all fail closed", async t => {
  const f = fixture(t);
  const json = { "Content-Type": "application/json" };
  for (const response of [
    () => Response.json(decision, { status: 201 }),
    () => Response.json({ status: "missing" }, { status: 404 }),
    () => Response.json(decision, { status: 503 }),
    () => { throw new Error("offline"); },
    () => Object.defineProperty(Response.json(decision), "redirected", { value: true }),
    () => new Response(JSON.stringify(decision), { headers: { "Content-Type": "text/plain" } }),
    () => new Response("{", { headers: json }),
    () => Response.json(decision, { headers: { "Content-Length": 9000 } }),
    () => new Response(" ".repeat(9000) + JSON.stringify(decision), { headers: json }),
  ]) {
    f.state.response = response;
    await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  }
  const nativeSetTimeout = globalThis.setTimeout;
  t.mock.method(host, "startTimer", (fn, delay) => {
    assert.equal(delay, 10_000);
    return nativeSetTimeout(fn, 1);
  });
  f.state.response = () => new Promise(() => {});
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /timeout/);
  assert.equal(host.workers.at(-1).stopped, true);
  assert.deepEqual(f.sent(), []);
});

test("the Worker enforces the 8 KiB limit across chunks and decodes UTF-8 strictly", async t => {
  const f = fixture(t);
  const body = new TextEncoder().encode(JSON.stringify(decision));
  const prefix = new Uint8Array(8192 - body.length).fill(32);
  function stream(...chunks) {
    return new Response(new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }), { headers: { "Content-Type": "application/json" } });
  }
  f.state.response = () => stream(prefix, body, Uint8Array.of(32));
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  f.state.response = () => stream(body, Uint8Array.of(0xc3));
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /not-approved/);
  assert.deepEqual(f.sent(), []);
  f.state.response = () => stream(prefix, body.subarray(0, 8), body.subarray(8));
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
  assert.equal(f.sent().length, 1);
});

test("live decisions are checked after simulation on every attempt, including after a prior approval", async t => {
  const f = fixture(t);
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
  assert.deepEqual(f.calls.map(([key]) => key), ["code", "code", "read", "confirm", "simulate", "fetch", "write"]);
  const [, url, options] = f.calls[5];
  assert.deepEqual(host.workers[0].input, { target: expected, approved: true });
  assert.equal(url.origin + url.pathname, "https://workbench.utter.cash/api/runtime/approval");
  assert.equal(url.searchParams.size, Object.keys(expected).length);
  assert.deepEqual(Object.fromEntries(url.searchParams), Object.fromEntries(Object.entries(expected).map(([key, value]) => [key, String(value)])));
  assert(!String(url).includes(owner));
  assert.deepEqual({ ...options }, {
    method: "GET", cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
  });
  const call = f.sent()[0][1];
  assert.deepEqual(call, f.calls[4][1]);
  assert.equal(call.account, owner);
  assert.equal(call.address, token);
  assert.equal(call.value, 0n);
  assert.equal(encodeFunctionData(call), encodeFunctionData({ abi, functionName: "setApprovalForAll", args: [operator, true] }));
  assert.equal((await f.sdk.waitForTx(hash)).status, "success");
  f.state.response = () => Response.json({ ...decision, status: "revoked", revision: 2 });
  await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  assert.equal(f.sent().length, 1);
  assert.equal(f.calls.filter(([key]) => key === "fetch").length, 2);
});

test("approved, revoked or expired only permit removal of an existing matching on-chain approval", async t => {
  const f = fixture(t);
  await assert.rejects(f.sdk.setNftApprovalForAll(revoke));
  f.state.approved = true;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant));
  for (const status of ["missing", "inactive", "unknown"]) {
    f.state.response = () => Response.json({ ...decision, status });
    await assert.rejects(f.sdk.setNftApprovalForAll(revoke));
  }
  f.state.response = () => Response.json({ ...decision, status: "expired", target: { ...expected, operator: owner } });
  await assert.rejects(f.sdk.setNftApprovalForAll(revoke));
  assert.deepEqual(f.sent(), []);
  for (const status of ["approved", "revoked", "expired"]) {
    f.state.response = () => Response.json({ ...decision, status });
    assert.equal(await f.sdk.setNftApprovalForAll(revoke), hash);
    const call = f.sent().at(-1)[1];
    assert.equal(call.address, token);
    assert.deepEqual(call.args, [operator, false]);
    assert.equal(call.value, 0n);
  }
});

test("native confirmation uses the full reviewed pair, chain and localized scope", async t => {
  const f = fixture(t);
  f.state.confirm = false;
  for (const [locale, warning] of [["zh-CN", "当前及未来"], ["ko", "모든 NFT"], ["en", "every NFT"]]) {
    const sdk = f.create({ i18n: { ...f.input.i18n, locale } });
    await assert.rejects(sdk.setNftApprovalForAll(grant), /cancelled/);
    const message = f.calls.at(-1)[1];
    for (const value of [operator, token, warning, contractId, "BNB (56)"]) assert(message.includes(value));
  }
  assert(!f.calls.some(([key]) => ["simulate", "fetch", "write"].includes(key)));
});

test("code, on-chain state, simulation, signing and late account checks fail closed and unlock retry", async t => {
  const f = fixture(t);
  const saved = { ...f.runtime };
  for (const missing of [token, operator]) {
    f.runtime.getCode = async (_, address) => address === missing ? "0x" : "0x6000";
    await assert.rejects(f.sdk.setNftApprovalForAll(grant), /missing-code/);
  }
  f.runtime.getCode = saved.getCode;
  f.state.approved = 0;
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /invalid-state/);
  f.state.approved = false;
  f.runtime.simulateContract = async () => { throw new Error("reverted"); };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /reverted/);
  assert(!f.calls.some(([method]) => method === "fetch"));
  f.runtime.simulateContract = saved.simulateContract;
  f.runtime.writeNftApproval = async (...args) => {
    f.account.address = operator;
    return saved.writeNftApproval(...args);
  };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /changed/);
  f.account.address = owner;
  f.runtime.writeNftApproval = saved.writeNftApproval;
  f.runtime.writeContract = async () => { throw new Error("user rejected"); };
  await assert.rejects(f.sdk.setNftApprovalForAll(grant), /user rejected/);
  assert.deepEqual(f.sent(), []);
  f.runtime.writeContract = saved.writeContract;
  assert.equal(await f.sdk.setNftApprovalForAll(grant), hash);
});

test("changing the request, release, wallet or network while loading a decision prevents submission", async t => {
  const f = fixture(t);
  const request = { ...grant };
  for (const change of [
    () => { request.approved = false; }, () => { request.token = owner; }, () => { f.account.address = operator; },
    () => { f.account.chainId = 97; }, () => { f.input.releaseContext.assetHashes.componentSha256 = "9".repeat(64); },
  ]) {
    f.state.response = () => { change(); return Response.json(decision); };
    await assert.rejects(f.sdk.setNftApprovalForAll(request));
    Object.assign(request, grant);
    Object.assign(f.account, { address: owner, chainId: 56 });
    Object.assign(f.input.releaseContext, structuredClone(release));
  }
  assert.deepEqual(f.sent(), []);
});
