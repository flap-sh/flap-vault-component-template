import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { runVaultCheck } from "./vault-check.mjs";

const ENDPOINT = "https://gc.taxed.fun/api";
const SAFE_OPTIONS = '{ method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" }';
const network = (result) => result.issues.filter((issue) => issue.severity === "blocking" &&
  (issue.ruleId.startsWith("endpoint-policy/") || issue.ruleId.startsWith("forbidden-api/")));
const dynamicFetch = (endpoint = ENDPOINT, options = SAFE_OPTIONS) =>
  'void fetch(`' + endpoint + '/records?cursor=${encodeURIComponent(sdk.wallet.address ?? "")}&limit=${encodeURIComponent("100")}`, ' + options + ');';

function fixture(t) {
  const folder = `taxed-query-test-${process.pid}`;
  const dir = path.resolve("src/vaults", folder);
  mkdirSync(dir);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manifest = {
    artifactId: `vaultui_${folder}_01K9V9Z0P0AAAAAAAAAAAAAAAA`, name: "taxed.fun policy test", i18n: ["en"],
    match: { bindings: [{ chainId: 56, factoryAddress: "0xc3e4ee8f3c616d16297fafcb9daab122d31efa9e", tokenAddresses: ["0x286184b2660a2822671a33f24c4517f593947777"] }] },
  };
  writeFileSync(path.join(dir, "VaultABI.ts"), "export const vaultAbi = [] as const;");
  writeFileSync(path.join(dir, "i18n.json"), JSON.stringify({ en: { title: "Test" } }));
  return (body, endpoints = ENDPOINT, abiSource = "export const vaultAbi = [] as const;") => {
    writeFileSync(path.join(dir, "VaultABI.ts"), abiSource);
    writeFileSync(path.join(dir, "manifest.json"), JSON.stringify({ ...manifest, ...(endpoints === null ? {} : { endpoints }) }));
    writeFileSync(path.join(dir, "Component.tsx"), `"use client";
import { useFlapSdk } from "@/src/sdk";
export default function Component() {
  const sdk = useFlapSdk();
  ${body}
  return <div>{sdk.i18n.t("title")}</div>;
}`);
    return runVaultCheck(folder, { silent: true });
  };
}

const CURVE_SIGNATURE = "https://quotes.taxed.fun/v2/curve-signature";
const ORIGIN_OPTIONS = SAFE_OPTIONS.replace('"no-referrer"', '"origin"');

