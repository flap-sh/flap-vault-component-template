import test from "node:test";
import assert from "node:assert/strict";
import { toFunctionSelector } from "viem";
import { checkStandaloneWalletManifest, checkStandaloneWalletSource } from "./standalone-wallet-policy.mjs";
const address = "0x2222222222222222222222222222222222222222";
const app = { schemaVersion: 2, appModel: "standalone", mode: "mini-app", slug: "demo-app", match: { bindings: [] }, walletChains: [56], walletContracts: [{ id: "portal", chainId: 56, address, allow: ["function launch(uint256) payable"], read: ["function vaultOf(address) view returns (address)"], maxValueWei: "1000", resolvedContracts: [{ id: "rewards", resolver: "function vaultOf(address) view returns (address)", allow: ["function claim()"] }] }] };
const blocking = (issues) => issues.filter((x) => x.severity === "blocking");
test("declared App permissions produce an explicit review record", () => { const result = checkStandaloneWalletManifest(app); assert.deepEqual(blocking(result), []); assert.equal(result[0].address, address); assert.equal(result[0].chainId, 56); });
test("old read-only App remains valid without wallet declarations", () => { const old = { ...app }; delete old.walletChains; delete old.walletContracts; assert.deepEqual(checkStandaloneWalletManifest(old), []); });
test("wrong scope, duplicates, unsupported fields, undeclared network and uncapped payments fail closed", () => {
 for (const patch of [{ appModel: undefined }, { walletChains: [56,56] }, { walletChains: [97] }, { walletContracts: [] }, { walletContracts: [{ ...app.walletContracts[0], allow: ["function buy() payable"], maxValueWei: undefined }] }, { walletContracts: [{ ...app.walletContracts[0], arbitraryTargets: true }] }]) assert.ok(blocking(checkStandaloneWalletManifest({ ...app, ...patch })).length);
});
test("approvals require declared spenders and a positive cap", () => {
 const contract = { id: "token", chainId: 56, address, allow: ["function approve(address spender,uint256 amount) returns (bool)"] };
 assert.ok(blocking(checkStandaloneWalletManifest({ ...app, walletContracts: [contract] })).length);
 assert.deepEqual(blocking(checkStandaloneWalletManifest({ ...app, walletContracts: [{ ...contract, approvalSpenders: [address], maxApprovalWei: "100" }] })), []);
});
test("destructured ERC-20 approval requires wallet declarations", () => {
 const source = `
  import { useFlapSdk } from "@/src/sdk";
  const sdk = useFlapSdk({ chainId: 56 });
  const { approveErc20: approve } = sdk;
  await approve({ contractId: "portal", token, amount: 100n });
 `;
 const { walletChains, walletContracts, ...undeclared } = app;
 const [portal] = walletContracts;
 const declared = {
  ...undeclared,
  walletChains,
  walletContracts: [{ ...portal, erc20Approval: { allowlist: ["*"], maxApprovalWei: "100" } }],
 };
 const issues = blocking(checkStandaloneWalletSource(source, "Component.tsx", undeclared));
 assert.deepEqual(issues.map(({ ruleId }) => ruleId), ["standalone-wallet/missing-contracts"]);
 assert.deepEqual(blocking(checkStandaloneWalletSource(source, "Component.tsx", declared)), []);
});
test("a presale approval declaration requires a bounded cap and its own exact Launcher resolver", () => {
 const root = {
  ...app.walletContracts[0],
  presaleApproval: { policyId: "reviewed-sale", launcherResolver: "launcher", maxApprovalWei: "100" },
  resolvedContracts: [{ id: "launcher", resolver: "function launcherOf(uint256) view returns (address)", allow: ["function contributeQuote(uint256)"] }],
 };
 const manifest = { ...app, walletContracts: [root] };
 assert.deepEqual(checkStandaloneWalletManifest(manifest)[0].presaleApproval, root.presaleApproval);
 for (const patch of [
  { launcherResolver: "other" },
  { maxApprovalWei: "0" },
  { maxApprovalWei: (2n ** 256n - 1n).toString() },
  { quoteToken: address },
 ]) assert.ok(blocking(checkStandaloneWalletManifest({ ...manifest, walletContracts: [{ ...root, presaleApproval: { ...root.presaleApproval, ...patch } }] })).length);
 for (const allow of [["function contributeQuote(uint256) payable"], ["function contributeQuote(address,uint256)"]]) {
  assert.ok(blocking(checkStandaloneWalletManifest({ ...manifest, walletContracts: [{ ...root, resolvedContracts: [{ ...root.resolvedContracts[0], allow }] }] })).length);
 }
 const approval = 'import { useFlapSdk } from "@/src/sdk"; const sdk = useFlapSdk({ chainId: 56 }); const pool = await sdk.resolveContract("launcher", [1n]); await sdk.approveQuote({ pool, amount: 10n });';
 assert.deepEqual(blocking(checkStandaloneWalletSource(approval, "Component.tsx", manifest)), []);
 assert.ok(blocking(checkStandaloneWalletSource(approval, "Component.tsx", app)).some(({ ruleId }) => ruleId === "standalone-wallet/undeclared-presale-approval"));
});
test("one SDK hook needs explicit chain and resolver IDs must be declared", () => {
 const good = 'import { useFlapSdk } from "@/src/sdk"; const sdk = useFlapSdk({ chainId: 56 }); const vault = await sdk.resolveContract("rewards", [token]); await sdk.writeContract({ contract: vault, abi, functionName: "claim" });';
 assert.deepEqual(blocking(checkStandaloneWalletSource(good, "Component.tsx", app)), []);
 assert.ok(blocking(checkStandaloneWalletSource(good.replace('{ chainId: 56 }',''), "Component.tsx", app)).length);
 assert.ok(blocking(checkStandaloneWalletSource(good.replace('"rewards"','"unknown"'), "Component.tsx", app)).length);
 assert.ok(blocking(checkStandaloneWalletSource(good.replace('contract: vault','contract: vault, address: other.address'), "Component.tsx", app)).length);
 assert.ok(blocking(checkStandaloneWalletSource(good, "Component.tsx", { ...app, walletContracts: undefined })).length);
});

