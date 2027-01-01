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
  const component = 'import { useFlapSdk } from "@/src/sdk"; export default function Component() { const sdk = useFlapSdk(); return <div>{sdk.i18n.t("title")}</div>; }';
  return (source, consumer) => {
    writeFileSync(path.join(dir, "Component.tsx"), consumer ? consumer + "\nexport default function Component() { return <div />; }" : component);
    writeFileSync(path.join(dir, "VaultABI.ts"), source + "\nexport const vaultAbi = [] as const;");
    const { issues } = runVaultCheck(folder, { silent: true });
    assert.equal(issues.some(({ ruleId }) => ruleId === "source-syntax/invalid-typescript"), false, source);
    return issues.some(({ severity, ruleId, file }) => severity === "blocking"
      && ruleId === "forbidden-api/browser-global-escape" && file.endsWith(consumer ? "Component.tsx" : "VaultABI.ts"));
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
  assert.deepEqual(cases.filter((source) => blocked(source)), []);
});

test("member writes preserve nested, indexed and reflected origins without changing their local container", (t) => {
  const blocked = fixture(t);
  const cases = [
    "const h: any = {}; h.p = String.prototype; h.p.toLowerCase = replacement;",
    "const h: any = { list: [] }; h.list[0] = Object.prototype; delete h.list[0].then;",
    "const h: any = []; h[0] = String; const [C] = h; C.prototype.trim = replacement;",
    "const h: any = {}; h[key] = Promise; h.p.prototype.then = replacement;",
    "const h: any = {}; h.p = Promise; h[key] = local; h.p.prototype.then = replacement;",
    "const h: any = {}; h.p = Promise; const C = h[key]; C.prototype.then = replacement;",
    "const h: any = {}; ({ p: h.value } = { p: Promise }); h.value.prototype.then = replacement;",
    "const h: any = {}; h.put = Object.assign; h.put(Promise.prototype, methods);",
    "const h: any = {}; Object.assign(h, { p: String.prototype }); h.p.trim = replacement;",
    "const h: any = {}; const merge = Object.assign; merge(h, { p: Object.prototype }); h.p.then = replacement;",
    "const h: any = {}; Reflect.set(h, 'p', Object.prototype); h.p.then = replacement;",
    "const h: any = {}; Object.defineProperty(h, 'p', { value: Object.prototype }); h.p.then = replacement;",
    "const h: any = {}; Object.defineProperties(h, { p: { value: Object.prototype } }); h.p.then = replacement;",
    "const h: any = []; h.push(Promise.prototype); h[0].then = replacement;",
    "const h: any = {}; const alias = h; alias.p = String.prototype; h.p.trim = replacement;",
    "const h: any = {}; const alias = h; h.p = String.prototype; alias.p.trim = replacement;",
    "let C: any; ({ C = String } = {}); C.prototype.toLowerCase = replacement;",
    "let C: any; ({ nested: { C = String } } = { nested: {} }); C.prototype.trim = replacement;",
    "let C: any; ({ C = Object.assign } = {}); C(Promise.prototype, methods);",
  ];
  assert.deepEqual(cases.filter((source) => !blocked(source)), []);
  for (const source of [
    "const h: any = {}; h.p = Promise; h.label = text; h.p = local; h.p.prototype.then = replacement;",
    "const h: any = {}; h.p = Promise; h.q = local; h.q.prototype.then = replacement;",
    "const h: any = []; h[0] = Promise; h[1] = local; h[1].prototype.then = replacement;",
    "const h: any = {}; Object.assign(h, { p: String.prototype }); h.other = replacement;",
    "const h: any = {}; Object.defineProperties(h, { p: { value: Object.prototype }, q: { value: local } }); h.q.then = replacement;",
    "let C: any; ({ C = local } = {}); C.prototype.then = replacement;",
  ]) assert.equal(blocked(source), false, source);
});

