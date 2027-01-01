// Platform-owned native-fetch query exception; manifest declarations remain mandatory.
const subdomainSuffix = ".taxed.fun";
const curveSignatureEndpoint = "https://quotes.taxed.fun/v2/curve-signature";
const encodedPathSyntax = /%(?:2e|2f|5c|25|0[0-9a-f]|1[0-9a-f]|20|7f)/i;
const hasDotSegment = (path) => path.split("/").some((part) => part === "." || part === "..");

// Select this policy before checking URL safety, so unsafe taxed.fun requests
// cannot fall through to the less restrictive generic static-fetch policy.
export function isTaxedFetchTarget(url) {
  return typeof url?.hostname === "string" && url.hostname.toLowerCase().replace(/\.+$/, "").endsWith(subdomainSuffix);
}

function isTaxedQueryUrl(value) {
  try {
    if (typeof value !== "string" || /[\\#\u0000-\u0020\u007f]/.test(value)) return false;
    const raw = value.match(/^https:\/\/([^/?#]+)([^?#]*)/i);
    if (!raw) return false;
    const [, authority, rawPath] = raw;
    const host = authority.replace(/:443$/, "").toLowerCase();
    if (host.length > 253 || !host.endsWith(subdomainSuffix) ||
        !host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return false;
    if (encodedPathSyntax.test(rawPath) || hasDotSegment(rawPath)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash &&
      url.hostname === host && isTaxedFetchTarget(url) && !encodedPathSyntax.test(url.pathname);
  } catch {
    return false;
  }
}

function unwrap(node, ts) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
}

// A fixed query declaration authorizes only that exact URL, never new values.
export function queryFreeDeclarations(declaredUrls) {
  return Array.from(declaredUrls).filter((value) => {
    try { return !new URL(value).search; } catch { return false; }
  });
}

// Keep the checker deterministic across Node and browser versions. Protect
// whole families of shared intrinsics, not just methods on the review path.
const protectedGlobals = new Set([
  "Object", "Reflect", "JSON", "Array", "String", "Number", "RegExp", "Date", "Function", "Boolean", "BigInt",
  "Promise", "Symbol", "Proxy", "Math", "Error", "TypeError", "Map", "Set", "WeakMap", "WeakSet",
  "ArrayBuffer", "SharedArrayBuffer", "DataView", "Int8Array", "Uint8Array", "Uint8ClampedArray",
  "Int16Array", "Uint16Array", "Int32Array", "Uint32Array", "BigInt64Array", "BigUint64Array",
  "Float16Array", "Float32Array", "Float64Array", "Atomics", "TextDecoder", "TextEncoder",
  "Worker", "SharedWorker", "MessageChannel", "MessagePort", "EventTarget", "Event", "MessageEvent", "ErrorEvent",
  "URL", "URLSearchParams", "Blob", "File", "Request", "Response", "Headers", "AbortController", "AbortSignal",
  "ReadableStream", "ReadableStreamDefaultReader", "ReadableStreamBYOBReader", "WritableStream", "TransformStream",
  "fetch", "encodeURIComponent", "structuredClone", "confirm", "setTimeout", "clearTimeout", "queueMicrotask",
]);
const mutationMethods = new Set([
  "assign", "defineProperty", "defineProperties", "deleteProperty", "set", "setPrototypeOf",
  "freeze", "seal", "preventExtensions",
]);

const isReflection = (path) => path[0] === "Object" || path[0] === "Reflect";
const isMutator = (path) => isReflection(path) && path.length >= 2 && (path[1] == null || mutationMethods.has(path[1]));
const unknownPrototype = "unresolved prototype";

// The same invocation forms can return aliases or mutate an existing object.
function reflectionArguments(method, args, ts) {
  if (method.length === 2) return args;
  if (method.length !== 3 || args.length < 2) return [];
  if (method[2] === "call" || method[2] === "bind") return args.slice(1);
  const list = unwrap(args[1], ts);
  return method[2] === "apply" && ts.isArrayLiteralExpression(list) ? list.elements : [];
}

// Different branches may expose different capabilities. Keep all distinct
// paths, even when a benign method happens to be listed first.
function unionPaths(paths) {
  if (paths.length < 2) return paths;
  return [...new Map(paths.map((path) => [JSON.stringify(path), path])).values()];
}

function globalReferences(sourceFile, ts, isGlobal, { resolveBinding, resolvePropertyKey, initialBinding } = {}) {
  const isMember = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
  const computedKey = (expression) => {
    const key = unwrap(expression, ts);
    return key && (ts.isStringLiteralLike(key) || ts.isNumericLiteral(key)) ? key.text : resolvePropertyKey?.(key);
  };
  // Both declarations and assignments can destructure an alias. A rest
  // target is still a write, but receives a fresh collection.
  const targets = (node, visit, keys = []) => {
    node = unwrap(node, ts);
    const child = (key) => keys && [...keys, key];
    if (ts.isIdentifier(node) || isMember(node)) visit(node, keys);
    else if (ts.isArrayBindingPattern(node) || ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((element, index) => targets(element, visit, child(index)));
    } else if (ts.isObjectBindingPattern(node) || ts.isObjectLiteralExpression(node)) {
      for (const property of node.elements ?? node.properties) {
        if (ts.isSpreadAssignment(property)) targets(property.expression, visit, null);
        else if (ts.isBindingElement(property) || ts.isShorthandPropertyAssignment(property) || ts.isPropertyAssignment(property)) {
          const key = property.propertyName ?? property.name;
          const name = ts.isComputedPropertyName(key) ? computedKey(key.expression) : key.text;
          targets(ts.isPropertyAssignment(property) ? property.initializer : property, visit, child(name));
        }
      }
    } else if (ts.isBindingElement(node) || ts.isShorthandPropertyAssignment(node)) {
      targets(node.name, visit, node.dotDotDotToken ? null : keys);
    } else if (ts.isSpreadElement(node)) targets(node.expression, visit, null);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) targets(node.left, visit, keys);
  };

  // Index by the lexical binding, never by the spelling of a local variable.
  const writes = new Map();
  const functions = new Set();
  const conditionalAssignments = new Set([
    ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken,
  ]);
  const choices = new Set([
    ...conditionalAssignments, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.QuestionQuestionToken,
  ]);
  const indexTarget = (target, value, block, prefix = []) => {
    targets(target, (id, keys) => {
      const binding = keys && ts.isIdentifier(id) && resolveBinding?.(id);
      if (!binding) return;
      if (!writes.has(binding)) writes.set(binding, []);
      writes.get(binding).push({ value, keys: [...prefix, ...keys], block });
    });
  };
  const indexWrites = (node) => {
    if (node.name && (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node))) {
      const binding = resolveBinding?.(node.name);
      if (binding) functions.add(binding);
    }
    const declaration = ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node);
    const assignment = ts.isBinaryExpression(node)
      && (node.operatorToken.kind === ts.SyntaxKind.EqualsToken || conditionalAssignments.has(node.operatorToken.kind));
    const value = declaration ? node.initializer : assignment && node.right;
    if (value) {
      const statement = declaration ? node.parent.parent : node.parent;
      const block = (ts.isVariableStatement(statement) || (ts.isExpressionStatement(statement)
        && node.operatorToken?.kind === ts.SyntaxKind.EqualsToken)) ? statement.parent : null;
      indexTarget(declaration ? node.name : node.left, value, block);
    } else if (ts.isForOfStatement(node)) {
      // An iteration may project any element, including a destructured one.
      const list = node.initializer;
      const target = ts.isVariableDeclarationList(list) ? list.declarations[0]?.name : list;
      if (target) indexTarget(target, node.expression, null, [undefined]);
    }
    ts.forEachChild(node, indexWrites);
  };
  indexWrites(sourceFile);

  const owner = (node) => ts.findAncestor(node, ts.isFunctionLike);
  // Following a built-in prototype back to its constructor restores the
  // original namespace, including static methods such as Object.assign.
  const intrinsic = (name, keys) => {
    let index = 0;
    while (keys[index] === "prototype" && keys[index + 1] === "constructor") index += 2;
    return [[name, ...keys.slice(index)]];
  };
  // An instance has its own writable properties. Only its constructor and
  // inherited prototype expose the shared intrinsics.
  const instancePaths = (name, keys) => {
    if (keys[0] === "__proto__") return intrinsic(name, ["prototype", ...keys.slice(1)]);
    if (keys[0] === "constructor") return intrinsic(name, keys.slice(1));
    if (name === "Function" && keys[0] === "bind") return [[name, "prototype", ...keys]];
    return [];
  };
  // A short chain of conditional aliases can expand into exponentially many
  // distinct projections. Bound each lookup and reject an incomplete check.
  let exceededAt = null;
  const globalPaths = (expression, keys = [], budget = { remaining: 32768, seen: new Map() }, depth = 0) => {
    if (!expression || exceededAt) return [];
    const paths = tracePaths(expression, keys, budget, depth);
    if (paths.length) return paths;
    // Reflection can expose a shared intrinsic even through a parameter,
    // computed expression or unknown function result. Keep this provenance
    // until the mutation check. Reading the prototype is still allowed.
    const index = keys.findIndex((key) => key === "__proto__" || key === "constructor");
    return index < 0 ? [] : [[unknownPrototype, ...keys.slice(index + 1)]];
  };
  const tracePaths = (expression, keys, budget, depth) => {
    const node = unwrap(expression, ts);
    if (depth > 384 || --budget.remaining < 0) {
      exceededAt = node;
      return [];
    }
    const lookup = (source, path = keys) => globalPaths(source, path, budget, depth + 1);
    if (ts.isIdentifier(node)) {
      if (isGlobal(node)) return protectedGlobals.has(node.text) ? intrinsic(node.text, keys) : [];
      // An active reference breaks cycles. Reuse a completed lookup only for
      // the same path, since one tuple can provide several different aliases.
      const { seen } = budget;
      const cached = seen.get(node);
      if (cached === null) return [];
      if (cached && keys.length === cached.keys.length && keys.every((key, i) => key === cached.keys[i])) return cached.paths;
      seen.set(node, null);
      const binding = resolveBinding?.(node);
      // A body-scoped var can initially hold the same value as a parameter.
      // Keep distinct bindings so writes in the body never affect its default.
      const inherited = initialBinding?.(binding);
      const local = writes.get(binding) ?? [];
      const sources = inherited ? [...(writes.get(inherited) ?? []), ...local] : local;
      const found = functions.has(binding) ? instancePaths("Function", keys) : [];
      for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i];
        if (source.value.end > node.pos && owner(source.value) === owner(node)) continue;
        found.push(...lookup(source.value, [...source.keys, ...keys]));
        // Only an unconditional write in our enclosing block replaces older values.
        const block = source.block;
        if (block && (ts.isBlock(block) || ts.isSourceFile(block)) && block.pos <= node.pos
            && node.end <= block.end && source.value.end <= node.pos) break;
      }
      const paths = unionPaths(found);
      seen.set(node, { keys, paths });
      return paths;
    }
    if (isMember(node)) return lookup(node.expression, [node.name?.text ?? computedKey(node.argumentExpression), ...keys]);
    if (ts.isConditionalExpression(node)) return unionPaths([...lookup(node.whenTrue), ...lookup(node.whenFalse)]);
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.EqualsToken || op === ts.SyntaxKind.CommaToken) return lookup(node.right);
      if (choices.has(op)) return unionPaths([...lookup(node.left), ...lookup(node.right)]);
    }
    // Object.getPrototypeOf boxes primitives. Their literal syntax has no
    // global identifier to resolve, even when the constructor is shadowed.
    if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) return instancePaths("String", keys);
    if (ts.isNumericLiteral(node)) return instancePaths("Number", keys);
    if (ts.isBigIntLiteral(node)) return instancePaths("BigInt", keys);
    if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return instancePaths("Boolean", keys);
    if (ts.isRegularExpressionLiteral(node)) return instancePaths("RegExp", keys);
    if (ts.isFunctionLike(node) || ts.isClassExpression(node)) return instancePaths("Function", keys);
    if (ts.isArrayLiteralExpression(node)) {
      if (keys.length && keys[0] == null) {
        return unionPaths(node.elements.flatMap((element) => ts.isSpreadElement(element)
          ? lookup(element.expression, keys) : lookup(element, keys.slice(1))));
      }
      if (/^\d+$/.test(keys[0])) return lookup(node.elements[keys[0]], keys.slice(1));
      return instancePaths("Array", keys);
    }
    if (ts.isObjectLiteralExpression(node) && keys[0] != null) {
      const prop = node.properties.find((entry) => entry.name?.text === keys[0]);
      if (prop && (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop))) {
        return lookup(prop.initializer ?? prop.name, keys.slice(1));
      }
      if (prop && ts.isMethodDeclaration(prop)) return instancePaths("Function", keys.slice(1));
      return instancePaths("Object", keys);
    }
    if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return [];
    const methods = lookup(node.expression, []);
    return unionPaths(methods.flatMap((method) => {
      if (ts.isNewExpression(node) || !isReflection(method)) return instancePaths(method[0], keys);
      if (method.length === 3 && method[2] === "bind") {
        return node.arguments.length <= 1 || method[1] === "getPrototypeOf" ? [[...method.slice(0, 2), ...keys]] : [];
      }
      const args = reflectionArguments(method, node.arguments, ts);
      if (!args.length) return method[1] === "getPrototypeOf" ? [[unknownPrototype, ...keys]] : [];
      // Treat reflection as a projection of the original object. A descriptor
      // is a writable copy, but its value may still be a shared reference.
      switch (method[1]) {
        case "create": {
          // A new instance is local. Traversing its prototype returns the
          // supplied reference, and inherited or descriptor values may also
          // point to shared objects. Do not treat the instance as its parent.
          if (!keys.length) return [];
          const [key, ...rest] = keys;
          const inherited = lookup(args[0], key === "__proto__" ? rest : keys);
          const own = args[1] ? lookup(args[1], [key, "value", ...rest]) : [];
          return [...inherited, ...own];
        }
        case "getPrototypeOf": return lookup(args[0], ["__proto__", ...keys]);
        case "get": return lookup(args[0], [computedKey(args[1]), ...keys]);
        case "getOwnPropertyDescriptor":
        case "getOwnPropertyDescriptors": {
          const [name, field, ...rest] = method[1] === "getOwnPropertyDescriptor" ? [computedKey(args[1]), ...keys] : keys;
          const projected = method[1] === "getOwnPropertyDescriptor" ? keys.length > 0 : keys.length > 1;
          if (field === "value" || (projected && field == null)) return lookup(args[0], [name, ...rest]);
          if (name === "__proto__" && field === "get") return [["Object", "getPrototypeOf", ...rest]];
          if (field === "get" || field === "set") return instancePaths("Function", rest);
          return [];
        }
        default: return [];
      }
    }));
  };
  return { targets, globalPaths, isMember, incompleteAt: () => exceededAt };
}

