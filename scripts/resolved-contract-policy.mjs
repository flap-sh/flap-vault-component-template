import ts from "typescript";
import { isVaultAssemblyChain, parseResolvedContract, VAULT_ASSEMBLY_ID } from "../src/sdk/resolvedContractPolicy.mjs";

export function checkResolvedContractDeclarations(value, field, binding) {
  const bad = (message) => ({ severity: "blocking", ruleId: "resolved-contract/invalid-declaration", message, field });
  if (!binding.factoryAddress || !Array.isArray(value) || value.length < 1 || value.length > 8) return [bad("Use 1-8 resolvers on a factory binding.")];
  const issues = []; const ids = new Set();
  for (const definition of value) {
    try {
      const parsed = parseResolvedContract(definition);
      if (ids.has(parsed.definition.id)) throw new Error("Duplicate resolver id.");
      ids.add(parsed.definition.id);
      if (parsed.definition.id === VAULT_ASSEMBLY_ID) {
        if (!isVaultAssemblyChain(binding.chainId) || value.length !== 1 || binding.nftAccountWithdrawals !== undefined) {
          throw new Error("Vault assembly requires a BNB Chain factory binding with no other write profiles.");
        }
        const spendingReview = parsed.writes.some((method) => [
          "approve", "openFarmStake", "openFarmStakeAmount", "openFarmStakeWithProof",
          "burnForFarmPower", "buyFuel", "createFarm", "upgradeFarm",
        ].includes(method.name))
          ? " Token spending requires independent host approval of the current project token's code pins, Runtime spender and bounded approval amount."
          : "";
        issues.push({
          severity: "warning", ruleId: "manual-review/resolved-contract",
          message: `Vault assembly requires independent host approval of the chain, verified manifest and component SHA-256 digests, Factory, code, project linkage and exact reveal value. The declared write methods are ${parsed.writes.map((method) => method.name).join(", ")}. Netlist must be exactly 35 bytes.${spendingReview}`,
          chainId: binding.chainId, factoryAddress: binding.factoryAddress, field, ...parsed.definition,
        });
        continue;
      }
      const executeReview = parsed.writes.some((f) => f.name === "execute")
        ? " execute requires explicit human review of nested targets, calldata/selectors, operation modes, amounts/value and contract-enforced authorization. Runtime checks cover only the declared outer ABI and fixed predicates, not nested calls."
        : "";
      issues.push({ severity: "warning", ruleId: "manual-review/resolved-contract", message: `Review resolver provenance, method semantics and arguments, upgrade authority, value cap, code constraints and fixed checks. The reviewed Vault is trusted; re-resolution is not atomic with mining.${executeReview}`, chainId: binding.chainId, factoryAddress: binding.factoryAddress, field, ...parsed.definition });
    } catch (error) { issues.push(bad(error.message)); }
  }
  return issues;
}
export function collectResolvedContractReview(issues) { return issues.filter((x) => x.ruleId === "manual-review/resolved-contract"); }
export function collectResolvedHandles(content, file) {
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handles = new Map();
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isAwaitExpression(node.initializer)) {
      const init = node.initializer.expression;
      if (ts.isCallExpression(init) && ts.isPropertyAccessExpression(init.expression) && init.expression.name.text === "resolveContract" && ts.isStringLiteral(init.arguments[0])) handles.set(node.name.text, init.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source); return handles;
}
export function checkResolvedContractSource(content, file, bindings) {
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const handles = collectResolvedHandles(content, file);
  const definitions = bindings.flatMap((b) => b.resolvedContracts ?? []);
  const issues = [];
  const bad = (node, message) => issues.push({ severity: "blocking", ruleId: "resolved-contract/invalid-call", message, file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      if (method === "resolveContract") {
        const [id, args] = node.arguments;
        if (!id || !ts.isStringLiteral(id) || !definitions.some((d) => d.id === id.text)) {
          bad(node, "resolveContract requires a declared literal id.");
        } else if (id.text === VAULT_ASSEMBLY_ID && (!args || !ts.isArrayLiteralExpression(args) || args.elements.length !== 0)) {
          bad(node, "Vault assembly resolves the current tax Vault with an empty argument list.");
        }
      }
      if (["readContract", "simulateContract", "writeContract"].includes(method) && node.arguments[0] && ts.isObjectLiteralExpression(node.arguments[0])) {
        const props = node.arguments[0].properties;
        const prop = (key) => props.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source).replace(/["']/g, "") === key)?.initializer;
        const contract = prop("contract");
        if (contract && ts.isIdentifier(contract)) {
          const id = handles.get(contract.text);
          if (!id) bad(node, "Handle must trace to await sdk.resolveContract with a literal id.");
          else {
            if (prop("address")) bad(node, "Do not pass address with a resolved handle.");
            const name = prop("functionName");
            if (!name || !ts.isStringLiteral(name)) bad(node, "Handle calls require a literal functionName.");
            else if (!definitions.filter((d) => d.id === id).some((d) => {
              try { const p = parseResolvedContract(d); const entries = method === "readContract" ? p.reads : p.writes; return entries === "any" || entries.some((f) => f.name === name.text); } catch { return false; }
            })) bad(node, "Function is outside this resolver's declared allow/read list.");
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source); return issues;
}