test("loop back-edges include later writes unless the value is reset before use", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "let P: any = {}; for (const _ of [0, 1]) { if (P.prototype) P.prototype.then = replacement; P = Promise; }",
    "let P: any = {}; while (next()) { if (P.prototype) P.prototype.then = replacement; P = Promise; }",
    "let P: any = {}; do { if (P.prototype) P.prototype.then = replacement; P = Promise; } while (next());",
    "let P: any = {}; for (let i = 0; i < 2; i++) { if (P.prototype) P.prototype.then = replacement; P = Promise; }",
    "const h: any = {}; for (const _ of items) { if (h.p) h.p.then = replacement; h.p = Object.prototype; }",
  ]) assert.equal(blocked(source), true, source);
  for (const source of [
    "for (const item of items) { let P = local; P.prototype.then = replacement; P = Promise; }",
    "let P = local; while (next()) { P = local; P.prototype.then = replacement; P = Promise; }",
    "let P = local; P.prototype.then = replacement; P = Promise;",
  ]) assert.equal(blocked(source), false, source);
});

test("relative imports cannot hide a shared prototype across the source-file boundary", (t) => {
  const blocked = fixture(t);
  const declaration = "export const shared = Object.prototype;";
  for (const source of [
    'import { shared } from "./VaultABI"; shared.then = replacement;',
    'import { shared as p } from "./VaultABI"; delete p.then;',
    'import * as api from "./VaultABI"; Object.assign(api.shared, methods);',
    'import * as api from "./VaultABI"; const { shared } = api; Reflect.set(shared, "then", replacement);',
  ]) assert.equal(blocked(declaration, source), true, source);
  assert.equal(blocked("export const shared = Array.prototype;", 'import { shared } from "./VaultABI"; shared.push(value);'), true);
  assert.equal(blocked(declaration, 'import { shared } from "./VaultABI"; const local = {}; Object.assign(local, shared);'), false);
  assert.equal(blocked(declaration, 'import { shared } from "./VaultABI"; function f(shared: any) { shared.label = value; }'), false);
});

test("cross-file calls keep shared mutation targets out of unverified parameters", (t) => {
  const blocked = fixture(t);
  const declaration = "export function put(p: any) { p.label = value; }";
  const use = 'import { put } from "./VaultABI"; ';
  for (const call of [
    'put(Object.prototype);',
    'const target = String.prototype; const fn = put; fn(target);',
    'put.call(null, Array);',
    'put.apply(null, [Promise.prototype]);',
  ]) assert.equal(blocked(declaration, use + call), true, call);
  for (const call of [
    'put({});', 'put({ ...Object.prototype });', 'put(new Map());', 'put({ value: Math.PI });',
  ]) assert.equal(blocked(declaration, use + call), false, call);
});


test("array and object rest copy members while retaining a local container", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "const [...ctors] = [Promise]; ctors[0].prototype.then = replacement;",
    "const [a, , ...tail] = [local, local, String.prototype]; tail[0].trim = replacement;",
    "let tail; [, ...tail] = [local, Promise.prototype]; tail[0].then = replacement;",
    "const { omit, ...bag } = { omit: 1, p: String.prototype }; bag.p.trim = replacement;",
    "let bag; ({...bag} = { p: Promise.prototype }); delete bag.p.then;",
    "const { nested: [, ...tail] } = { nested: [local, Promise.prototype] }; tail[0].then = replacement;",
    "const [...[C]] = [Promise]; C.prototype.then = replacement;",
    "const [...xs] = [Object.assign]; xs[0](Promise.prototype, methods);",
    "const { undefined: omit, ...bag } = { p: Promise.prototype }; bag[key].then = replacement;",
  ]) assert(blocked(source), source);
  for (const source of [
    "const [...xs] = [Promise]; xs[0] = local; xs.push(local);",
    "const [, ...xs] = [Promise, local]; xs[0].prototype.then = replacement;",
    "const { p, ...bag } = { p: Promise, q: local }; bag.p = local; bag.q.field = value;",
    "const { [key]: p, ...bag } = input; bag.field = value;",
    "const { ['p']: p, ...bag } = { p: Promise.prototype }; bag.p = local; bag.p.then = value;",
  ]) assert(!blocked(source), source);
});

