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

const protectedGlobals = new Set([
  "fetch", "encodeURIComponent", "Promise", "TextDecoder", "Response", "Headers", "ReadableStream", "ReadableStreamDefaultReader",
  "Object", "Reflect", "JSON", "Array", "String", "Number", "RegExp", "Date", "Function",
  "URLSearchParams", "AbortController", "structuredClone", "confirm", "setTimeout", "clearTimeout",
]);
const mutationMethods = new Set([
  "assign", "defineProperty", "defineProperties", "deleteProperty", "set", "setPrototypeOf",
]);

const isReflection = (path) => path?.[0] === "Object" || path?.[0] === "Reflect";

function globalReferences(sourceFile, ts, isGlobal, { resolveBinding, resolvePropertyKey } = {}) {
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
  const indexWrites = (node) => {
    const declaration = ts.isVariableDeclaration(node) || ts.isParameter(node);
    const assignment = ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken,
      ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken].includes(node.operatorToken.kind);
    const value = declaration ? node.initializer : assignment && node.right;
    if (value) {
      const statement = declaration ? node.parent.parent : node.parent;
      const block = (ts.isVariableStatement(statement) || (ts.isExpressionStatement(statement)
        && node.operatorToken?.kind === ts.SyntaxKind.EqualsToken)) ? statement.parent : null;
      targets(declaration ? node.name : node.left, (id, keys) => {
        const binding = keys && ts.isIdentifier(id) && resolveBinding?.(id);
        if (!binding) return;
        if (!writes.has(binding)) writes.set(binding, []);
        writes.get(binding).push({ value, keys, block });
      });
    }
    ts.forEachChild(node, indexWrites);
  };
  indexWrites(sourceFile);

  const prototypeKey = Symbol("prototype lookup");
  const owner = (node) => ts.findAncestor(node, ts.isFunctionLike);
  // Follow only the requested path. Normal writes to an instance do not
  // mutate its shared prototype, and ordinary calls return unrelated values.
  const globalPath = (expression, keys = [], seen = new Map()) => {
    const node = unwrap(expression, ts);
    if (!node) return null;
    if (ts.isIdentifier(node)) {
      if (isGlobal(node)) return protectedGlobals.has(node.text) ? [node.text, ...keys] : null;
      // An active reference breaks cycles. Reuse a completed lookup only for
      // the same path, since one tuple can provide several different aliases.
      const cached = seen.get(node);
      if (cached === null) return null;
      if (cached && keys.length === cached.keys.length && keys.every((key, i) => key === cached.keys[i])) return cached.path;
      seen.set(node, null);
      const sources = writes.get(resolveBinding?.(node)) ?? [];
      let path = null;
      for (let i = sources.length - 1; i >= 0; i--) {
        const source = sources[i];
        if (source.value.end > node.pos && owner(source.value) === owner(node)) continue;
        path = globalPath(source.value, [...source.keys, ...keys], seen);
        if (path) break;
        // A direct assignment in our enclosing block replaces older values.
        // Conditional writes and writes in closures are only possible sources.
        const block = source.block;
        if (block && (ts.isBlock(block) || ts.isSourceFile(block)) && block.pos <= node.pos
            && node.end <= block.end && source.value.end <= node.pos) break;
      }
      seen.set(node, { keys, path });
      return path;
    }
    if (isMember(node)) {
      const key = node.name?.text ?? computedKey(node.argumentExpression);
      return globalPath(node.expression, [key === "__proto__" ? prototypeKey : key, ...keys], seen);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      return globalPath(node.right, keys, seen);
    }
    const prototypeOf = (name) => keys[0] === prototypeKey ? [name, "prototype", ...keys.slice(1)] : null;
    if (ts.isArrayLiteralExpression(node)) {
      if (keys[0] === prototypeKey) return prototypeOf("Array");
      if (/^\d+$/.test(keys[0])) return globalPath(node.elements[keys[0]], keys.slice(1), seen);
    }
    if (ts.isObjectLiteralExpression(node) && keys[0] != null) {
      if (keys[0] === prototypeKey) return prototypeOf("Object");
      const prop = node.properties.find((entry) => entry.name?.text === keys[0]);
      if (prop && (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop))) {
        return globalPath(prop.initializer ?? prop.name, keys.slice(1), seen);
      }
    }
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const method = globalPath(node.expression, [], seen);
      if (!method) return null;
      if (ts.isNewExpression(node) || method[0] === "Promise") return prototypeOf(method[0]);
      if (!isReflection(method) || node.arguments.length !== 1) return null;
      if (method.length === 3 && method[2] === "bind" && mutationMethods.has(method[1])) return [...method.slice(0, 2), ...keys];
      if (method.length === 2 && method[1] === "getPrototypeOf") {
        return globalPath(node.arguments[0], [prototypeKey, ...keys], seen);
      }
    }
    return null;
  };
  return { targets, globalPath, isMember };
}

// Imported modules can replace the globals used by other components or the SDK,
// even if the module itself never makes a request.
export function collectQueryGlobalMutationIssues(sourceFile, ts, isGlobal, file, options) {
  const issues = [];
  const reported = new Set();
  const { targets, globalPath, isMember } = globalReferences(sourceFile, ts, isGlobal, options);
  const checkMutation = (target, mutateObject = false) => {
    // Reassigning a local binding does not change the object it used to point to.
    if (!mutateObject && ts.isIdentifier(target) && !isGlobal(target)) return;
    const root = globalPath(!mutateObject && isMember(target) ? target.expression : target)?.[0];
    if (!root || reported.has(target)) return;
    reported.add(target);
    issues.push({
      severity: "blocking",
      ruleId: "forbidden-api/browser-global-escape",
      message: `Artifact source must not modify the global ${root} or its prototype used by the host and SDK.`,
      file,
      line: sourceFile.getLineAndCharacterOfPosition(target.getStart(sourceFile)).line + 1,
    });
  };
  const mutationArguments = (method, args) => {
    if (method.length === 2) return args;
    if (method.length !== 3 || args.length < 2) return [];
    if (method[2] === "call" || method[2] === "bind") return args.slice(1);
    const list = unwrap(args[1], ts);
    return method[2] === "apply" && ts.isArrayLiteralExpression(list) ? list.elements : [];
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
      const method = globalPath(node.expression);
      if (isReflection(method) && mutationMethods.has(method[1])) {
        const args = mutationArguments(method, node.arguments);
        // Reflect.set can name a separate receiver for the write.
        const target = method[1] === "set" && args.length >= 4 ? args[3] : args[0];
        if (target) checkMutation(unwrap(target, ts), true);
      } else if (method?.at(-1) === "__defineGetter__" || method?.at(-1) === "__defineSetter__") {
        checkMutation(node.expression, true);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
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
