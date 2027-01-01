import ts from "typescript";
import { isStandaloneApp } from "./standalone-app.mjs";
import { parseAppWalletContracts } from "../src/sdk/appWalletPolicy.mjs";
const erc20Methods = new Set(["readErc20Approval", "approveErc20"]);
const nftMethods = new Set(["isNftApprovedForAll", "setNftApprovalForAll"]);
export function checkStandaloneWalletManifest(manifest) {
  const chains = manifest?.walletChains; const contracts = manifest?.walletContracts;
  if (chains === undefined && contracts === undefined) return [];
  if (!isStandaloneApp(manifest) || !Array.isArray(chains) || !chains.length || chains.length > 8 || chains.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(chains).size !== chains.length) return [{ severity: "blocking", ruleId: "standalone-wallet/invalid-chains", message: "walletChains is a standalone-only list of 1-8 unique positive chain IDs." }];
  try {
    const parsed = parseAppWalletContracts(contracts);
    if (parsed.some((p) => !chains.includes(p.definition.chainId))) throw new Error("Contract chain must be declared in walletChains.");
    return parsed.flatMap(({ definition }) => {
      const field = `walletContracts.${definition.id}`;
      const wallet = { severity: "warning", ruleId: "manual-review/standalone-wallet", ...definition, field, message: "Review this App's fixed contract, exact signatures, resolver provenance, spender/approval caps and native-value cap. Presale approval also requires the matching host policy. Rendering fixtures do not authorize transactions or prove business behavior." };
      const review = [wallet];
      if (definition.erc1155Approval) {
        review.push({ severity: "warning", ruleId: "manual-review/erc1155-approval",
          field: `${field}.erc1155Approval`, chainId: definition.chainId, contractId: definition.id,
          token: definition.erc1155Approval.allowlist[0], operator: definition.address,
          message: "High risk. This operator may transfer every current and future NFT under this contract, including unlisted items. Review the exact release and proxy implementations separately." });
      }
      const approval = definition.erc20Approval;
      if (approval?.allowlist[0] === "*") review.push({ severity: "warning", ruleId: "manual-review/any-erc20-approval",
        field: `${field}.erc20Approval`, chainId: definition.chainId, address: definition.address,
        allowlist: approval.allowlist, maxApprovalWei: approval.maxApprovalWei,
        message: "Review the request to approve any ERC-20 token for this fixed spender." });
      return review;
    });
  } catch (error) { return [{ severity: "blocking", ruleId: "standalone-wallet/invalid-contracts", message: error.message }]; }
}
export function checkStandaloneWalletSource(content, file, manifest) {
  if (!isStandaloneApp(manifest)) return [];
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const issues = []; const hooks = new Set(); const handles = new Set(); let hasWrites = false;
  const walletWrites = new Set(["writeContract", "simulateContract", "sendTransaction", "approveQuote", "approveErc20", "setNftApprovalForAll"]);
  const add = (ruleId, message, node) => issues.push({ severity: "blocking", ruleId, message, file, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  for (const node of source.statements) if (ts.isImportDeclaration(node) && node.moduleSpecifier.text === "@/src/sdk" && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) for (const item of node.importClause.namedBindings.elements) if ((item.propertyName ?? item.name).text === "useFlapSdk") hooks.add(item.name.text);
  const contracts = Array.isArray(manifest.walletContracts) ? manifest.walletContracts : [];
  const approvalIds = new Set(contracts.filter((entry) => entry?.erc20Approval).map((entry) => entry.id));
  const nftApproval = contracts.find((entry) => entry?.erc1155Approval);
  function visit(node) {
    if (ts.isIdentifier(node) && walletWrites.has(node.text)) hasWrites = true;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isAwaitExpression(node.initializer) && ts.isCallExpression(node.initializer.expression) && ts.isPropertyAccessExpression(node.initializer.expression.expression) && node.initializer.expression.expression.name.text === "resolveContract") handles.add(node.name.text);
    if (ts.isCallExpression(node)) {
      const method = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text
        : ts.isElementAccessExpression(node.expression) && ts.isStringLiteralLike(node.expression.argumentExpression)
          ? node.expression.argumentExpression.text : undefined;
      if (nftMethods.has(method) || erc20Methods.has(method)) {
        const arg = node.arguments[0];
        const fields = arg && ts.isObjectLiteralExpression(arg) ? arg.properties : [];
        const name = (prop) => prop.name?.getText(source).replace(/["']/g, "");
        const literal = (key) => {
          const prop = fields.find((entry) => ts.isPropertyAssignment(entry) && name(entry) === key);
          return prop && ts.isStringLiteralLike(prop.initializer) ? prop.initializer.text : undefined;
        };
        const id = literal("contractId");
        if (nftMethods.has(method)) {
          const write = method === "setNftApprovalForAll";
          if (write) hasWrites = true;
          const token = literal("token");
          if (!nftApproval || (id !== undefined && id !== nftApproval.id)
            || (token !== undefined && token.toLowerCase() !== nftApproval.erc1155Approval.allowlist?.[0]?.toLowerCase?.())) {
            add("standalone-wallet/undeclared-erc1155-approval", "Use the fixed market and NFT declared in erc1155Approval.", node);
          }
          if (fields.some((field) => field.name && !["contractId", "token", ...(write ? ["approved"] : [])].includes(name(field)))) {
            add("standalone-wallet/invalid-erc1155-request", "The SDK supplies the operator, transaction and release identity.", node);
          }
        } else if (!approvalIds.size || (id !== undefined && !approvalIds.has(id))) {
          add("standalone-wallet/undeclared-erc20-approval", "Declare erc20Approval on the fixed wallet contract used by the SDK.", node);
        }
      }
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "resolveContract") {
        const id = node.arguments[0]; const declared = (manifest.walletContracts ?? []).flatMap((c) => c.resolvedContracts ?? []);
        if (!id || !ts.isStringLiteral(id) || !declared.some((c) => c.id === id.text)) add("standalone-wallet/undeclared-resolver", "resolveContract requires a declared literal resolver ID.", node);
      }
      if (ts.isIdentifier(node.expression) && hooks.has(node.expression.text)) {
        const arg = node.arguments[0];
        if (!arg || !ts.isObjectLiteralExpression(arg) || !arg.properties.some((p) => ts.isPropertyAssignment(p) && p.name.getText(source).replace(/["']/g, "") === "chainId")) add("standalone-wallet/explicit-chain", "Independent Apps use the shared useFlapSdk({ chainId }) hook.", node);
      }
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "approveQuote"
        && !(Array.isArray(manifest.walletContracts) && manifest.walletContracts.some((entry) => entry?.presaleApproval))) {
        add("standalone-wallet/undeclared-presale-approval", "approveQuote requires a declared presaleApproval policy.", node);
      }
      if (ts.isPropertyAccessExpression(node.expression) && ["writeContract", "simulateContract", "sendTransaction"].includes(node.expression.name.text)) {
        const arg = node.arguments[0];
        if (arg && ts.isObjectLiteralExpression(arg)) {
          const get = (key) => arg.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source).replace(/["']/g, "") === key)?.initializer;
          const target = get("address") ?? get("to"); const contract = get("contract");
          if (contract && ts.isIdentifier(contract) && handles.has(contract.text)) { if (target) add("standalone-wallet/handle-address-override", "Use the genuine resolved handle without an address override.", node); }
          else if (target && !(ts.isStringLiteral(target) || ts.isIdentifier(target))) add("standalone-wallet/dynamic-target", "Dynamic write targets require a reviewed resolveContract handle.", target);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (hasWrites && (!manifest.walletChains?.length || !manifest.walletContracts?.length)) issues.push({ severity: "blocking", ruleId: "standalone-wallet/missing-contracts", message: "Declare walletChains and walletContracts before wallet actions.", file });
  return issues;
}