test("array spread projection accounts for offsets, aliases and unknown lengths", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "const shared = [Promise.prototype]; const xs = [...shared]; xs[0].then = replacement;",
    "const xs = [local, ...[local, Promise.prototype]]; xs[2].then = replacement;",
    "const items = [local, local]; const xs = [...items, String.prototype]; xs[2].trim = replacement;",
    "const xs = [...unknown, Promise.prototype]; xs[index].then = replacement;",
    "const xs = [...unknown, String.prototype]; xs[2].trim = replacement;",
    "const items = [Promise.prototype]; const xs = [...unknown, ...items]; xs[3].then = replacement;",
    "const xs = [...[], ...[local], Promise.prototype]; const [, p] = xs; p.then = replacement;",
  ]) assert(blocked(source), source);
  for (const source of [
    "const shared = [Promise.prototype]; const xs = [...shared]; xs[0] = local;",
    "const xs = [local, ...[Promise.prototype]]; xs[0].then = value;",
    "const shared = [Promise.prototype, local]; const xs = [...shared, local]; xs[1].then = value; xs[2].then = value;",
  ]) assert(!blocked(source), source);
});

test("computed keys and object spreads respect shallow copy order", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "const h = { ['p']: String.prototype }; h.p.toLowerCase = replacement;",
    "const key = 'p' + 'roto'; const h = { [key]: Promise.prototype }; h.proto.then = replacement;",
    "const h = { [key]: Promise.prototype }; h.p.then = replacement;",
    "const h = { [0]: String.prototype }; h[0].trim = replacement;",
    "const h = { p: local, ...{ p: String.prototype } }; h.p.trim = replacement;",
    "const h = { ...{ p: String.prototype }, ...unknown }; h.p.trim = replacement;",
    "const input = { p: Promise.prototype }; const h = { ...input }; h.p.then = replacement;",
    "const h = { p: Promise.prototype }; h[index].then = replacement;",
  ]) assert(blocked(source), source);
  for (const source of [
    "const h = { ...{ p: Promise.prototype }, p: local }; h.p.then = value;",
    "const h = { p: Promise.prototype, ...{ p: local } }; h.p.then = value;",
    "const h = { p: Promise.prototype, ['p']: local }; h.p.then = value;",
    "const h = { ...{ p: Promise.prototype } }; h.p = value;",
  ]) assert(!blocked(source), source);
});

test("Object.assign projects members from the last matching source or original target", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "const h = Object.assign({}, { p: String.prototype }); h.p.toLowerCase = replacement;",
    "const h = Object.assign({ p: Promise.prototype }, { q: local }); h.p.then = replacement;",
    "const h = Object.assign({}, { p: local }, { p: Promise.prototype }); h.p.then = replacement;",
    "const h = Object.assign({}, { p: Promise.prototype }, unknown); h.p.then = replacement;",
    "const { assign } = Object; const h = assign({}, { p: String.prototype }); h.p.trim = replacement;",
    "const h = Object.assign({}, ...[{ p: Promise.prototype }]); h.p.then = replacement;",
    "const input = { p: String.prototype }; const h = Object.assign({}, ...[{}, input]); h.p.trim = replacement;",
    "const args = [{}, { p: String.prototype }]; const h = Object.assign.apply(null, args); h.p.trim = replacement;",
  ]) assert(blocked(source), source);
  for (const source of [
    "const h = Object.assign({}, { p: String.prototype }); h.p = value;",
    "const h = Object.assign({}, { p: Promise.prototype }, { p: local }); h.p.then = value;",
    "const safe = { p: local }; const h = Object.assign({ p: Promise.prototype }, safe); h.p.then = value;",
    "const h = Object.assign({}, { p: Promise.prototype, q: local }); h.q.then = value;",
    "const h = Object.assign({}, ...[{ p: Promise.prototype }, { p: local }]); h.p.then = value;",
    "const args = [{}, { p: Promise.prototype }]; const h = Object.assign.apply(null, args); h.p = value;",
  ]) assert(!blocked(source), source);
});


