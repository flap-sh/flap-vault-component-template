import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { assertAppReleasePolicy, assertAppTemplate, assertOfficialPreviewRemote, assertPreviewPublishedIdentity, assertPublishedRuntimeIdentity, assertPreviewTemplate, templateReleasePolicy } from "./template-release-channel.mjs";

test("stable commands keep main/latest and preview selects the explicit official channel", () => {
  assert.equal(templateReleasePolicy({}).officialRef, "origin/main");
  assert.equal(templateReleasePolicy({}).npmTag, "latest");
  assert.equal(templateReleasePolicy({ FLAP_TEMPLATE_CHANNEL: "next" }).officialRef, "origin/next");
  assert.equal(templateReleasePolicy({ FLAP_TEMPLATE_CHANNEL: "next", FLAP_TEMPLATE_FRESHNESS_REF: "upstream/next" }).npmTag, "next");
  for (const ref of ["HEAD", "origin/main", "origin/random", "origin/feat/mini-app-v2/extra"]) assert.throws(() => templateReleasePolicy({ FLAP_TEMPLATE_CHANNEL: "next", FLAP_TEMPLATE_FRESHNESS_REF: ref }));
  assert.throws(() => templateReleasePolicy({ FLAP_TEMPLATE_CHANNEL: "beta" }));
  assert.throws(() => templateReleasePolicy({ FLAP_TEMPLATE_CHANNEL: "next", FLAP_TEMPLATE_NPM_PACKAGE: "other" }));
});

test("preview refuses forks, local refs, URL credentials and lookalike origins", () => {
  for (const url of ["https://github.com/flap-sh/flap-vault-component-template.git", "git@github.com:flap-sh/flap-vault-component-template.git", "ssh://git@github.com/flap-sh/flap-vault-component-template.git"]) assert.doesNotThrow(() => assertOfficialPreviewRemote(url));
  for (const url of ["https://github.com/0x-sen/flap-vault-component-template.git", "/tmp/repo.git", "https://github.com.evil/flap-sh/flap-vault-component-template", "https://user@github.com/flap-sh/flap-vault-component-template", undefined]) assert.throws(() => assertOfficialPreviewRemote(url));
});

function previewRepository(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flap-preview-identity-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  const write = (file, value) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), value);
  };
  const commit = (message = "update template") => {
    git(["add", "."]);
    git(["-c", "user.name=Test", "-c", "user.email=test@flap.local", "commit", "-m", message]);
  };
  git(["init", "-b", "feat/mini-app-v2"]);
  write("package.json", JSON.stringify({ version: "0.1.36-next.0" }));
  write("src/sdk/client.ts", "export const version = 1;\n");
  write("docs/development.md", "# Preview\n");
  commit("published runtime");
  const publishedHead = git(["rev-parse", "HEAD"]);
  return { root, git, write, commit, identity: () => ({ root, localVersion: "0.1.36-next.0", publishedVersion: "0.1.36-next.0", head: git(["rev-parse", "HEAD"]), publishedHead }) };
}

test("source ZIP provenance retains the exact published next version and real commit ancestry", (t) => {
  const repo = previewRepository(t);
  assert.equal(assertPreviewPublishedIdentity(repo.identity()).status, "exact-published-commit");
  for (const change of [{ publishedVersion: "0.1.33-next.1" }, { publishedHead: "b".repeat(40) }, { publishedHead: undefined }, { head: "a".repeat(40) }, { localVersion: "0.1.36-next.0.canary.abc" }]) {
    assert.throws(() => assertPreviewPublishedIdentity({ ...repo.identity(), ...change }));
  }
  const identity = repo.identity();
  repo.git(["checkout", "--orphan", "unrelated"]);
  repo.commit("same files, unrelated history");
  assert.throws(() => assertPreviewPublishedIdentity({ ...identity, head: repo.git(["rev-parse", "HEAD"]) }), /must contain/);
});

