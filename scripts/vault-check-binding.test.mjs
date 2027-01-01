import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { runVaultCheck } from "./vault-check.mjs";

// Run the complete source check, including lexical resolution in vault-check.
// The snippets are parsed only, never imported or executed.
function fixture(t) {
  const folder = `binding-test-${process.pid}`;
  const dir = path.resolve("src/vaults", folder);
  mkdirSync(dir);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({
    artifactId: `vaultui_${folder}_01K9V9Z0P0AAAAAAAAAAAAAAAA`, name: "Bindings", i18n: ["en"],
    match: { bindings: [{ chainId: 56, factoryAddress: "0xc3e4ee8f3c616d16297fafcb9daab122d31efa9e", tokenAddresses: ["0x286184b2660a2822671a33f24c4517f593947777"] }] },
  }));
  writeFileSync(path.join(dir, "i18n.json"), JSON.stringify({ en: { title: "Test" } }));
  writeFileSync(path.join(dir, "Component.tsx"), 'import { useFlapSdk } from "@/src/sdk"; export default function Component() { const sdk = useFlapSdk(); return <div>{sdk.i18n.t("title")}</div>; }');
  return (source) => {
    writeFileSync(path.join(dir, "VaultABI.ts"), source + "\nexport const vaultAbi = [] as const;");
    const { issues } = runVaultCheck(folder, { silent: true });
    assert.equal(issues.some(({ ruleId }) => ruleId === "source-syntax/invalid-typescript"), false, source);
    return issues.some(({ severity, ruleId, file }) => severity === "blocking"
      && ruleId === "forbidden-api/browser-global-escape" && file.endsWith("VaultABI.ts"));
  };
}

test("body var bindings inherit parameter origins, including aliases, defaults and destructuring", (t) => {
  const blocked = fixture(t);
  const cases = [
    "function f(P = Promise) { var P; P.prototype.then = replacement; } f();",
    "function f({ ctor: P } = { ctor: Promise }) { var P; P.prototype.then = replacement; }",
    "function f({ ctor: P = Promise } = {}) { var P; P.prototype.then = replacement; }",
    "const f = ([P = Promise] = []) => { var P; P.prototype.then = replacement; };",
    "function f([P, Q] = [Promise, local]) { var P, Q; P.prototype.then = replacement; }",
    "function f(P = Promise, Q = P) { var Q; Object.assign(Q.prototype, methods); }",
    "function f(set = Reflect.set) { var set; set(Object.prototype, 'then', replacement); }",
    "function f(P = Promise) { if (flag) { var P = local; } P.prototype.then = replacement; }",
    "function f(P = Promise) { P.prototype.then = replacement; var P = local; }",
    "function f(P = Promise) { var P; const run = () => { P.prototype.then = replacement; }; run(); }",
    "function f(P = Promise, run = () => { P.prototype.then = replacement; }) { var P = local; run(); }",
    "const f = function P(P = Promise) { var P; P.prototype.then = replacement; };",
    "function f(P = Promise) { var P; var P; P.prototype.then = replacement; }",
    "function f() { var P = Promise; var P; P.prototype.then = replacement; }",
    "function f(P) { var P; P = Promise; var P; P.prototype.then = replacement; }",
    "function f(arg = (fetch = replacement)) { var fetch; }",
  ];
  assert.deepEqual(cases.filter((source) => !blocked(source)), []);
});

test("a body declaration cannot shadow an initializer or change its captured parameter", (t) => {
  const blocked = fixture(t);
  const cases = [
    "function f(P = Promise) { var P = local; P.prototype.then = replacement; }",
    "function f(P = Promise) { var P; P = local; P.prototype.then = replacement; }",
    "function f(P = Promise) { var P; var P = local; P.prototype.then = replacement; }",
    "function f(P = local, run = () => { P.prototype.then = replacement; }) { var P = Promise; run(); }",
    "function f(P = Promise) { var P; { const P = local; P.prototype.then = replacement; } }",
    "function f(P = Promise) { function g() { var P = local; P.prototype.then = replacement; } }",
    "function f(P = Promise) { var P; try { run(); } catch (P) { P.prototype.then = replacement; } }",
    "function f([P, Q] = [Promise, local]) { var P, Q; Q.prototype.then = replacement; }",
    "function f(P = Promise) { function P() {} var P; P.prototype.then = replacement; }",
    "function f() { var fetch; fetch = replacement; }",
  ];
  assert.deepEqual(cases.filter(blocked), []);
});