test("CurveAuth allows origin or no-referrer and keeps endpoint review for fixed and encoded queries", (t) => {
  const check = fixture(t);
  const exact = CURVE_SIGNATURE + "?chain_id=56&quote_token=SNOW";
  const dynamic = '`' + CURVE_SIGNATURE + '?chain_id=56&quote_token=${encodeURIComponent(sdk.context.tokenAddress)}`';
  for (const [target, declaration] of [[JSON.stringify(exact), exact], [dynamic, CURVE_SIGNATURE]]) {
    for (const options of [SAFE_OPTIONS, ORIGIN_OPTIONS, ORIGIN_OPTIONS.slice(0, -2) + ', cache: "no-store" }']) {
      const result = check(`void fetch(${target}, ${options});`, declaration);
      assert.deepEqual(network(result), []);
      const review = result.review.externalEndpoints.find((item) => item.source === "fetch");
      assert.equal(review.pathname, "/v2/curve-signature");
      assert.equal(review.dynamicQuery, target === dynamic);
      assert(result.issues.some((item) => item.ruleId === "manual-review/external-endpoint" && item.severity === "warning"));
    }
  }
  for (const [target, declaration] of [[dynamic, exact], [JSON.stringify(exact), exact + "2"], [dynamic, null]]) {
    assert(network(check(`void fetch(${target}, ${ORIGIN_OPTIONS});`, declaration)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"));
  }
});

test("origin does not extend to neighboring paths, other hosts, or alternate URL spellings", (t) => {
  const check = fixture(t);
  for (const endpoint of [
    CURVE_SIGNATURE + "/", CURVE_SIGNATURE + "/child", CURVE_SIGNATURE + "-other",
    "https://quotes.taxed.fun/v2/other", "https://quotes.taxed.fun/v2/%63urve-signature",
    "https://quotes.taxed.fun:443/v2/curve-signature", "https://sub.quotes.taxed.fun/v2/curve-signature",
    "https://other.taxed.fun/v2/curve-signature", "https://fsi.taxed.fun/fsi/v1/curve-signature",
  ]) {
    for (const target of [JSON.stringify(endpoint), '`' + endpoint + '?chain_id=${encodeURIComponent("56")}`']) {
      const result = check(`void fetch(${target}, ${ORIGIN_OPTIONS});`, endpoint);
      assert(network(result).some((item) => item.ruleId === "endpoint-policy/direct-fetch"), target);
    }
  }
});

test("CurveAuth origin preserves literal GET options and encoded query requirements", (t) => {
  const check = fixture(t);
  for (const options of [
    ORIGIN_OPTIONS.replace('"GET"', '"POST"'), ORIGIN_OPTIONS.replace('"omit"', '"include"'),
    ORIGIN_OPTIONS.replace('"error"', '"follow"'), ORIGIN_OPTIONS.replace('"origin"', '"unsafe-url"'),
    ORIGIN_OPTIONS.replace('"origin"', 'policy'), ORIGIN_OPTIONS.replace('"origin"', '"origin", referrerPolicy: "no-referrer"'),
    ORIGIN_OPTIONS.slice(0, -2) + ', headers: { Referer: "test" } }',
    ORIGIN_OPTIONS.slice(0, -2) + ', body: "data" }',
  ]) {
    const result = check(`void fetch("${CURVE_SIGNATURE}", ${options});`, CURVE_SIGNATURE);
    assert(network(result).some((item) => item.ruleId === "endpoint-policy/direct-fetch"), options);
  }
  const raw = '`' + CURVE_SIGNATURE + '?quote_token=${sdk.context.tokenAddress}`';
  assert(network(check(`void fetch(${raw}, ${ORIGIN_OPTIONS});`, CURVE_SIGNATURE)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"));
});

test("all taxed.fun subdomains accept fixed-path encoded queries and retain review evidence", (t) => {
  const check = fixture(t);
  for (const endpoint of [ENDPOINT, "https://api.gc.taxed.fun/api", "https://future-service.taxed.fun", "https://GC.TAXED.FUN:443/api"]) {
    const result = check(dynamicFetch(endpoint), endpoint);
    assert.deepEqual(network(result), [], endpoint);
    const review = result.review.externalEndpoints.find((item) => item.source === "fetch");
    assert.equal(review.dynamicQuery, true);
    assert.equal(review.origin, new URL(endpoint).origin);
    assert.match(review.targetExpression, /encodeURIComponent\(sdk.wallet.address/);
    assert(result.issues.some((item) => item.ruleId === "manual-review/external-endpoint" && item.severity === "warning"));
    assert.deepEqual(network(check(`void fetch("${endpoint}/records?limit=100", ${SAFE_OPTIONS});`, endpoint)), []);
  }
  assert.deepEqual(network(check(dynamicFetch(ENDPOINT, SAFE_OPTIONS.slice(0, -2) + ', cache: "no-store" }'))), []);
});

test("taxed.fun query permission still requires the concrete declared origin and path", (t) => {
  const check = fixture(t);
  for (const declaration of [null, "https://*.taxed.fun", "https://taxed.fun", "https://other.taxed.fun/api", ENDPOINT + "/elsewhere", ENDPOINT + "/records?cursor=fixed", ENDPOINT + "/records?cursor="]) {
    assert(network(check(dynamicFetch(), declaration)).length > 0, String(declaration));
  }
  assert.deepEqual(network(check(dynamicFetch(), ["https://other.test", ENDPOINT])), []);
  assert(network(check(dynamicFetch(ENDPOINT.replace("/api", "/api-other")))).length > 0, "path prefixes must end at a path boundary");
  assert(network(check('return <img src="' + ENDPOINT + '/records" />;')).length > 0, "manifest endpoints do not authorize media");
  const exact = ENDPOINT + "/records?cursor=fixed";
  assert.deepEqual(network(check(`void fetch("${exact}", ${SAFE_OPTIONS});`, exact)), [], "fixed query declarations still authorize the exact static request");
});

test("query interpolation cannot change hosts, paths, keys or inject raw query syntax", (t) => {
  const check = fixture(t);
  const good = dynamicFetch();
  for (const source of [
    good.replace('encodeURIComponent(sdk.wallet.address ?? "")', 'sdk.wallet.address'),
    good.replace("encodeURIComponent", "encodeURI"),
    good.replace('encodeURIComponent(sdk.wallet.address ?? "")', 'encodeURIComponent(...["cursor"])'),
    'const encodeURIComponent = (value: string) => value; ' + good,
    'function encodeURIComponent(value: string) { return value; } ' + good,
    'var encodeURIComponent = (value: string) => value; var encodeURIComponent = (value: string) => value; ' + good,
    'const fetch = () => null; ' + good,
    'var fetch = () => null; var fetch = () => null; ' + good,
    good.replace("?cursor=", "?"),
    good.replace("?cursor=", "?limit=1&"),
    good.replace("/records?", '/${encodeURIComponent("records")}?'),
    good.replace("gc.taxed.fun", '${encodeURIComponent("gc")}.taxed.fun'),
    'const url = "' + ENDPOINT + '/records"; void fetch(url, ' + SAFE_OPTIONS + ');',
    'void fetch(`https://taxed.fun/api?cursor=${encodeURIComponent("x")}`, ' + SAFE_OPTIONS + ');',
    'void fetch(`https://not-taxed.fun/api?cursor=${encodeURIComponent("x")}`, ' + SAFE_OPTIONS + ');',
    'void fetch(`https://gc.taxed.fun.evil.test/api?cursor=${encodeURIComponent("x")}`, ' + SAFE_OPTIONS + ');',
  ]) assert(network(check(source, [ENDPOINT, "https://taxed.fun", "https://not-taxed.fun", "https://gc.taxed.fun.evil.test"])).length > 0, source);
});

test("artifact source cannot replace global fetch, even without a fetch call or declared endpoint", (t) => {
  const check = fixture(t);
  for (const mutation of [
    'fetch = async () => new Response();',
    'fetch &&= replacement;',
    '(fetch as typeof fetch)! = replacement;',
    '({ fetch } = source);',
    '({ request: [fetch = replacement] } = source);',
    '[...fetch] = requests;',
    'for (fetch of requests) {}',
    'for (fetch in requests) {}',
    'fetch++;',
    'try {} catch (fetch) {} fetch = replacement;',
    'function run(arg = (fetch = replacement)) { var fetch; }',
  ]) {
    const result = check(mutation, null);
    const issues = network(result).filter((item) => item.ruleId === "forbidden-api/browser-global-escape");
    assert.equal(issues.length, 1, mutation);
    assert.match(issues[0].message, /global fetch/);
    assert(issues[0].file.endsWith("Component.tsx"));
  }
  for (const declaration of ['declare let fetch: unknown;', 'import type { ReactNode as fetch } from "react";']) {
    const abi = declaration + '\nfetch = replacement;\nexport const vaultAbi = [] as const;';
    assert(network(check(dynamicFetch(), ENDPOINT, abi)).some((item) =>
      item.ruleId === "forbidden-api/browser-global-escape" && item.file.endsWith("VaultABI.ts") && item.line === 2), declaration);
  }
});

test("artifact modules cannot change the globals and prototypes used to read review responses", (t) => {
  const check = fixture(t);
  for (const mutation of [
    'TextDecoder.prototype.decode = replacement;',
    'TextDecoder = replacement;',
    'Promise.race = replacement;',
    'Promise.prototype.then = replacement;',
    '((TextDecoder as any)["proto" + "type"]!).decode ||= replacement;',
    'const Decoder = TextDecoder; const proto = Decoder.prototype; proto.decode = replacement;',
    'delete ReadableStream.prototype.getReader;',
    '({ read: ReadableStreamDefaultReader.prototype.read } = source);',
    'Object.defineProperty(Response.prototype, "body", descriptor);',
    'Object.assign(Headers.prototype, methods);',
    'Reflect.set(TextDecoder.prototype, "decode", replacement);',
    'const key = "define" + "Property"; Object[key](TextDecoder.prototype, "decode", descriptor);',
  ]) {
    const abi = mutation + "\nexport const vaultAbi = [] as const;";
    const blocked = network(check("", null, abi)).filter((issue) =>
      issue.ruleId === "forbidden-api/browser-global-escape" && issue.file.endsWith("VaultABI.ts"));
    assert.equal(blocked.length, 1, mutation);
    assert.equal(blocked[0].line, 1);
  }
  assert.deepEqual(network(check(`
    const decode = TextDecoder.prototype.decode;
    const decoder = new TextDecoder();
    decoder.decode = decode;
    Object.getOwnPropertyDescriptor(Response.prototype, "body");
    function local(TextDecoder: any, Headers: any) {
      TextDecoder.prototype.decode = replacement;
      Object.assign(Headers.prototype, methods);
    }
  `, null)), []);
});

test("approval validation globals and inherited thenables cannot be changed via aliases", (t) => {
  const check = fixture(t);
  for (const mutation of [
    'Object.getPrototypeOf = replacement;',
    'Object.getOwnPropertyDescriptor = replacement;',
    'Object.prototype.then = replacement;',
    'Object.defineProperty(Object.prototype, "then", descriptor);',
    'Reflect.ownKeys = replacement;',
    'JSON.parse = replacement;',
    'Date.now = replacement;',
    'Array.prototype.every = replacement;',
    'const root = Object; const proto = root["proto" + "type"]; proto.then = replacement;',
    'let root = Object; root.prototype.then = replacement;',
    'const { prototype: p } = Object; delete p.then;',
    'const set = Reflect.set; set(Object.prototype, "then", replacement);',
    'const { assign } = Object; assign(JSON, methods);',
    'const { defineProperty: define, prototype } = Object; define(prototype, "then", descriptor);',
    'const key = "define" + "Property"; const { [key]: define } = Object; define(Reflect, "ownKeys", descriptor);',
    'const O = Object; const define = O["defineProperty"]; define(Object.prototype, "then", descriptor);',
    'Object.getPrototypeOf({}).then = replacement;',
    'const put = Reflect.set.bind(Reflect); put(Object.prototype, "then", replacement);',
    'Reflect.set({}, "then", replacement, Object.prototype);',
    'Object.prototype.__defineGetter__("then", replacement);',
    'const { assign } = Object; assign.call(null, Object.prototype, methods);',
    'Object.defineProperty.apply(null, [Object.prototype, "then", descriptor]);',
    'const Custom = class Object { static test() { Object.prototype.then = replacement; } }; Object.prototype.then = replacement;',
  ]) {
    const blocked = network(check(mutation, null)).filter((issue) => issue.ruleId === "forbidden-api/browser-global-escape");
    assert.equal(blocked.length, 1, mutation);
  }
  assert.deepEqual(network(check(`
    const O = Object;
    const { assign, defineProperty, prototype } = O;
    const standalone = Object.create(null);
    const Custom = class Object { static test() { Object.prototype.then = replacement; } };
    const copy = assign({}, prototype);
    standalone.then = value;
    copy.then = value;
    defineProperty(standalone, "then", descriptor);
    Object.getPrototypeOf(copy);
    Reflect.ownKeys(JSON.parse(text));
    function local(Object: any, Reflect: any, JSON: any) {
      const { prototype: p } = Object;
      p.then = replacement;
      Reflect.ownKeys = replacement;
      JSON.parse = replacement;
    }
  `, null)), []);
});

test("in-place array operations check the actual receiver, including borrowed methods", (t) => {
  const check = fixture(t);
  const cases = [
    ...["copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"].map(
      (name) => `Array.prototype.${name}();`),
    "Array.prototype.push(value);",
    "const p = Array.prototype; p['un' + 'shift'](value);",
    "const p = Object.getPrototypeOf([]); p.splice(0, 1);",
    "const { push } = Array.prototype; push.call(Object.prototype, value);",
    "const reverse = [].reverse; reverse.apply(Array.prototype, []);",
    "const shift = Array.prototype.shift.bind(Array.prototype); shift();",
    "const method = flag ? Array.prototype.join : Array.prototype.fill; method.call(Array.prototype, 1);",
    "const { value: change } = Object.getOwnPropertyDescriptor(Array.prototype, 'sort'); change.call(Array.prototype);",
  ];
  const blocked = source => network(check(source, null)).some(issue => issue.ruleId === "forbidden-api/browser-global-escape");
  assert.deepEqual(cases.filter(source => !blocked(source)), []);
  assert.deepEqual(network(check(`
    const local = [];
    local.push(1);
    local.pop();
    Object.getPrototypeOf([]).slice(2);
    Array.prototype.map.call(local, transform);
    Array.prototype.push.call(local, value);
    const { sort } = Array.prototype;
    sort.apply(local, []);
    const reverse = Array.prototype.reverse.bind(local);
    reverse();
    Array.prototype.slice().reverse();
    function change(Array) { Array.prototype.push(value); }
  `, null)), []);
});

test("shared prototypes remain protected after reassignment, destructuring and instance lookup", (t) => {
  const check = fixture(t);
  const cases = [
    'let P; P = Promise; P.prototype.then = replacement;',
    'const [p] = [Promise.prototype]; p.then = replacement;',
    'const p = Object.getPrototypeOf(Promise.resolve()); p.then = replacement;',
    'let P = Local; P = Promise; const proto = P.prototype; delete proto.then;',
    'let p; [p] = [Promise.prototype]; Reflect.set(p, "then", replacement);',
    'let p; ({ prototype: p } = Promise); p.then = replacement;',
    'const list = [null, Promise]; const [, {prototype: p}] = list; Object.assign(p, methods);',
    'let P = Local; if (condition) P = Promise; P.prototype.then = replacement;',
    'let P = Promise; const Q = P; P = Local; Q.prototype.then = replacement;',
    'let set; set = Reflect.set; set(Promise.prototype, "then", replacement);',
    'const [get] = [Object.getPrototypeOf]; const task = Promise.resolve(); get(task).then = replacement;',
    'const pair = [Object.getPrototypeOf, Promise.resolve()]; const [get, task] = pair; get(task).then = replacement;',
    'const task = Promise.resolve(); task.__proto__.then = replacement;',
    'let P; function write() { P.prototype.then = replacement; } P = Promise; write();',
    'const decoder = new TextDecoder(); Reflect.getPrototypeOf(decoder).decode = replacement;',
    'function write(P: any) { P = Promise; P.prototype.then = replacement; }',
  ];
  const blocked = (source) => network(check(source, null)).some((item) => item.ruleId === "forbidden-api/browser-global-escape");
  assert.deepEqual(cases.filter((source) => !blocked(source)), []);
  assert.deepEqual(network(check(`
    let P = Promise; P = Local; P.prototype.then = replacement;
    const [p] = [local, Promise.prototype]; p.then = replacement;
    const holder = { value: Promise }; holder.value = Local;
    const list = [Promise.prototype]; list[0] = local;
    const task = Promise.resolve(); task.then = replacement;
    const then = Object.getPrototypeOf(task).then;
    function localWrite(Promise: any) {
      let P; P = Promise; P.prototype.then = replacement;
      const task = Promise.resolve(); task.then = replacement;
      const p = Object.getPrototypeOf(task); void p.then;
    }
    { let P; P = Promise; } { let P = Local; P.prototype.then = replacement; }
    let x, y; x = y; y = x; x.field = value;
  `, null)), []);
});

test("all conditional origins and reflected mutators are checked, including indirect calls", (t) => {
  const check = fixture(t);
  const cases = [
    'const p = flag ? Promise.prototype : Promise.prototype; p.then = replacement;',
    'Object.defineProperty(flag ? local : Promise.prototype, "then", descriptor);',
    'const setter = flag ? Object.keys : Object.assign; setter(Promise.prototype, methods);',
    'let setter = Object.assign; if (flag) setter = Object.keys; setter(Promise.prototype, methods);',
    'const NS = flag ? JSON : Reflect; NS.deleteProperty(Promise.prototype, "then");',
    'const proto = local || Promise.prototype; proto.then = replacement;',
    'const proto = Object.prototype ?? local; proto.then = replacement;',
    'const proto = flag && Promise.prototype; proto.then = replacement;',
    'const proto = (local, Promise.prototype); proto.then = replacement;',
    'const [proto = Promise.prototype] = []; proto.then = replacement;',
    'Object.getOwnPropertyDescriptor(Object, "defineProperty").value(Object.prototype, "then", descriptor);',
    'const { value: drop } = Object.getOwnPropertyDescriptor(Reflect, "deleteProperty")!; drop(Promise.prototype, "then");',
    'Reflect.getOwnPropertyDescriptor(Reflect, "set")?.value(Promise.prototype, "then", replacement);',
    'const {assign: { value: merge }} = Object.getOwnPropertyDescriptors(Object); merge(JSON, methods);',
    'const { get } = Reflect; const op = get(Object, "define" + "Property"); op(Object.prototype, "then", descriptor);',
    'const proto = Object.getOwnPropertyDescriptor(Promise, "prototype").value; proto.then = replacement;',
    'const desc = Object.getOwnPropertyDescriptor.call(null, Reflect, "set"); desc.value(Promise.prototype, "then", replacement);',
    'const get = Object.getOwnPropertyDescriptor.bind(Object); get(Object, "assign").value(Promise.prototype, methods);',
    'Reflect.get.apply(null, [Object, "defineProperty"])(Promise.prototype, "then", descriptor);',
    'const args = [Promise.prototype, "then", descriptor]; Object.defineProperty.apply(null, args);',
    'const args = flag ? [local] : [Object.prototype]; Object.assign(...args, methods);',
    'const args = [local, "then", replacement, Function.prototype]; Reflect.set.apply(null, args);',
  ];
  const blocked = (source) => network(check(source, null)).some((item) => item.ruleId === "forbidden-api/browser-global-escape");
  assert.deepEqual(cases.filter((source) => !blocked(source)), []);
  for (const source of [
    'const invoke = flag ? helper : Reflect.apply; invoke(Object.assign, null, args);',
    'const { value: invoke } = Object.getOwnPropertyDescriptor(Reflect, "apply")!; invoke(set, null, args);',
    'const { construct } = Reflect; construct(Object, args);',
  ]) {
    assert(network(check(source, null)).some((item) => item.ruleId === "forbidden-api/function-constructor"), source);
  }
  assert.deepEqual(network(check(`
    const read = flag ? Object.keys : Reflect.ownKeys;
    read(flag ? Object.prototype : Promise.prototype);
    const target = flag ? {} : Object.create(null);
    const { value: merge } = Object.getOwnPropertyDescriptor(Object, "assign")!;
    merge(target, methods);
    const record = { setter: helper };
    Object.getOwnPropertyDescriptor(record, "setter").value(Promise.prototype, "then");
    const descriptor = Object.getOwnPropertyDescriptor(Object, "defineProperty");
    descriptor.value = replacement;
    const args = [local, "then", descriptor];
    Object.defineProperty.apply(null, args);
  `, null)), []);
});

test("shared binary, worker and callable prototypes are protected independently of instance writes", (t) => {
  const check = fixture(t);
  const cases = [
    'Object.defineProperty(Uint8Array.prototype, "byteLength", descriptor);',
    'const T = Uint16Array; Object.getPrototypeOf(T.prototype).byteLength = replacement;',
    'const bytes = new Int32Array(1); const p = Object.getPrototypeOf(bytes); Reflect.set(p, "set", replacement);',
    'Reflect.getPrototypeOf(Float64Array.of(0)).set = replacement;',
    'Object.getPrototypeOf(new DataView(buffer)).getUint8 = replacement;',
    'const fn = () => 0; Object.getPrototypeOf(fn).then = replacement;',
    'Reflect.getPrototypeOf(async () => 0).then = replacement;',
    'Object.getPrototypeOf(function () {}).then = replacement;',
    'const fn = async function* () {}; Object.defineProperty(Object.getPrototypeOf(fn), "then", descriptor);',
    'function local() {} const fn = local; Object.getPrototypeOf(fn).then = replacement;',
    'const fn = (() => 0).bind(null); Object.getPrototypeOf(fn).then = replacement;',
    'const fn = () => 0; const p = fn.__proto__; p.then = replacement;',
    'const fn = () => 0; fn.constructor.prototype.then = replacement;',
    ...["ArrayBuffer", "SharedArrayBuffer", "Uint8ClampedArray", "BigUint64Array", "TextEncoder",
      "Worker", "MessagePort", "EventTarget", "MessageEvent", "Blob", "URL"].map((name) =>
      `Object.defineProperty(${name}.prototype, "then", descriptor);`),
  ];
  const blocked = (source) => network(check(source, null)).some((item) => item.ruleId === "forbidden-api/browser-global-escape");
  assert.deepEqual(cases.filter((source) => !blocked(source)), []);
  assert.deepEqual(network(check(`
    const bytes = new Uint8Array(4);
    bytes[0] = 1;
    bytes.set([42], 1);
    const length = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(bytes), "byteLength");
    const fn = async () => 0;
    fn.custom = true;
    Object.assign(fn, { label: "ok" });
    const proto = Object.getPrototypeOf(fn);
    function setup(Uint8Array: any, EventTarget: any) {
      Uint8Array.prototype.byteLength = replacement;
      EventTarget.prototype.send = replacement;
    }
  `, null)), []);
});

test("primitive and computed values expose shared prototypes only through reflection", (t) => {
  const check = fixture(t);
  const cases = [
    'Object.getPrototypeOf("").toLowerCase = replacement;',
    'const text = `prefix-${suffix}`; const proto = Object.getPrototypeOf(text); proto.trim = replacement;',
    'const get = Object.getPrototypeOf; Object.assign(get(`text`), methods);',
    'const raw = `text`; delete raw.__proto__.toLowerCase;',
    'const key = "constructor"; const s = ""; s[key].prototype.trim = replacement;',
    'const proto = Object.getPrototypeOf(0); Reflect.set(proto, "valueOf", replacement);',
    'Object.getPrototypeOf(-1n).toString = replacement;',
    'Object.getPrototypeOf(false).valueOf = replacement;',
    'Object.getPrototypeOf(/value/).test = replacement;',
    'Object.getPrototypeOf(Symbol()).toString = replacement;',
    'const text = "a" + suffix; Object.getPrototypeOf(text).trim = replacement;',
    'const text = sdk.wallet.address?.trim(); Object.getPrototypeOf(text).trim = replacement;',
    'function fn(value: unknown) { Reflect.getPrototypeOf(value).method = replacement; }',
    'function fn(Promise: any) { const p = Object.getPrototypeOf(Promise.resolve()); p.then = replacement; }',
    'const obj = result(); const proto = obj.__proto__; Object.defineProperty(proto, "then", descriptor);',
    'const instance = factory(); instance.constructor.prototype.method = replacement;',
    'const getter = Object.getPrototypeOf.bind(null, ""); getter().trim = replacement;',
    'const args = [""]; Object.getPrototypeOf.apply(null, args).trim = replacement;',
    'const { get } = Object.getOwnPropertyDescriptor(Object.prototype, "__proto__")!; get.call("").trim = replacement;',
  ];
  for (const source of cases) {
    assert(network(check(source, null)).some((issue) => issue.ruleId === "forbidden-api/browser-global-escape"), source);
  }
  assert.deepEqual(network(check(`
    const shared = Object.getPrototypeOf("text");
    const lower = shared.toLowerCase;
    const text = lower.call("TEXT");
    const record = { text };
    record.text = text;
    const local = factory();
    local.method = replacement;
    Object.assign(local, methods);
    function scoped(Object: any) { Object.getPrototypeOf("").method = replacement; }
  `, null)), []);
});

test("Object.create preserves prototype provenance while keeping instance writes local", (t) => {
  const check = fixture(t);
  const cases = [
    'Object.getPrototypeOf(Object.create(Object.prototype)).then = replacement;',
    'const proto = Promise.prototype; const item = Object.create(proto); item.__proto__.then = replacement;',
    'const { create } = Object; const item = create(String.prototype); item.constructor.prototype.trim = replacement;',
    'const create = Object.create.bind(Object); Reflect.getPrototypeOf(create(Promise.prototype)).then = replacement;',
    'const item = Object.create.call(null, Uint8Array.prototype); const p = Object.getPrototypeOf(item); Object.defineProperty(p, "byteLength", descriptor);',
    'const item = Object.create.apply(null, [Promise.prototype]); Reflect.deleteProperty(Reflect.getPrototypeOf(item), "then");',
    'const item = Object.create(flag ? null : Promise.prototype); Object.assign(Object.getPrototypeOf(item), methods);',
    'const item = Object.create(Object.create(Object.prototype)); Object.getPrototypeOf(Object.getPrototypeOf(item)).then = replacement;',
    'const holder = Object.create({ value: Promise.prototype }); holder.value.then = replacement;',
    'const item = Object.create(null, { value: { value: Promise.prototype } }); item.value.then = replacement;',
    'const proto = Object.getPrototypeOf(Object.create(Object)); proto.defineProperty(Promise.prototype, "then", desc);',
    'const C = Object.create(Object.prototype).constructor; C.defineProperty(Promise.prototype, "then", desc);',
    'const C = Object.getPrototypeOf({}).constructor; C.assign(Promise.prototype, methods);',
  ];
  for (const source of cases) {
    assert(network(check(source, null)).some((issue) => issue.ruleId === "forbidden-api/browser-global-escape"), source);
  }
  assert.deepEqual(network(check(`
    const noProto = Object.create(null);
    noProto.then = value;
    const item = Object.create(Object.prototype);
    item.then = value;
    const proto = Object.getPrototypeOf(item);
    Object.defineProperty(item, "key", descriptor);
    Object.assign(item, fields);
    const copied = Object.create({ config: {} });
    copied.config.key = value;
    function scoped(Object: any) { const local = Object.create(proto); local.key = value; }
  `, null)), []);
});

test("iteration and computed tuple access carry every possible shared origin", (t) => {
  const check = fixture(t);
  for (const source of [
    'for (const C of [Promise]) { C.prototype.then = replacement; }',
    'const list = [Object.prototype]; let p; for (p of list) { p.then = replacement; }',
    'const list = [{ C: Promise }]; for (const { C } of list) { C.prototype.then = replacement; }',
    'const protos = [local, String.prototype]; protos[index].trim = replacement;',
    'const shared = [Promise.prototype]; for (const proto of [local, ...shared]) { proto.then = replacement; }',
  ]) {
    assert(network(check(source, null)).some((issue) => issue.ruleId === "forbidden-api/browser-global-escape"), source);
  }
  assert.deepEqual(network(check(`
    const list = [local, { field: "local" }];
    for (const obj of list) obj.field = value;
    list[index].field = value;
    for (const C of [String, Number]) void C.prototype;
  `, null)), []);
});

test("shared alias paths are memoized and excessive branching cannot skip validation", (t) => {
  const check = fixture(t);
  const chain = (length, branch) => "const v0 = local;" + Array.from({ length }, (_, i) =>
    `const v${i + 1} = flag ? v${i}.left : v${i}.${branch};`).join("") + `v${length}.then = replacement;`;
  assert.deepEqual(network(check(chain(80, "left"), null)), []);
  assert(network(check(chain(24, "right"), null)).some((issue) =>
    issue.ruleId === "forbidden-api/browser-global-escape" && /too complex/.test(issue.message)));
});

test("local fetch assignments and property writes leave a declared static global fetch eligible for review", (t) => {
  const check = fixture(t);
  const result = check(`
    function local(fetch: unknown) { fetch = replacement; }
    function hoisted() { fetch = replacement; var fetch; }
    { let fetch; ({ fetch } = source); }
    try {} catch (fetch) { fetch = replacement; }
    client.fetch = replacement;
    void fetch("https://other.test/static");
  `, "https://other.test");
  assert.deepEqual(network(result), []);
  assert(result.review.externalEndpoints.some((item) => item.source === "fetch" && item.url === "https://other.test/static"));
});

test("query encoders cannot be replaced globally, including from another source module", (t) => {
  const check = fixture(t);
  for (const mutation of [
    'encodeURIComponent = (value: string) => value;',
    'encodeURIComponent ||= (value: string) => value;',
    'encodeURIComponent &&= (value: string) => value;',
    'encodeURIComponent ??= (value: string) => value;',
    'encodeURIComponent += "unsafe";',
    '({ encodeURIComponent } = { encodeURIComponent: (value: string) => value });',
    '({ encoder: encodeURIComponent } = { encoder: (value: string) => value });',
    '[encodeURIComponent] = [(value: string) => value];',
    'for (encodeURIComponent of [(value: string) => value]) {}',
    'encodeURIComponent++;',
  ]) {
    assert(network(check(mutation + dynamicFetch())).some((item) => item.ruleId === "forbidden-api/browser-global-escape"), mutation);
    assert(network(check(dynamicFetch(), ENDPOINT, mutation + "export const vaultAbi = [] as const;")).some((item) => item.ruleId === "forbidden-api/browser-global-escape" && item.file.endsWith("VaultABI.ts")), "imported module: " + mutation);
  }
  const local = 'function unrelated(encodeURIComponent: (value: string) => string) { encodeURIComponent = (value: string) => value; return encodeURIComponent("local"); }';
  assert.deepEqual(network(check(local + dynamicFetch())), [], "local assignments in an unrelated scope cannot replace the global encoder");
});

test("TypeScript wrappers and erased declarations cannot hide global encoder mutations", (t) => {
  const check = fixture(t);
  for (const mutation of [
    '(<typeof encodeURIComponent>encodeURIComponent) = (value: string) => value;',
    '(encodeURIComponent satisfies typeof encodeURIComponent) = (value: string) => value;',
    '(encodeURIComponent as typeof encodeURIComponent)! = (value: string) => value;',
    'class Helper { static { var encodeURIComponent; } } encodeURIComponent = (value: string) => value;',
    'declare let encodeURIComponent: (value: unknown) => string; encodeURIComponent = (value) => String(value);',
    'declare function encodeURIComponent(value: unknown): string; encodeURIComponent = (value: unknown) => String(value);',
    'declare global { var encodeURIComponent: (value: unknown) => string; } encodeURIComponent = (value) => String(value);',
  ]) {
    assert(network(check(dynamicFetch(), ENDPOINT, mutation + "export const vaultAbi = [] as const;")).some((item) => item.ruleId === "forbidden-api/browser-global-escape"), mutation);
  }
  assert.deepEqual(network(check(dynamicFetch(), ENDPOINT, 'class Helper { static { var encodeURIComponent = (value: string) => value; encodeURIComponent = (value: string) => value; } } export const vaultAbi = [] as const;')), [], "static-block encoders stay local");
});

test("named function expressions cannot impersonate the global query encoder", (t) => {
  const check = fixture(t);
  for (const endpoint of [ENDPOINT, "https://fsi.taxed.fun/fsi/v1", "https://bsc-debug.butterfly.army/fsi/v1"]) {
    const source = `const request = function encodeURIComponent(value?: string) {
      if (value !== undefined) return value;
      ${dynamicFetch(endpoint)}
    }; request();`;
    assert(network(check(source, endpoint)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"), endpoint);
  }
  const unrelated = 'const local = function encodeURIComponent(value: string) { return value; };';
  assert.deepEqual(network(check(unrelated + dynamicFetch())), [], "a named expression only shadows its own function body");
});

test("unsafe taxed.fun URLs cannot fall back to ordinary static-fetch rules", (t) => {
  const check = fixture(t);
  for (const endpoint of [
    "http://gc.taxed.fun/api", "https://user:pass@gc.taxed.fun/api", "https://gc.taxed.fun:444/api",
    "https://gc.taxed.fun./api", "https://gc..taxed.fun/api", "https://-gc.taxed.fun/api",
    "https://gc_.taxed.fun/api", "https://%67c.taxed.fun/api",
    ENDPOINT + "/../private", ENDPOINT + "/./records", ENDPOINT + "/%2e%2e/private",
    ENDPOINT + "/%2fprivate", ENDPOINT + "/%5cprivate", ENDPOINT + "/%25private",
    ENDPOINT + "/%0arecords", ENDPOINT + "#fragment", ENDPOINT + "#",
    "https://gc.\ttaxed.fun/api",
  ]) {
    for (const source of [dynamicFetch(endpoint), `void fetch(${JSON.stringify(endpoint)}, ${SAFE_OPTIONS});`]) {
      assert(network(check(source, endpoint)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"), source);
    }
  }
});

test("static and dynamic taxed.fun requests require literal safe read-only options", (t) => {
  const check = fixture(t);
  for (const options of [
    undefined, "undefined", "options", "{ ...options }", "{}",
    SAFE_OPTIONS.replace('"GET"', '"POST"'), SAFE_OPTIONS.replace('"omit"', '"include"'),
    SAFE_OPTIONS.replace('"error"', '"follow"'), SAFE_OPTIONS.replace('"no-referrer"', '"unsafe-url"'),
    SAFE_OPTIONS.replace('method: "GET", ', ''), SAFE_OPTIONS.replace('credentials: "omit", ', ''),
    SAFE_OPTIONS.replace('redirect: "error", ', ''), SAFE_OPTIONS.replace(', referrerPolicy: "no-referrer"', ''),
    SAFE_OPTIONS.replace('method: "GET"', '["method"]: "GET"'),
    SAFE_OPTIONS.replace('method: "GET"', 'get method() { return "GET"; }'),
    SAFE_OPTIONS.replace('method: "GET"', 'method: method'),
    SAFE_OPTIONS.replace('redirect: "error"', 'redirect: "follow", redirect: "error"'),
    SAFE_OPTIONS.slice(0, -2) + ', headers: { Authorization: "token" } }',
    SAFE_OPTIONS.slice(0, -2) + ', body: "payload" }',
  ]) {
    for (const target of ['"' + ENDPOINT + '/records"', '`' + ENDPOINT + '/records?cursor=${encodeURIComponent("x")}`']) {
      const source = `const options = ${SAFE_OPTIONS}; const method = "GET"; void fetch(${target}${options === undefined ? "" : `, ${options}`});`;
      assert(network(check(source)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"), source);
    }
  }
});

test("FSI routing and other domains retain their existing request policy", (t) => {
  const check = fixture(t);
  assert(network(check('void sdk.readFsi("by-key/account", { limit: "100" });')).some((item) => item.ruleId === "endpoint-policy/fsi-declaration-required"));
  const fsi = "https://fsi.taxed.fun/fsi/v1";
  assert(network(check(`void fetch("${fsi}/by-key/account");`, fsi)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"));
  const exactFsi = fsi + "/by-key/account?cursor=";
  assert(network(check('void fetch(`' + exactFsi + '${encodeURIComponent("x")}`, ' + SAFE_OPTIONS + ');', exactFsi)).some((item) => item.ruleId === "endpoint-policy/direct-fetch"));
  assert.deepEqual(network(check('void fetch("https://other.test/static");', "https://other.test")), []);
  assert(network(check(dynamicFetch("https://other.test"), "https://other.test")).length > 0);
});