import fs from "node:fs";
import path from "node:path";
import { runVaultCheck } from "./vault-check.mjs";
test("full upload checker accepts declared shared SDK writes and still blocks unknown targets", () => {
 const folder = `wallet-check-${process.pid}`; const dir = path.join(process.cwd(), "src/vaults", folder); fs.mkdirSync(dir, { recursive: true });
 const manifest = { ...app, artifactId: `vaultui_${folder}_01ARZ3NDEKTSV4RRFFQ69G5FAV`, name: "Wallet check", displayTitle: { en: "Wallet check", zh: "钱包测试" }, i18n: ["en", "zh", "ko"], walletContracts: [{ id: "vault", chainId: 56, address, allow: ["function claim()"] }] };
 const source = '"use client"; import { useFlapSdk } from "@/src/sdk"; import { VaultABI } from "./VaultABI"; export default function Component() { const sdk = useFlapSdk({ chainId: 56 }); async function claim() { const prepared = await sdk.simulateContract({ address: "'+address+'", abi: VaultABI, functionName: "claim" }); await sdk.writeContract(prepared.request); } return <main className="min-h-screen w-full p-6"><button onClick={claim}>{sdk.i18n.t("title")}</button></main>; }';
 const skip = process.env.VAULT_CHECK_SKIP_REGISTRATION; process.env.VAULT_CHECK_SKIP_REGISTRATION = "1";
 try {
  fs.writeFileSync(path.join(dir,"manifest.json"), JSON.stringify(manifest)); fs.writeFileSync(path.join(dir,"Component.tsx"), source);
  fs.writeFileSync(path.join(dir,"VaultABI.ts"), 'import { parseAbi } from "viem"; export const VaultABI = parseAbi(["function claim()"]);');
  fs.writeFileSync(path.join(dir,"i18n.json"), JSON.stringify({ en:{title:"Claim"}, zh:{title:"领取"}, ko:{title:"보상 받기"} }));
  assert.deepEqual(blocking(runVaultCheck(folder,{silent:true}).issues), []);
  fs.writeFileSync(path.join(dir,"Component.tsx"), source.replace(address, "0x3333333333333333333333333333333333333333"));
  assert.ok(blocking(runVaultCheck(folder,{silent:true}).issues).some((i) => i.ruleId.includes("undeclared-contract-address") || i.ruleId === "security/hardcoded-address"));
 } finally { fs.rmSync(dir,{recursive:true,force:true}); if (skip === undefined) delete process.env.VAULT_CHECK_SKIP_REGISTRATION; else process.env.VAULT_CHECK_SKIP_REGISTRATION=skip; }
});

test("dynamic targets cannot expose nested calldata executors", () => { const root = { ...app.walletContracts[0], resolvedContracts: [{ id: "unsafe", resolver: "function vaultOf(address) view returns (address)", allow: ["function callAnything(bytes)"] }] }; assert.ok(blocking(checkStandaloneWalletManifest({ ...app, walletContracts: [root] })).length); });