test("direct invocation links each parameter to its argument across aliases and forwarding", (t) => {
  const blocked = fixture(t);
  const cases = [
    "((P) => { P.prototype.then = replacement; })(Promise);",
    "(function mutate(p) { delete p.then; })(Object.prototype);",
    "patch(Promise.prototype); function patch(p) { p.then = replacement; }",
    "function f(P) { var P; P.prototype.then = replacement; } const invoke = f; invoke(Promise);",
    "function f(P) { P.prototype.then = replacement; } f(class Local {}); f(Promise);",
    "const fn = (P) => { P.prototype.then = replacement; }; const invoke = ok ? other : fn; invoke(Promise);",
    "function forward(fn, p) { fn(p); } function write(p) { p.then = replacement; } forward(write, Object.prototype);",
    "const o = { patch(p) { p.then = replacement; } }; o.patch(Object.prototype);",
    "const patch = (p) => { p.then = replacement; }; patch.call(null, Function.prototype);",
    "function patch(p) { p.then = replacement; } const args = [Promise.prototype]; patch.apply(null, args);",
    "function patch(p) { p.then = replacement; } const bound = patch.bind(null, Object.prototype); bound();",
    "function patch(_, p) { p.then = replacement; } patch.bind(null, local)(Function.prototype);",
    "function patch({ a: [p] }) { p.then = replacement; } patch({ a: [Promise.prototype] });",
    "function patch(_, ...rest) { rest[0].then = replacement; } patch(local, Object.prototype);",
    "function patch(_, p) { p.then = replacement; } const args = [local, Promise.prototype]; patch(...args);",
    "function patch(P) { P.prototype.then = replacement; } patch(selectConstructor());",
    "function patch(P) { P.prototype.then = replacement; } const chosen = selectConstructor(); patch(chosen);",
    "function patch() { arguments[0].then = replacement; } patch(Promise.prototype);",
    "function patch() { (() => { this.then = replacement; })(); } patch.call(Object.prototype);",
    "function patch() { this.then = replacement; } patch.bind(Promise.prototype)();",
    "function patch(this: object, p) { p.then = replacement; } patch.apply({}, [Object.prototype]);",
    "function patch(p) { p.then = replacement; } function outer() { arguments[0](Object.prototype); } outer(patch);",
    "function forward(f, input) { f(input); } function outer(g) { forward(g, Promise.prototype); } outer(p => { p.then = replacement; });",
  ];
  assert.deepEqual(cases.filter(source => !blocked(source)), []);
});

test("reflection helpers and mutation targets both retain their provenance when passed as arguments", (t) => {
  const blocked = fixture(t);
  for (const source of [
    "((set) => set(Object.prototype, 'then', replacement))(Reflect.set);",
    "function invoke(define, p) { define(p, 'then', descriptor); } invoke(Object.defineProperty, Promise.prototype);",
    "function f(merge) { merge(Object.prototype, methods); } const { assign } = Object; f(assign);",
    "function invoke(set) { set({}, 'then', replacement, Function.prototype); } invoke(Reflect.set);",
    "const f = ({ set }) => set(Promise.prototype, 'then', replacement); f(Reflect);",
    "const f = (read, put) => put(read(Object, 'prototype'), methods); f(Reflect.get, Object.assign);",
  ]) assert(blocked(source), source);
});

test("local instances, lexical shadows, and overwritten parameters remain writable", (t) => {
  const blocked = fixture(t);
  const cases = [
    "function edit(item) { item.label = 'ok'; } edit(factory());",
    "function edit(P) { P.prototype.label = 'ok'; } class Local {} edit(Local);",
    "function edit(P) { P.prototype.label = 'ok'; } edit({ prototype: {} });",
    "function edit(p) { p.then = replacement; } { const edit = other; edit(Object.prototype); } edit({});",
    "function edit(p) { p = {}; p.then = replacement; } edit(Promise.prototype);",
    "function edit(p) { var p = {}; p.then = replacement; } edit(Promise.prototype);",
    "function edit(p) { p.then = replacement; } edit({}); function read(p) { return p.then; } read(Promise.prototype);",
    "function edit(set, target) { set(target, 'x', value); } edit(Reflect.set, {});",
    "function edit(p, _) { p.then = replacement; } edit({}, Promise.prototype);",
    "function edit(p) { p.then = replacement; } const saved = edit.bind(null, {}); saved(Object.prototype);",
    "function edit(items) { items.push(item); } edit([]);",
    "function edit() { arguments[1].label = 'ok'; } edit(Promise.prototype, {});",
    "function edit() { this.label = 'ok'; } edit.call({}, Promise.prototype);",
    "const edit = () => { this.label = 'ok'; }; edit.call(Promise.prototype);",
    "function recursive(item) { if (flag) recursive(item); item.label = 'ok'; } recursive({});",
  ];
  assert.deepEqual(cases.filter(source => blocked(source)), []);
});
