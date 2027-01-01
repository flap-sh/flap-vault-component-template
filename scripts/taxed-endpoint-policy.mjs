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
const localImport = "local module export";
const arrayMutators = new Set(["copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"]);
const invocationForms = new Set(["call", "apply", "bind"]);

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
  const propertyKey = (name) => ts.isComputedPropertyName(name) ? computedKey(name.expression) : name.text;
  // Use a constant's initializer only to infer the shape of a copy. Look
  // through the binding itself for values so later member writes still count.
  const literal = (expression) => {
    const node = unwrap(expression, ts);
    const binding = ts.isIdentifier(node) && resolveBinding?.(node);
    return binding?.isConst && binding.initializer ? unwrap(binding.initializer, ts) : node;
  };
  const declaresKey = (source, key) => {
    if (key == null) return false;
    const value = literal(source);
    return ts.isObjectLiteralExpression(value) &&
      value.properties.some((prop) => prop.name && propertyKey(prop.name) === String(key));
  };
  // A rest binding owns its new container. Only member access projects
  // back into the source, with an offset or the explicitly omitted names.
  const restKeys = (keys) => {
    if (!keys.some((key) => key?.rest)) return keys;
    const path = [];
    for (let i = keys.length - 1; i >= 0; i--) {
      const part = keys[i];
      if (!part?.rest) { path.push(part); continue; }
      if (!path.length) return null;
      const key = path.at(-1);
      if (key != null && part.excluded?.has(String(key))) return null;
      if (part.offset && /^\d+$/.test(key)) path[path.length - 1] = Number(key) + part.offset;
    }
    return path.reverse();
  };
  const targets = (node, visit, keys = []) => {
    node = unwrap(node, ts);
    const child = (key) => [...keys, key];
    if (ts.isIdentifier(node) || isMember(node)) visit(node, keys);
    else if (ts.isArrayBindingPattern(node) || ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((element, index) => {
        if (ts.isSpreadElement(element) || element.dotDotDotToken) {
          targets(element.expression ?? element.name, visit, child({ rest: true, offset: index }));
        } else targets(element, visit, child(index));
      });
    } else if (ts.isObjectBindingPattern(node) || ts.isObjectLiteralExpression(node)) {
      const excluded = new Set();
      for (const property of node.elements ?? node.properties) {
        if (ts.isSpreadAssignment(property) || property.dotDotDotToken) {
          targets(property.expression ?? property.name, visit, child({ rest: true, excluded }));
        } else if (ts.isBindingElement(property) || ts.isShorthandPropertyAssignment(property) || ts.isPropertyAssignment(property)) {
          const name = propertyKey(property.propertyName ?? property.name);
          if (name != null) excluded.add(name);
          targets(ts.isPropertyAssignment(property) ? property.initializer : property, visit, child(name));
        }
      }
    } else if (ts.isBindingElement(node) || ts.isShorthandPropertyAssignment(node)) {
      targets(node.name, visit, keys);
    } else if (ts.isSpreadElement(node)) targets(node.expression, visit, keys);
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
  const localImports = new Set();
  // A const reference to a const container denotes the same object, even
  // when its fields are populated after the alias was introduced.
  const containers = new Map();
  const container = (binding) => {
    if (!binding?.isConst) return binding;
    const seen = new Set();
    while (binding?.isConst && binding.initializer && !seen.has(binding)) {
      if (containers.has(binding)) { binding = containers.get(binding); break; }
      seen.add(binding);
      const source = unwrap(binding.initializer, ts);
      const next = ts.isIdentifier(source) && resolveBinding?.(source);
      if (!next?.isConst) break;
      binding = next;
    }
    for (const alias of seen) containers.set(alias, binding);
    return binding;
  };
  const addWrite = (target, source, suffix = []) => {
    let id = unwrap(target, ts);
    const member = [];
    while (isMember(id)) {
      member.push(id.name?.text ?? computedKey(id.argumentExpression));
      id = unwrap(id.expression, ts);
    }
    if (!ts.isIdentifier(id)) return;
    member.reverse();
    member.push(...suffix);
    let binding = resolveBinding?.(id);
    if (member.length || source.fieldsOnly) binding = container(binding);
    if (!binding) return;
    if (!writes.has(binding)) writes.set(binding, []);
    const entries = writes.get(binding);
    const entry = { ...source, member };
    if (source.alwaysVisible) entries.unshift(entry);
    else {
      // Calls that mutate a container are discovered after syntax writes.
      // Insert them at their source location so later resets still win.
      let position = entries.length;
      if (source.update) {
        while (position > 0 && !entries[position - 1].alwaysVisible
          && entries[position - 1].value.pos > source.update.pos) position--;
      }
      entries.splice(position, 0, entry);
    }
    return binding;
  };
  const indexTarget = (target, value, block, prefix = [], alwaysVisible = false) => {
    targets(target, (id, keys) => {
      addWrite(id, { value, keys: [...prefix, ...keys], block, alwaysVisible });
    });
  };
  const indexWrites = (node) => {
    // Other local modules are checked separately. Their exported objects
    // must be treated as read-only at this boundary, including re-exports.
    if (ts.isImportDeclaration(node) && node.moduleSpecifier.text?.startsWith(".")) {
      const clause = node.importClause;
      const named = clause?.namedBindings;
      for (const item of [clause, ...(named?.elements ?? [named])]) {
        const binding = item?.name && !item.isTypeOnly && resolveBinding?.(item.name);
        if (binding) localImports.add(binding);
      }
    }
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
    } else if (ts.isShorthandPropertyAssignment(node) && node.objectAssignmentInitializer) {
      // In ({ C = fallback } = value) the default is not a BinaryExpression.
      indexTarget(node.name, node.objectAssignmentInitializer, null);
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
  const contains = (outer, inner) => outer && outer.pos <= inner.pos && inner.end <= outer.end;
  const sharedLoop = (node, value) => {
    for (let loop = node.parent; loop && !ts.isFunctionLike(loop); loop = loop.parent) {
      if (!ts.isIterationStatement(loop, false) || !contains(loop, value)) continue;
      if (ts.isForStatement(loop) && contains(loop.initializer, node)) continue;
      if ((ts.isForInStatement(loop) || ts.isForOfStatement(loop)) && contains(loop.expression, node)) continue;
      return loop;
    }
  };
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
    // Borrowing [].push has the same receiver semantics as Array.prototype.push.
    if (name === "Array" && arrayMutators.has(keys[0])) return [[name, "prototype", ...keys]];
    return [];
  };
  // In the call-index pass only, retain local functions through exactly the
  // same aliases, branches and property projections as protected globals.
  const unresolvedParameters = new Set();
  const implicitInputs = new Map();
  const callablePaths = (fn, keys, budget, bound = [], receiver) => {
    if (!budget.callables || !fn.body) return instancePaths("Function", keys);
    const id = `local:${fn.pos}:${receiver?.pos}:${bound.map(arg => arg.pos).join(",")}`;
    budget.callables.set(id, { fn, bound, receiver });
    return [[id, ...keys]];
  };
  // A short chain of conditional aliases can expand into exponentially many
  // distinct projections. Bound each lookup and reject an incomplete check.
  let exceededAt = null;
  const globalPaths = (expression, keys = [], budget = { remaining: 32768, seen: new Map() }, depth = 0) => {
    if (!expression || exceededAt) return [];
    keys = restKeys(keys);
    if (!keys) return [];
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
    // Arrow functions capture both values from the nearest ordinary function.
    if (node.kind === ts.SyntaxKind.ThisKeyword || (ts.isIdentifier(node) && node.text === "arguments" && isGlobal(node))) {
      const fn = ts.findAncestor(node, ancestor => ts.isFunctionLike(ancestor) && !ts.isArrowFunction(ancestor));
      budget.watch?.(fn);
      if (budget.seen.has(node)) return [];
      budget.seen.set(node, null);
      const inputs = implicitInputs.get(fn) ?? [];
      const paths = inputs.flatMap(input => lookup(node.kind === ts.SyntaxKind.ThisKeyword ? input.receiver : input.tuple));
      budget.seen.delete(node);
      return unionPaths(paths);
    }
    if (ts.isIdentifier(node)) {
      if (isGlobal(node)) return protectedGlobals.has(node.text) ? intrinsic(node.text, keys) : [];
      // An active reference breaks cycles. Reuse a completed lookup only for
      // the same path, since one tuple can provide several different aliases.
      const { seen } = budget;
      const cached = seen.get(node);
      if (cached === null) return [];
      if (cached && keys.length === cached.keys.length && keys.every((key, i) => key === cached.keys[i])) return cached.paths;
      seen.set(node, null);
      const localBinding = resolveBinding?.(node);
      const binding = keys.length ? container(localBinding) : localBinding;
      // A body-scoped var can initially hold the same value as a parameter.
      // Keep distinct bindings so writes in the body never affect its default.
      const inherited = initialBinding?.(binding);
      budget.watch?.(inherited ?? binding);
      const local = writes.get(binding) ?? [];
      const sources = inherited ? [...(writes.get(inherited) ?? []), ...local] : local;
      const found = functions.has(binding) ? instancePaths("Function", keys) : [];
      if (localImports.has(binding)) found.push([localImport, ...keys]);
      if (budget.callables && binding?.node && (ts.isFunctionDeclaration(binding.node) || ts.isFunctionExpression(binding.node))) {
        found.push(...callablePaths(binding.node, keys, budget));
      }
      const carried = [];
      let reset;
      const project = (source) => {
        const path = keys.slice(source.member.length);
        if (source.descriptors) path.splice(1, 0, "value");
        found.push(...lookup(source.value, [...source.keys, ...path]));
      };
      for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i];
        // A write to h.p contributes to h.p.x, but not to h or h.q.
        // Dynamic subscripts may match any key and cannot kill older origins.
        const { member } = source;
        if (member.length > keys.length || (source.fieldsOnly && member.length === keys.length)
            || member.some((key, i) => key != null && keys[i] != null && String(key) !== String(keys[i]))) continue;
        const position = source.update ?? source.value;
        if (!source.alwaysVisible && position.end > node.pos && owner(position) === owner(node)) {
          const loop = sharedLoop(node, position);
          if (loop) carried.push({ source, loop });
          continue;
        }
        project(source);
        const block = source.block;
        if (block && (ts.isBlock(block) || ts.isSourceFile(block)) && contains(block, node)
            && position.end <= node.pos && member.every((key, i) => key != null && keys[i] != null)) {
          reset = block;
          break;
        }
      }
      // A later assignment in the same loop can reach the next iteration.
      // An unconditional reset inside the loop cuts off this path.
      for (const { source, loop } of carried) if (!reset || !contains(loop, reset)) project(source);
      if (!reset && unresolvedParameters.has(inherited ?? binding) && keys.includes("prototype")) {
        found.push([unknownPrototype, ...keys]);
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
    if (ts.isFunctionLike(node)) return callablePaths(node, keys, budget);
    if (ts.isClassExpression(node)) return instancePaths("Function", keys);
    if (ts.isArrayLiteralExpression(node)) {
      if (!keys.length || (keys[0] != null && !/^\d+$/.test(keys[0]))) return instancePaths("Array", keys);
      const index = keys[0] == null ? undefined : Number(keys[0]);
      const rest = keys.slice(1);
      const found = [];
      // A spread consumes its actual length, not one syntax slot. After a
      // dynamic spread, offset is a lower bound, so keep all possible slots.
      let offset = 0, uncertain = index == null;
      for (const element of node.elements) {
        if (index != null && offset > index) break;
        if (ts.isSpreadElement(element)) {
          found.push(...lookup(element.expression, [uncertain ? undefined : index - offset, ...rest]));
          const value = literal(element.expression);
          if (ts.isArrayLiteralExpression(value) && !value.elements.some(ts.isSpreadElement)) offset += value.elements.length;
          else uncertain = true;
        } else {
          if (uncertain || offset === index) found.push(...lookup(element, rest));
          offset++;
        }
      }
      return unionPaths(found);
    }
    if (ts.isObjectLiteralExpression(node) && keys.length) {
      const [key, ...rest] = keys;
      const found = [];
      // Later properties replace earlier ones. A computed name or spread
      // stops the search only when it definitely supplies the requested key.
      for (let i = node.properties.length - 1; i >= 0; i--) {
        const prop = node.properties[i];
        if (ts.isSpreadAssignment(prop)) {
          found.push(...lookup(prop.expression));
          if (declaresKey(prop.expression, key)) break;
          continue;
        }
        const name = propertyKey(prop.name);
        if (key != null && name != null && String(key) !== name) continue;
        if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
          found.push(...lookup(prop.initializer ?? prop.name, rest));
        } else if (ts.isMethodDeclaration(prop)) found.push(...lookup(prop, rest));
        if (key != null && name != null) break;
      }
      return found.length ? unionPaths(found) : instancePaths("Object", keys);
    }
    if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return [];
    const methods = lookup(node.expression, []);
    return unionPaths(methods.flatMap((method) => {
      const local = budget.callables?.get(method[0]);
      if (local && method.length === 2 && method[1] === "bind" && ts.isCallExpression(node)) {
        return callablePaths(local.fn, keys, budget, [...local.bound, ...node.arguments.slice(1)], local.receiver ?? node.arguments[0]);
      }
      if (ts.isNewExpression(node) || !isReflection(method)) return instancePaths(method[0], keys);
      if (method.length === 3 && method[2] === "bind") {
        return node.arguments.length <= 1 || method[1] === "getPrototypeOf" ? [[...method.slice(0, 2), ...keys]] : [];
      }
      const args = reflectionArguments(method, node.arguments, ts);
      if (method[1] === "assign" && method[2] === "apply" && !args.length && node.arguments[1]) {
        // An indirect argument list still returns its first element, with
        // possibly copied members from any of the sources.
        return lookup(node.arguments[1], [keys.length ? undefined : 0, ...keys]);
      }
      if (!args.length) return method[1] === "getPrototypeOf" ? [[unknownPrototype, ...keys]] : [];
      // Treat reflection as a projection of the original object. A descriptor
      // is a writable copy, but its value may still be a shared reference.
      switch (method[1]) {
        case "assign": {
          if (!keys.length) return ts.isSpreadElement(args[0]) ? lookup(args[0].expression, [0]) : lookup(args[0]);
          const found = [];
          const sources = args.flatMap((arg) => {
            const list = ts.isSpreadElement(arg) && unwrap(arg.expression, ts);
            return list && ts.isArrayLiteralExpression(list) ? list.elements : [arg];
          });
          for (let i = sources.length - 1; i >= 0; i--) {
            const source = sources[i];
            if (ts.isSpreadElement(source)) {
              found.push(...lookup(source.expression, [undefined, ...keys]));
            } else {
              found.push(...lookup(source));
              if (declaresKey(source, keys[0])) break;
            }
          }
          return found;
        }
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
  // Track the in-place effects as well as the return values of mutators.
  // Object.assign copies properties, it never replaces the container itself.
  const indexUpdate = (node, method) => {
    const args = node.arguments ?? [];
    if (method[0] === "Array") {
      const callee = unwrap(node.expression, ts);
      if (!isMember(callee)) return;
      const values = method.at(-1) === "splice" ? args.slice(2)
        : method.at(-1) === "fill" ? args.slice(0, 1) : args;
      if (!values.length) return;
      const tuple = ts.setTextRange(ts.factory.createArrayLiteralExpression(values), node);
      return addWrite(callee.expression, { value: tuple, keys: [undefined], update: node }, [undefined]);
    }
    const [target, key, value, receiver] = reflectionArguments(method, args, ts);
    if (!target || !key) return;
    if (method[1] === "assign") {
      return addWrite(target, { value: node, keys: [], update: node, fieldsOnly: true });
    }
    if (method[1] === "setPrototypeOf") {
      return addWrite(target, { value: key, keys: [], update: node, fieldsOnly: true });
    }
    if (method[1] === "defineProperties") {
      return addWrite(target, { value: key, keys: [], update: node, fieldsOnly: true, descriptors: true });
    }
    if (method[1] === "defineProperty" && value) {
      return addWrite(target, { value, keys: ["value"], update: node }, [computedKey(key)]);
    }
    if (method[1] === "set" && value) {
      return addWrite(receiver ?? target, { value, keys: [], update: node }, [computedKey(key)]);
    }
  };
  const indexCalls = (root) => {
    const calls = new Set();
    const dependents = new Map();
    const update = (binding) => {
      for (const site of dependents.get(binding) ?? []) calls.add(site);
    };
    const collect = (node) => {
      if (ts.isCallExpression(node) || ts.isNewExpression(node)) calls.add({ node, linked: new Set() });
      ts.forEachChild(node, collect);
    };
    collect(root);
    // Forwarded callbacks may only resolve after their callers. Revisit
    // dependent call sites alone, and link each distinct target only once.
    let remaining = 262144;
    for (const site of calls) {
      calls.delete(site);
      const { node, linked } = site;
      const watch = (binding) => {
        if (!binding) return;
        if (!dependents.has(binding)) dependents.set(binding, new Set());
        dependents.get(binding).add(site);
      };
      const limit = Math.min(32768, remaining);
      const budget = { callables: new Map(), seen: new Map(), remaining: limit, watch };
      const paths = globalPaths(node.expression, [], budget);
      if (exceededAt) return;
      remaining -= limit - budget.remaining;
      for (const method of paths) {
        const key = JSON.stringify(method);
        if (linked.has(key)) continue;
        linked.add(key);
        const [id, style, ...rest] = method;
        if (isMutator(method) || (id === "Array" && ["push", "unshift", "splice", "fill"].includes(method.at(-1)))) {
          update(indexUpdate(node, method));
        }
        const local = budget.callables.get(id);
        if (!local || rest.length || (style && style !== "call" && style !== "apply")) continue;
        const params = local.fn.parameters.filter(p => p.name.text !== "this");
        const args = node.arguments ?? [];
        const explicit = style === "apply" ? (args[1] ? [ts.factory.createSpreadElement(args[1])] : [])
          : style === "call" ? args.slice(1) : args;
        const values = [...local.bound, ...explicit];
        if ((remaining -= params.length + values.length) < 0) { exceededAt = node; return; }
        // Parameters destructure the argument tuple. Preserve the original
        // identifier nodes so shadowing and assignment order remain lexical.
        const tuple = ts.setTextRange(ts.factory.createArrayLiteralExpression(values), node);
        if (!ts.isArrowFunction(local.fn)) {
          const callee = unwrap(node.expression, ts);
          const receiver = ts.isNewExpression(node) ? undefined
            : local.receiver ?? (style ? args[0] : isMember(callee) ? callee.expression : undefined);
          if (!implicitInputs.has(local.fn)) implicitInputs.set(local.fn, []);
          implicitInputs.get(local.fn).push({ receiver, tuple });
          update(local.fn);
        }
        if (!params.length || !values.length) continue;
        const pattern = ts.factory.createArrayBindingPattern(params.map(p =>
          ts.factory.createBindingElement(p.dotDotDotToken, undefined, p.name)));
        indexTarget(pattern, tuple, null, [], true);
        for (const [index, param] of params.entries()) {
          const value = values[index] && literal(values[index]);
          const unresolved = value && (ts.isCallExpression(value) || (ts.isIdentifier(value)
            && !resolveBinding?.(value) && !protectedGlobals.has(value.text)));
          targets(param.name, (id) => {
            const binding = resolveBinding?.(id);
            if (!binding) return;
            if (unresolved) unresolvedParameters.add(binding);
            update(binding);
          });
        }
      }
    }
  };
  if (resolveBinding) indexCalls(sourceFile);
  return { targets, globalPaths, isMember, incompleteAt: () => exceededAt };
}

// Imported modules can replace the globals used by other components or the SDK,
// even if the module itself never makes a request.
export function collectQueryGlobalMutationIssues(sourceFile, ts, isGlobal, file, options) {
  const issues = [];
  const reported = new Set();
  const { targets, globalPaths, isMember, incompleteAt } = globalReferences(sourceFile, ts, isGlobal, options);
  // This file's call graph cannot inspect a function exported by another
  // artifact module. Keep shared objects out of that function's arguments.
  const checkImportedCall = (method, args) => {
    args.forEach((arg, index) => {
      const spread = ts.isSpreadElement(arg);
      const tuple = spread || (method.at(-1) === "apply" && index === 1);
      const paths = globalPaths(spread ? arg.expression : arg, tuple ? [undefined] : []);
      if (reported.has(arg) || !paths.some(([root, field]) => root !== localImport &&
          (field == null || field === "prototype"))) return;
      reported.add(arg);
      issues.push({
        severity: "blocking",
        ruleId: "forbidden-api/browser-global-escape",
        message: "Do not pass shared globals or prototypes to another artifact module. Pass local values instead.",
        file,
        line: sourceFile.getLineAndCharacterOfPosition(arg.getStart(sourceFile)).line + 1,
      });
    });
  };
  const checkMutation = (target, mutateObject = false, keys = []) => {
    // Reassigning a local binding does not change the object it used to point to.
    if (!mutateObject && ts.isIdentifier(target) && !isGlobal(target)) return;
    const root = globalPaths(!mutateObject && isMember(target) ? target.expression : target, keys)[0]?.[0];
    if (!root || reported.has(target)) return;
    reported.add(target);
    issues.push({
      severity: "blocking",
      ruleId: "forbidden-api/browser-global-escape",
      message: root === localImport
        ? "Treat objects imported from other artifact modules as read-only. Copy the fields you want to change into a local object."
        : root === unknownPrototype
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
    } else if (ts.isCallExpression(node)) {
      for (const method of globalPaths(node.expression)) {
        if (method[0] === localImport) checkImportedCall(method, node.arguments);
        // Array mutators change their receiver, not the values passed to
        // them. Even calls without arguments, such as reverse(), can write.
        const borrowed = invocationForms.has(method.at(-1));
        const operation = method.at(borrowed ? -2 : -1);
        if ((method[0] === "Array" || method[0] === unknownPrototype || method[0] === localImport) &&
            (arrayMutators.has(operation) || (method[1] === "prototype" && operation == null))) {
          const callee = unwrap(node.expression, ts);
          const receiver = borrowed ? node.arguments[0] : isMember(callee) && callee.expression;
          if (receiver) {
            if (ts.isSpreadElement(receiver)) checkMutation(receiver.expression, true, [0]);
            else checkMutation(unwrap(receiver, ts), true);
          }
          continue;
        }
        if (!node.arguments.length) continue;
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