test("official docs and authoring-tool descendants retain the published runtime identity", (t) => {
  const repo = previewRepository(t);
  repo.write("README.md", "SDK 0.1.36-next.0 is published.\n");
  repo.write("docs/development.zh-CN.md", "已发布。\n");
  repo.commit("docs: update release status");
  repo.git(["mv", "docs/development.md", "docs/quickstart.md"]);
  repo.write("scripts/template-release-channel.mjs", "// updated authoring check\n");
  repo.write("agent-contract.json", '{"version":54}\n');
  repo.commit("update official authoring tools");
  const result = assertPreviewPublishedIdentity(repo.identity());
  assert.equal(result.status, "published-runtime-source");
  assert.equal(result.runtimePackageGitHead, repo.identity().publishedHead);
  assert.equal(result.templateGitHead, repo.identity().head);
});

for (const file of ["src/sdk/client.ts", "src/sdk/README.md", "src/ui/Button.tsx", "yarn.lock", "package.json", "tsup.runtime.config.ts", "tsconfig.runtime-package.json", "schemas/manifest.schema.json", "config/mini-app-capability-profiles.json", "scripts/build-runtime-package.mjs", "scripts/runtime-package-mode.mjs", "scripts/vault-package.mjs", "scripts/vault-verify-package.mjs", "scripts/e2e-report-utils.mjs", "scripts/mini-app-capabilities.mjs", "scripts/standalone-app.mjs", "new-runtime-input.ts"]) {
  test(`a docs commit cannot hide changed runtime/build/protocol input: ${file}`, (t) => {
    const repo = previewRepository(t);
    repo.write(file, "changed\n");
    repo.commit("docs: pretend this is documentation");
    assert.throws(() => assertPreviewPublishedIdentity(repo.identity()), /Publish a matching npm next runtime/);
  });
}

test("runtime deletion and moving runtime code into docs still require a release", (t) => {
  const repo = previewRepository(t);
  repo.git(["mv", "src/sdk/client.ts", "docs/client.ts"]);
  repo.commit("move runtime to docs");
  assert.throws(() => assertPreviewPublishedIdentity(repo.identity()), /src\/sdk\/client.ts/);
});

for (const file of ["src/sdk/client.ts", "src/sdk/new file.ts", "scripts/template-release-channel.mjs", "agent-contract.json", "yarn.lock"]) {
  for (const staged of [false, true]) {
    test(`rejects local ${staged ? "staged" : "unstaged/untracked"} runtime/tool edits: ${file}`, (t) => {
      const repo = previewRepository(t);
      repo.write(file, "local edit\n");
      if (staged) repo.git(["add", file]);
      assert.throws(() => assertPreviewPublishedIdentity(repo.identity()), /Restore local runtime\/tool edits/);
    });
  }
}

test("local App source, preview registration and docs remain allowed", (t) => {
  const repo = previewRepository(t);
  repo.write("src/vaults/my-app/Component.tsx", "export default function App() { return null; }\n");
  repo.write("src/vaults/index.ts", "// register App preview\n");
  repo.write("docs/development.md", "Updated docs\n");
  repo.git(["add", "src/vaults/index.ts"]);
  assert.doesNotThrow(() => assertPreviewPublishedIdentity(repo.identity()));
});

