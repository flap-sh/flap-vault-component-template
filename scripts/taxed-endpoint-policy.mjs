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

// Imported modules can replace the globals used by other components or the SDK,
// even if the module itself never makes a request.
export function collectQueryGlobalMutationIssues(sourceFile, ts, isGlobal, file, { resolveDeclaration, resolvePropertyKey } = {}) {
  const issues = [];
  const reported = new Set();
  const isMember = (node) => ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);
  const isReflection = (path) => path?.[0] === "Object" || path?.[0] === "Reflect";
  const computedKey = (expression) => {
    const key = unwrap(expression, ts);
    return key && ts.isStringLiteralLike(key) ? key.text : resolvePropertyKey?.(key);
  };
  const bindingPath = (name, local) => {
    if (ts.isIdentifier(name)) return name.text === local ? [] : null;
    if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        if (element.dotDotDotToken) continue; // Rest creates a new object.
        const path = bindingPath(element.name, local);
        if (!path) continue;
        const key = element.propertyName ?? element.name;
        return [ts.isComputedPropertyName(key) ? computedKey(key.expression) : key.text, ...path];
      }
    }
    return null;
  };
  // Resolve both the object being changed and calls to aliased mutators.
  // An ordinary call such as Object.create(null) returns a separate object.
  const globalPath = (expression, seen = new Set()) => {
    const node = unwrap(expression, ts);
    if (!node || seen.has(node)) return null;
    seen.add(node);
    if (ts.isIdentifier(node)) {
      if (isGlobal(node)) return protectedGlobals.has(node.text) ? [node.text] : null;
      const declaration = resolveDeclaration?.(node);
      if (!declaration?.initializer) return null;
      const base = globalPath(declaration.initializer, seen);
      const path = base && bindingPath(declaration.name, node.text);
      return path && [...base, ...path];
    }
    if (isMember(node)) {
      const base = globalPath(node.expression, seen);
      return base && [...base, node.name?.text ?? computedKey(node.argumentExpression)];
    }
    if (ts.isCallExpression(node) && node.arguments.length === 1) {
      const method = globalPath(node.expression, seen);
      if (!isReflection(method)) return null;
      if (method.length === 3 && method[2] === "bind" && mutationMethods.has(method[1])) return method.slice(0, 2);
      const arg = unwrap(node.arguments[0], ts);
      if (method.length === 2 && method[1] === "getPrototypeOf" && ts.isObjectLiteralExpression(arg)
          && !arg.properties.length) return ["Object", "prototype"];
    }
    return null;
  };
  const checkMutation = (target, mutateObject = false) => {
    // Reassigning a local binding does not change the object it used to point to.
    if (!mutateObject && ts.isIdentifier(target) && !isGlobal(target)) return;
    const root = globalPath(target)?.[0];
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
  const assigned = (target) => {
    target = unwrap(target, ts);
    if (!target) return;
    if (ts.isIdentifier(target) || isMember(target)) {
      checkMutation(target);
    } else if (ts.isObjectLiteralExpression(target)) {
      for (const property of target.properties) {
        if (ts.isShorthandPropertyAssignment(property)) assigned(property.name);
        else if (ts.isPropertyAssignment(property)) assigned(property.initializer);
        else if (ts.isSpreadAssignment(property)) assigned(property.expression);
      }
    } else if (ts.isArrayLiteralExpression(target)) {
      for (const element of target.elements) assigned(element);
    } else if (ts.isSpreadElement(target)) assigned(target.expression);
    else if (ts.isBinaryExpression(target) && target.operatorToken.kind === ts.SyntaxKind.EqualsToken) assigned(target.left);
  };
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
