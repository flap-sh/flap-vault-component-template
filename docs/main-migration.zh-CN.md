# main 分支整合与发布状态

[English](main-migration.md) · [开发指南](development.zh-CN.md) · [Mini App v2 快速开始](mini-app-v2-quickstart.md)

Vault UI 与 Mini App v2 已统一在官方 `main` 维护，共用一套模板、一个 `@flapsdk/vault-runtime`、公共 UI 和宿主钱包。Vault UI 使用 `vault:*`，独立 v2 App 使用 `app:*`；manifest、身份、权限、上下文和打包证明仍各自独立。

## 0.1.58 模板

[ERC-1155 受控预览](releases/0.1.58.zh-CN.md)支持在正式绑定 Portal 之前使用指定钱包测试授权和撤销。请在核实 npm 版本及源码提交、完成主站和 Workbench 部署后再启用。

## 0.1.57 模板

[ERC-1155 全系列授权](releases/0.1.57.zh-CN.md)要求宿主核验独立小程序发布包，SDK 在写入前实时查询 Workbench 审批。更新主站和 Workbench 依赖前，请核对 npm 实际发布的版本及 gitHead。

## 0.1.56 模板

[Vault Assembly 校验提速](releases/0.1.56.zh-CN.md)适用于已有审批绑定。打包源码 ZIP 前，请先核对 npm 生效版本和对应源码提交。

## 0.1.55 模板与 npm 正式版本

`0.1.55` 模板包含 [Vault 组装校验并行化](releases/0.1.55.zh-CN.md)。发布源码 ZIP 或更新宿主依赖前，从 npm 获取 `latest` 的精确版本和源码提交。

```bash
npm view @flapsdk/vault-runtime@latest version gitHead dist.integrity --json
npm view @flapsdk/vault-runtime dist-tags --json
```

2026-12-09 准备 `0.1.54` 发布时，npm `latest` 为 `0.1.53`，对应官方源码 `9df27fe87fd11373f56ea12093eaf3879fb0465b`。当时的 `next` 为 `0.1.44-next.0`，`routing` 为 `0.1.40-beta.routing.0`。

## 历史状态（2026-11-10，北京时间核对）