test("next source packaging accepts standalone apps and rejects legacy packages", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "flap-app-channel-"));
  try {
    fs.mkdirSync(path.join(root, "src/vaults/example"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.33-next.0" }));
    fs.writeFileSync(path.join(root, "src/vaults/example/manifest.json"), JSON.stringify({ schemaVersion: 2, mode: "mini-app", appModel: "standalone", slug: "example", match: { bindings: [] } }));
    assert.doesNotThrow(() => assertPreviewTemplate(root, "example"));
    assert.throws(() => assertPreviewTemplate(root, "../example"));
    fs.writeFileSync(path.join(root, "src/vaults/example/manifest.json"), JSON.stringify({ mode: "mini-app", match: { bindings: [{ chainId: 56 }] } }));
    assert.throws(() => assertPreviewTemplate(root, "example"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ version: "0.1.32" }));
    assert.throws(() => assertPreviewTemplate(root));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("stable App commands select main/latest and accept 0.1.38 without weakening model checks", (t) => {
  assert.equal(assertAppReleasePolicy({}).officialRef, "origin/main");
  assert.equal(assertAppReleasePolicy({ FLAP_TEMPLATE_FRESHNESS_REF: "upstream/main" }).npmTag, "latest");
  for (const env of [{ FLAP_TEMPLATE_CHANNEL: "next" }, { FLAP_TEMPLATE_FRESHNESS_REF: "HEAD" }, { FLAP_TEMPLATE_FRESHNESS_REF: "origin/feat/mini-app-v2" }, { FLAP_TEMPLATE_NPM_PACKAGE: "other" }]) {
    assert.throws(() => assertAppReleasePolicy(env), /require the official main/);
  }
  const repo = previewRepository(t);
  repo.write("package.json", JSON.stringify({ version: "0.1.38" }));
  repo.write("src/vaults/example/manifest.json", JSON.stringify({ schemaVersion: 2, mode: "mini-app", appModel: "standalone", slug: "example", match: { bindings: [] } }));
  assert.doesNotThrow(() => assertAppTemplate(repo.root, "example"));
  assert.throws(() => assertAppTemplate(repo.root, "../example"));
  repo.write("src/vaults/example/manifest.json", JSON.stringify({ mode: "mini-app", match: { bindings: [{ chainId: 56 }] } }));
  assert.throws(() => assertAppTemplate(repo.root, "example"), /standalone/);
  for (const version of ["0.1.40-next.0", "0.1.38-canary.abc", "0.01.38", "invalid"]) {
    repo.write("package.json", JSON.stringify({ version }));
    assert.throws(() => assertAppTemplate(repo.root), /stable template version/);
  }
});

test("stable App ZIPs require the exact published latest identity before submission", (t) => {
  const repo = previewRepository(t);
  repo.write("package.json", JSON.stringify({ version: "0.1.38" }));
  repo.commit("stable runtime");
  const identity = { root: repo.root, channel: "latest", localVersion: "0.1.38", publishedVersion: "0.1.38", head: repo.git(["rev-parse", "HEAD"]), publishedHead: repo.git(["rev-parse", "HEAD"]) };
  assert.equal(assertPublishedRuntimeIdentity(identity).status, "exact-published-commit");
  for (const changes of [{ publishedVersion: "0.1.37" }, { publishedVersion: "0.1.40-next.0" }, { channel: "next" }, { publishedHead: undefined }, { publishedHead: "a".repeat(40) }]) {
    assert.throws(() => assertPublishedRuntimeIdentity({ ...identity, ...changes }));
  }
  repo.write("docs/development.md", "Stable docs\n");
  repo.commit("update docs");
  assert.equal(assertPublishedRuntimeIdentity({ ...identity, head: repo.git(["rev-parse", "HEAD"]) }).status, "published-runtime-source");
  repo.write("src/sdk/client.ts", "changed runtime\n");
  repo.commit("runtime update");
  assert.throws(() => assertPublishedRuntimeIdentity({ ...identity, head: repo.git(["rev-parse", "HEAD"]) }), /matching npm latest runtime/);
});

function stableLauncherRepository(t) {
  const repo = previewRepository(t);
  const publishedPackage = {
    version: "0.1.42",
    scripts: { ci: "yarn lint && yarn typecheck", build: "next build" },
    dependencies: { react: "19.2.0" },
  };
  repo.write("package.json", JSON.stringify(publishedPackage));
  repo.commit("publish stable runtime");
  const publishedHead = repo.git(["rev-parse", "HEAD"]);
  const launcherPackage = {
    ...publishedPackage,
    scripts: {
      ...publishedPackage.scripts,
      ci: `yarn test:launcher-source && ${publishedPackage.scripts.ci}`,
      "launcher:check-source": "node scripts/launcher-check-source.mjs",
      "launcher:package": "node scripts/launcher-check-source.mjs --package",
      "test:launcher-source": "node --test scripts/launcher-check-source.test.mjs",
    },
  };
  return {
    ...repo,
    launcherPackage,
    identity: () => ({
      root: repo.root,
      localVersion: publishedPackage.version,
      publishedVersion: publishedPackage.version,
      head: repo.git(["rev-parse", "HEAD"]),
      publishedHead,
    }),
  };
}

test("stable App packaging retains the published identity after the Launcher examples and checks land", (t) => {
  const repo = stableLauncherRepository(t);
  repo.write("examples/launcher-local/demo/Component.tsx", "export default () => null;\n");
  repo.write("examples/launcher-runtime/demo/manifest.json", "{}\n");
  repo.write("examples/launcher-runtime/launcher-demo.svg", "<svg/>\n");
  repo.write("examples/launcher-runtime/launcher-create-schema.example.json", '{"chainSchema":{"description":"Launcher guide example","fields":[],"isArray":false}}\n');
  repo.write("package.json", JSON.stringify(repo.launcherPackage));
  assert.throws(() => assertPublishedRuntimeIdentity(repo.identity()), /Restore local runtime\/tool edits/);
  repo.commit("add Launcher authoring examples and checks");

  const identity = repo.identity();
  assert.deepEqual(assertPublishedRuntimeIdentity(identity), {
    status: "published-runtime-source",
    templateGitHead: identity.head,
    runtimePackageGitHead: identity.publishedHead,
  });
});

for (const [description, change] of [
  ["dependency", (manifest) => { manifest.dependencies = { react: "18.3.1" }; }],
  ["build script", (manifest) => { manifest.scripts.build = "node other-build.mjs"; }],
  ["Launcher command", (manifest) => { manifest.scripts["test:launcher-source"] = "node other-test.mjs"; }],
  ["Launcher package command", (manifest) => { manifest.scripts["launcher:package"] = "node other-package.mjs"; }],
  ["CI steps", (manifest) => { manifest.scripts.ci = "yarn test:launcher-source && yarn lint"; }],
]) {
  test(`stable Launcher authoring changes cannot hide a changed ${description}`, (t) => {
    const repo = stableLauncherRepository(t);
    change(repo.launcherPackage);
    repo.write("package.json", JSON.stringify(repo.launcherPackage));
    repo.commit(`also change ${description}`);
    assert.throws(() => assertPublishedRuntimeIdentity(repo.identity()), /matching npm latest runtime.*package\.json/);
  });
}

test("the Launcher exception excludes declarations, unrelated JSON and other example directories", (t) => {
  const repo = stableLauncherRepository(t);
  repo.write("examples/launcher-runtime/global.d.ts", "declare const example: string;\n");
  repo.write("examples/launcher-runtime/demo/launcher-create-schema.example.json", "{}\n");
  repo.write("examples/other/demo/Component.tsx", "export default () => null;\n");
  repo.commit("add files outside the Launcher example boundary");
  assert.throws(() => assertPublishedRuntimeIdentity(repo.identity()), (error) => {
    assert.match(error.message, /examples\/launcher-runtime\/demo\/launcher-create-schema\.example\.json/);
    assert.match(error.message, /examples\/launcher-runtime\/global\.d\.ts/);
    assert.match(error.message, /examples\/other\/demo\/Component\.tsx/);
    return true;
  });
});

test("routing requires explicit separate App/runtime workflows and the official ref", (t) => {
  const env = { FLAP_TEMPLATE_CHANNEL: "routing", FLAP_TEMPLATE_WORKFLOW: "runtime" };
  assert.deepEqual(templateReleasePolicy(env), { channel: "routing", npmTag: "routing", officialRef: "origin/feat/mini-app-routing", packageName: "@flapsdk/vault-runtime" });
  assert.equal(assertAppReleasePolicy({ ...env, FLAP_TEMPLATE_WORKFLOW: "app", FLAP_TEMPLATE_FRESHNESS_REF: "upstream/feat/mini-app-routing" }).npmTag, "routing");
  for (const change of [{ FLAP_TEMPLATE_WORKFLOW: undefined }, { FLAP_TEMPLATE_WORKFLOW: "other" }, { FLAP_TEMPLATE_FRESHNESS_REF: "origin/main" }, { FLAP_TEMPLATE_FRESHNESS_REF: "origin/next" }, { FLAP_TEMPLATE_FRESHNESS_REF: "HEAD" }, { FLAP_TEMPLATE_FRESHNESS_REF: "origin/feat/mini-app-routing/extra" }, { FLAP_TEMPLATE_NPM_PACKAGE: "other" }]) assert.throws(() => templateReleasePolicy({ ...env, ...change }));
  assert.throws(() => assertAppReleasePolicy(env), /official main/);
  const repo = previewRepository(t);
  repo.write("package.json", JSON.stringify({ version: "0.1.40-beta.routing.0" }));
  const app = { ...env, FLAP_TEMPLATE_WORKFLOW: "app" };
  repo.write("src/vaults/example/manifest.json", JSON.stringify({ schemaVersion: 2, mode: "mini-app", appModel: "standalone", slug: "example", match: { bindings: [] } }));
  assert.doesNotThrow(() => assertAppTemplate(repo.root, "example", app));
  assert.throws(() => assertAppTemplate(repo.root, "../example", app), /standalone/);
  repo.write("src/vaults/example/manifest.json", JSON.stringify({ mode: "mini-app", match: { bindings: [{ chainId: 56 }] } }));
  assert.throws(() => assertAppTemplate(repo.root, "example", app), /standalone/);
  assert.throws(() => assertAppTemplate(repo.root), /stable template version/);
  assert.throws(() => assertPreviewTemplate(repo.root), /next template/);
  for (const version of ["0.1.39", "0.1.40-next.4", "0.1.40-beta.routing.0.canary.abc", "0.1.40-beta.routing.00", "0.1.40-routing.0"]) {
    repo.write("package.json", JSON.stringify({ version }));
    assert.throws(() => assertAppTemplate(repo.root, undefined, app), /published beta.routing/);
  }
});

function routingIdentityRepository(t) {
  const repo = previewRepository(t);
  repo.write("package.json", JSON.stringify({ version: "0.1.40-beta.routing.0" }));
  repo.commit("published routing runtime");
  const publishedHead = repo.git(["rev-parse", "HEAD"]);
  return { ...repo, identity: () => ({ root: repo.root, channel: "routing", localVersion: "0.1.40-beta.routing.0", publishedVersion: "0.1.40-beta.routing.0", head: repo.git(["rev-parse", "HEAD"]), publishedHead }) };
}

test("routing App identity accepts exact publication plus committed authoring descendants only", (t) => {
  const repo = routingIdentityRepository(t);
  assert.equal(assertPublishedRuntimeIdentity(repo.identity()).status, "exact-published-commit");
  for (const change of [{ publishedVersion: "0.1.40-beta.routing.1" }, { publishedHead: "f".repeat(40) }, { localVersion: "0.1.40-next.4" }, { localVersion: "0.1.40-beta.routing.0.canary.abc" }, { publishedHead: undefined }]) assert.throws(() => assertPublishedRuntimeIdentity({ ...repo.identity(), ...change }));
  repo.write("scripts/app-command.mjs", "// official authoring-only workflow\n");
  repo.write("scripts/template-release-channel.mjs", "// official policy\n");
  repo.commit("official authoring workflow");
  assert.equal(assertPublishedRuntimeIdentity(repo.identity()).status, "published-runtime-source");
  repo.write("src/vaults/example/Component.tsx", "export default () => null;\n");
  assert.doesNotThrow(() => assertPublishedRuntimeIdentity(repo.identity()));
  repo.write("scripts/app-command.mjs", "// uncommitted policy change\n");
  assert.throws(() => assertPublishedRuntimeIdentity(repo.identity()), /Restore local runtime\/tool edits/);
});

for (const file of ["src/sdk/client.ts", "src/ui/Button.tsx", "package.json", "yarn.lock", "tsup.runtime.config.ts", "schemas/manifest.schema.json", "scripts/build-runtime-package.mjs", "scripts/runtime-package-mode.mjs", "scripts/vault-package.mjs", "scripts/vault-verify-package.mjs", "scripts/e2e-report-utils.mjs", "scripts/mini-app-capabilities.mjs", "scripts/standalone-app.mjs"]) {
  test(`routing App identity cannot hide a protected input change: ${file}`, (t) => {
    const repo = routingIdentityRepository(t);
    repo.write(file, "changed protected input\n"); repo.commit("not just authoring");
    assert.throws(() => assertPublishedRuntimeIdentity(repo.identity()), /matching npm routing runtime/);
  });
}