const evidenceWrite = "function submitEvidence(uint256 id, bytes evidence, bytes checksum) payable";
const evidenceConstraint = {
  selector: toFunctionSelector(evidenceWrite),
  fixedBytes: [{ index: 1, length: 16 }, { index: 2, length: 32 }],
  valueWei: "42",
};

function constrainedWallet(resolverPatch = {}, rootPatch = {}) {
  const root = app.walletContracts[0];
  const resolver = {
    ...root.resolvedContracts[0],
    allow: [evidenceWrite],
    codeHash: `0x${"a".repeat(64)}`,
    maxValueWei: "100",
    writeConstraints: [evidenceConstraint],
    ...resolverPatch,
  };
  return {
    ...app,
    walletContracts: [{ ...root, codeHash: `0x${"b".repeat(64)}`, resolvedContracts: [resolver], ...rootPatch }],
  };
}

test("resolved write constraints appear in the checker review alongside the code pins", () => {
  const manifest = constrainedWallet();
  const [review] = checkStandaloneWalletManifest(manifest);
  assert.equal(review.ruleId, "manual-review/standalone-wallet");
  assert.equal(review.codeHash, manifest.walletContracts[0].codeHash);
  assert.deepEqual(review.resolvedContracts, manifest.walletContracts[0].resolvedContracts);
});

test("resolved write constraints require both code pins and valid complete selector/index coverage", () => {
  const invalid = [
    constrainedWallet({ codeHash: undefined }),
    constrainedWallet({}, { codeHash: undefined }),
    constrainedWallet({}, { writeConstraints: [evidenceConstraint] }),
    constrainedWallet({ writeConstraints: undefined }),
    constrainedWallet({ writeConstraints: [] }),
    constrainedWallet({ writeConstraints: [evidenceConstraint, evidenceConstraint] }),
    ...[
      { selector: "0x12345678" },
      { fixedBytes: [{ index: 1, length: 16 }] },
      { fixedBytes: [{ index: 1, length: 16 }, { index: 1, length: 32 }] },
      { fixedBytes: [{ index: 0, length: 16 }, { index: 2, length: 32 }] },
      { fixedBytes: [{ index: 3, length: 16 }, { index: 2, length: 32 }] },
      { fixedBytes: [{ index: 1, length: 0 }, { index: 2, length: 32 }] },
      { fixedBytes: [{ index: 1, length: 2048 }, { index: 2, length: 2049 }] },
      { valueWei: "101" },
      { valueWei: "042" },
    ].map((patch) => constrainedWallet({ writeConstraints: [{ ...evidenceConstraint, ...patch }] })),
  ];
  for (const [index, manifest] of invalid.entries()) {
    assert.ok(blocking(checkStandaloneWalletManifest(manifest)).length, `invalid policy case ${index}`);
  }
});

test("constraints cannot grant tuple, array, read, admin, or nonpayable value permissions", () => {
  const invalid = [
    "function registerEvidence(bytes[] evidence)",
    "function registerEvidence((bytes evidence) record)",
    "function registeredEvidence(bytes evidence) view returns (bool)",
    "function execute(address target, uint256 value, bytes data) payable",
    "function submitEvidence(bytes evidence)",
  ];
  for (const signature of invalid) {
    const manifest = constrainedWallet({
      allow: signature.includes(" view ") ? ["function claim()"] : [signature],
      read: signature.includes(" view ") ? [signature] : undefined,
      writeConstraints: [{
        selector: toFunctionSelector(signature),
        fixedBytes: [{ index: signature.startsWith("function execute") ? 2 : 0, length: 16 }],
        ...(signature === invalid.at(-1) ? { valueWei: "42" } : {}),
      }],
    });
    assert.ok(blocking(checkStandaloneWalletManifest(manifest)).length, signature);
  }
  const valid = constrainedWallet({
    allow: ["function submitEvidence(bytes32[] hashes)"],
    writeConstraints: undefined,
    maxValueWei: undefined,
  });
  assert.deepEqual(blocking(checkStandaloneWalletManifest(valid)), []);
});