| 项目 | 状态 |
| --- | --- |
| 源码分支 | Vault UI 与 Mini App v2 共用官方 `main` |
| BSC 测试网 FSI | [PR #49](https://github.com/flap-sh/flap-vault-component-template/pull/49) 已合并，精确测试网前缀已随 `0.1.42` 发布 |
| 已发布 npm `latest` | `0.1.42`，来源 `686934578ec40aec418484e7c1dac1f6782d598e` |
| 发布时间 | 2026-11-10 15:18:28.268，北京时间 |
| 归档核验 | 共 544,455 字节，公开下载包与已核验发布包逐字一致 |
| npm `next` | `0.1.40-next.4`，未变 |
| npm `routing` | `0.1.40-beta.routing.0`，未变 |
| SDK API / contract | 保持签名和 runtime contract version 1 兼容 |
| 主 CI | [运行 42772645556](https://github.com/flap-sh/flap-vault-component-template/actions/runs/42772645556) 通过 |
| Mini App v2 工作流 | [运行 42772645609](https://github.com/flap-sh/flap-vault-component-template/actions/runs/42772645609) 在 Ubuntu 26.04 安装 Playwright 时失败，App 测试未运行 |
| 消费者上线 | 精确 runtime 依赖、Workbench 校验器/来源输入同步及部署仍待完成 |
| App ZIP 来源 | 必须匹配已发布 latest 身份及当前源码绑定的 E2E 证明 |

见 [0.1.42 已核验发布记录](releases/0.1.42.zh-CN.md)，其中分别记录归档身份与各工作流结果。npm 发布不会升级已部署消费者，也不能证明真实服务响应或浏览器 CORS。接收测试网 artifact 仍须先部署配套宿主 runtime 和接收端校验器。

此前 `0.1.41` 交易回执轮询版本于 2026-11-08 从 `0cbe42b98441937692a3194db23d7c1059c43c71` 发布，其[发布记录](releases/0.1.41.md)继续保留为历史证据。

## 历史状态（2026-11-02 核对）

| 项目 | 状态 |
| --- | --- |
| 源码分支 | Vault UI 与 Mini App v2 共用官方 `main` |
| 模板策略 | [PR #36](https://github.com/flap-sh/flap-vault-component-template/pull/36) 已合并，支持受控 taxed.fun 子域名 query |
| 发布候选 | **`0.1.40`，合并 Mini App 子路由和 taxed.fun 白名单，已发布** |
| 已发布 npm `latest` | `0.1.40`，来源 `79dab6d8e908310fbc5a56492569623e4ee79e2e` |
| npm `next` | `0.1.40-next.4`，本次正式发布必须保持 |
| npm `routing` | `0.1.40-beta.routing.0`，本次正式发布必须保持 |
| SDK API / exports | 新增兼容的 `useMiniAppRouter` 与宿主路由适配器；npm 不包含源码校验器 |
| Workbench 配套策略 | [PR #43](https://github.com/flap-sh/flap-artifact-workbench/pull/43) 尚未合并或部署 |
| App ZIP 来源 | 仍要求精确匹配已发布 latest 身份；`0.1.40` 必须使用其精确已发布源码 |

详见 [0.1.40 发布记录](releases/0.1.40.zh-CN.md)。源码合并、修改版本号或发布 npm 都不会自动升级已部署宿主或批准 artifact。taxed.fun 白名单必须由模板与 Workbench 的配套源码校验器分别生效；只升级 npm SDK 不会部署这些策略。真实接口响应与浏览器 CORS 尚未验证。

## 获取源码与本地开发

使用 Node.js 24 与 Yarn 1.22：

```bash
git clone --branch main https://github.com/flap-sh/flap-vault-component-template.git
cd flap-vault-component-template
yarn install --frozen-lockfile
yarn app:scaffold my-app
yarn dev
```

开发者从模板引入 `@/src/sdk`、`@/src/ui`，不要在 App 目录安装另一套 runtime 或钱包 provider。更新时保留 `src/vaults/{slug}`、artifact ID、不可变 slug 与预览注册；从旧整合分支切换前先保存工作。见[代码复用说明](development.zh-CN.md#哪些代码能直接复用)。

## 过渡期命令行为

| 流程 | 源码 / npm 通道 |
| --- | --- |
| `vault:*` | 官方 `origin/main` / latest |
| `app:*` | 官方 `origin/main` / latest |
| `runtime:package` | 干净且已提交的官方 main / latest，生成的 publishConfig 显式使用 latest |
| `runtime:package:next` | 仅在明确授权预览发布时使用官方 `origin/next` / next |

使用 fork 的维护者设置 `FLAP_TEMPLATE_FRESHNESS_REF=upstream/main`，upstream 必须指向官方 Flap 仓库。App 命令拒绝预览或本地引用及 fork 远端。主 CI 与 App 验证工作流使用 latest。App 工作流运行在官方 main。各通道检查自己的 npm tag。

在官方 main 上，npm 发布前可以运行 App 检查、本地游客/已连接 E2E 和构建。App 源码 ZIP 与普通本地验证要求**精确匹配已发布 latest 版本、真实 gitHead 祖先关系及 runtime、依赖、构建、协议输入**。官方纯文档或开发工具提交可以更新并保留原身份；本地 SDK/工具改动、私有 canary 和伪造证明均不能替代发布。

`0.1.39` 已公开发布到 npm latest，来源 `78c355f080a60770cfd64d71d94c525204d61583`。归档核验与 FSI 上线要求见[0.1.39 历史发布记录](releases/0.1.39.zh-CN.md)。`0.1.38` 的真实 App 打包验证和未发布 runtime 拦截结果保留在[历史发布记录](releases/0.1.38.zh-CN.md)，不改写为 `0.1.39` 证明。新源码 ZIP 必须匹配当前已发布身份和当前源码绑定的 E2E 证明。

## 正式版升级与预览版弃用

**历史快照，核对于 2026-10-23。** 当前 dist-tag 与 0.1.40 发布记录状态以上方记录为准。

`0.1.39` 已发布，维护者仍需在 Workbench、主站精确固定并部署同一 runtime 与配套校验输入：

```bash
yarn add --exact @flapsdk/vault-runtime@0.1.39
```

App 开发者更新已宣布的 main 模板，保留 App 目录和注册，重新生成检查、E2E、打包、验证证明，不需要在 App 目录安装 npm 包。按公告选择正式目标，不要按数字挑最大的历史预发布版。本次迁移无需额外发布 next。

2026-10-23 记录的八个历史 next 已弃用：`0.1.32-next.0`、`0.1.32-next.1`、`0.1.33-next.0`、`0.1.33-next.1`、`0.1.36-next.0`、`0.1.38-next.0`、`0.1.39-next.0`、`0.1.40-next.0`。弃用提示引导升级至 `@flapsdk/vault-runtime@0.1.38` 与配套官方 main 模板。保留旧包下载以兼容现有锁文件。正式版和全部八个弃用标记已通过公开 registry 核实；这不等于消费项目已部署。

## 支持的开发类型不变

新开发支持 Vault UI 和 Mini App v2。Mini App v1 停止新项目开发，已有路由、绑定、runtime 和维护兼容保留。主干整合不自动转换 v1、给 v2 绑定 Token 或合并项目的 Vault/App 身份；Vault UI 与独立 App 仍分别提交和审核。