// Imported modules can replace the globals used by other components or the SDK,
// even if the module itself never makes a request.
export function collectQueryGlobalMutationIssues(sourceFile, ts, isGlobal, file, options) {
  const issues = [];
  const reported = new Set();
  const { targets, globalPaths, isMember, incompleteAt } = globalReferences(sourceFile, ts, isGlobal, options);
  const checkMutation = (target, mutateObject = false, keys = []) => {
    // Reassigning a local binding does not change the object it used to point to.
    if (!mutateObject && ts.isIdentifier(target) && !isGlobal(target)) return;
    const root = globalPaths(!mutateObject && isMember(target) ? target.expression : target, keys)[0]?.[0];
    if (!root || reported.has(target)) return;
    reported.add(target);
    issues.push({
      severity: "blocking",
      ruleId: "forbidden-api/browser-global-escape",
      message: root === unknownPrototype
        ? "Artifact source must not modify a reflected prototype or constructor of unknown origin. Write to a local instance instead."
        : `Artifact source must not modify the global ${root} or its prototype used by the host and SDK.`,
      file,
      line: sourceFile.getLineAndCharacterOfPosition(target.getStart(sourceFile)).line + 1,
    });
  };
  const assigned = (target) => targets(target, (node) => checkMutation(node));
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      assigned(node.left);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
      assigned(node.operand);
    } else if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) {
      assigned(node.initializer);
    } else if (ts.isDeleteExpression(node)) {
      assigned(node.expression);
    } else if (ts.isCallExpression(node) && node.arguments.length) {
      for (const method of globalPaths(node.expression)) {
        if (method[0] === "Reflect" && (method[1] === "construct" || method[1] === "apply")) {
          // Direct calls are already rejected by vault-check. Preserve that
          // policy through aliases, computed properties and descriptors.
          const callee = unwrap(node.expression, ts);
          if (ts.isPropertyAccessExpression(callee) && unwrap(callee.expression, ts).text === "Reflect") continue;
          issues.push({
            severity: "blocking",
            ruleId: "forbidden-api/function-constructor",
            message: "Reflection-based invocation (Reflect.construct/apply) is not allowed inside Vault components.",
            file,
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
          });
          break;
        } else if (isMutator(method)) {
          const args = reflectionArguments(method, node.arguments, ts);
          // An argument list can itself be an alias or conditional tuple.
          const list = method[2] === "apply" && !args.length ? node.arguments[1]
            : args[0] && ts.isSpreadElement(args[0]) ? args[0].expression : undefined;
          if (list) {
            checkMutation(list, true, [0]);
            if (method[1] === "set") checkMutation(list, true, [3]);
            continue;
          }
          // Reflect.set can name a separate receiver for the write.
          const target = method[1] === "set" && args.length >= 4 ? args[3] : args[0];
          if (target) checkMutation(unwrap(target, ts), true);
        } else if (method.at(-1) === "__defineGetter__" || method.at(-1) === "__defineSetter__") {
          checkMutation(node.expression, true);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const incomplete = incompleteAt();
  if (incomplete) issues.push({
    severity: "blocking",
    ruleId: "forbidden-api/browser-global-escape",
    message: "Alias resolution is too complex to check for global mutations. Simplify nested aliases and conditional expressions.",
    file,
    line: sourceFile.getLineAndCharacterOfPosition(incomplete.getStart(sourceFile)).line + 1,
  });
  return issues;
}

// Workbench also consumes this policy under its original export name.
export { collectQueryGlobalMutationIssues as collectQueryEncoderMutationIssues };

// The complete host and path must be literal. Only query values may vary.
export function dynamicTaxedQueryPrefix(target, ts, declaredUrls, isDeclaredUrl) {
  target = unwrap(target, ts);
  if (!target || !ts.isTemplateExpression(target)) return null;
  const prefix = target.head.text;
  if (!prefix.includes("?") || !isTaxedQueryUrl(prefix) || !isDeclaredUrl(prefix, queryFreeDeclarations(declaredUrls))) return null;
  return prefix;
}

export function taxedFetchSafetyIssue(target, init, staticTarget, ts, isGlobalEncoder) {
  target = unwrap(target, ts);
  let shape = staticTarget;
  if (target && ts.isTemplateExpression(target)) {
    shape = target.head.text;
    for (const span of target.templateSpans) {
      const expression = unwrap(span.expression, ts);
      const callee = ts.isCallExpression(expression) ? unwrap(expression.expression, ts) : null;
      if (!/(?:\?|&)[^?&#=]+=[^?&#]*$/.test(shape) ||
          !callee || !ts.isIdentifier(callee) || callee.text !== "encodeURIComponent" ||
          expression.arguments.length !== 1 || ts.isSpreadElement(expression.arguments[0]) || !isGlobalEncoder(callee)) {
        return "taxed.fun fetch interpolation must be a query value encoded with the global encodeURIComponent(value); host and path must be literal.";
      }
      shape += `encoded${span.literal.text}`;
    }
  }
  if (!isTaxedQueryUrl(shape)) return "taxed.fun fetch requires a valid HTTPS subdomain URL without credentials, alternate ports, traversal, encoded path syntax or fragments.";

  // Match the literal endpoint, not a manifest prefix or a normalized URL alias.
  const referrerPolicies = shape.split("?", 1)[0] === curveSignatureEndpoint
    ? ["no-referrer", "origin"] : ["no-referrer"];
  const required = { method: ["GET"], credentials: ["omit"], redirect: ["error"], referrerPolicy: referrerPolicies };
  const allowed = { ...required, cache: ["no-store"] };
  const optionsHint = `method GET, credentials omit, redirect error and referrerPolicy ${referrerPolicies.join(" or ")}`;
  init = unwrap(init, ts);
  if (!init || !ts.isObjectLiteralExpression(init)) return `taxed.fun fetch requires a literal options object with ${optionsHint}.`;
  const seen = new Set();
  for (const property of init.properties) {
    if (!ts.isPropertyAssignment(property) || (!ts.isIdentifier(property.name) && !ts.isStringLiteral(property.name))) {
      return "taxed.fun fetch options must use explicit literal properties without spreads, shorthand or computed keys.";
    }
    const key = property.name.text;
    const value = unwrap(property.initializer, ts);
    if (seen.has(key) || !Object.hasOwn(allowed, key) ||
        (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) || !allowed[key].includes(value.text)) {
      return `taxed.fun fetch permits only ${optionsHint} and optional cache no-store. Bodies, headers and overrides are not allowed.`;
    }
    seen.add(key);
  }
  if (Object.keys(required).some((key) => !seen.has(key))) return `taxed.fun fetch must explicitly set ${optionsHint}.`;
  return null;
}