test("standalone ERC-1155 approval is a separate one-pair review even alongside ERC-20", () => {
  const token = "0x3333333333333333333333333333333333333333";
  const market = { id: "market", chainId: 56, address, erc1155Approval: { allowlist: [token] } };
  const scoped = { ...app, walletContracts: [market] };
  const review = checkStandaloneWalletManifest(scoped);
  assert.deepEqual(review.map(({ ruleId }) => ruleId), ["manual-review/standalone-wallet", "manual-review/erc1155-approval"]);
  assert.equal(review[1].token, token);
  assert.equal(review[1].operator, address);
  assert.equal(review[1].contractId, market.id);
  const both = checkStandaloneWalletManifest({ ...app, walletContracts: [{
    ...market, erc20Approval: { allowlist: ["*"], maxApprovalWei: "100" },
  }] });
  assert.deepEqual(both.map(({ ruleId }) => ruleId), [...review.map(({ ruleId }) => ruleId), "manual-review/any-erc20-approval"]);
  for (const policy of [
    { allowlist: ["*"] }, { allowlist: [address] }, { allowlist: [token, token] },
    { allowlist: ["0x" + "0".repeat(40)] }, { allowlist: [token], operator: address },
  ]) {
    assert.equal(blocking(checkStandaloneWalletManifest({ ...app, walletContracts: [{ ...market, erc1155Approval: policy }] })).length, 1);
  }
  for (const walletContracts of [
    [market, { ...market, address: "0x4444444444444444444444444444444444444444", id: "second" }],
    [{ ...market, chainId: 97 }],
    [{ ...market, allow: ["function setApprovalForAll(address,bool)"] }],
    [{ ...market, resolvedContracts: [{ ...app.walletContracts[0].resolvedContracts[0], erc1155Approval: market.erc1155Approval }] }],
  ]) assert.equal(blocking(checkStandaloneWalletManifest({ ...app, walletChains: [56, 97], walletContracts })).length, 1);
  const check = (src, manifest = scoped) => blocking(checkStandaloneWalletSource(src, "Component.tsx", manifest)).map(x => x.ruleId);
  const source = 'sdk.setNftApprovalForAll({contractId: "market", token, approved: false})';
  assert.deepEqual(check(source), []);
  assert.deepEqual(check('sdk.isNftApprovedForAll({contractId: "market", token})'), []);
  assert.deepEqual(check(source, app), ["standalone-wallet/undeclared-erc1155-approval"]);
  assert.deepEqual(check(source.replace('"market"', '"other"')), ["standalone-wallet/undeclared-erc1155-approval"]);
  assert.deepEqual(check(source.replace("token,", `token: "${address}",`)), ["standalone-wallet/undeclared-erc1155-approval"]);
  assert.deepEqual(check(source.replace("token,", "token, operator,")), ["standalone-wallet/invalid-erc1155-request"]);
});

test("the complete checker recognizes a fixed NFT and keeps the separate operator review", () => {
  const folder = `nft-market-check-${process.pid}`;
  const dir = path.join(process.cwd(), "src/vaults", folder);
  const skip = process.env.VAULT_CHECK_SKIP_REGISTRATION;
  process.env.VAULT_CHECK_SKIP_REGISTRATION = "1";
  const token = "0x3333333333333333333333333333333333333333";
  const manifest = {
    ...app, artifactId: `vaultui_${folder}_01ARZ3NDEKTSV4RRFFQ69G5FAV`, name: "NFT market",
    displayTitle: { en: "NFT market", zh: "份额市场" }, i18n: ["en", "zh", "ko"],
    walletContracts: [{ id: "market", chainId: 56, address, erc1155Approval: { allowlist: [token] } }],
  };
  const source = `"use client";
    import { useFlapSdk } from "@/src/sdk";
    export default function Component() {
      const sdk = useFlapSdk({ chainId: 56 });
      async function approve() {
        const target = { contractId: "market", token: "${token}" } as const;
        if (!(await sdk.isNftApprovedForAll(target))) {
          const hash = await sdk.setNftApprovalForAll({ ...target, approved: true });
          await sdk.waitForTx(hash);
        }
      }
      return <main className="min-h-screen w-full p-6"><button onClick={approve}>{sdk.i18n.t("approve")}</button></main>;
    }`;
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(path.join(dir, "Component.tsx"), source);
    fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir, "VaultABI.ts"), "export const VaultABI = [] as const;");
    fs.writeFileSync(path.join(dir, "i18n.json"), JSON.stringify({ en: {approve:"Approve"}, zh: {approve:"授权"}, ko: {approve:"승인"} }));
    const result = runVaultCheck(folder, { silent: true });
    assert.deepEqual(blocking(result.issues).map(x => x.ruleId), []);
    assert.equal(result.review.erc1155Approvals.length, 1);
    assert.equal(result.review.erc1155Approvals[0].operator, address);
    assert.equal(result.review.erc1155Approvals[0].token, token);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    if (skip === undefined) delete process.env.VAULT_CHECK_SKIP_REGISTRATION;
    else process.env.VAULT_CHECK_SKIP_REGISTRATION = skip;
  }
});
