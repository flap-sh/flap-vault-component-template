# Mini App 钱包签名本地联调

此分支提供宿主和签名页的本地联调示例。Mini App 调用固定用途接口，钱包确认页和 Worker 在宿主侧运行。

## Tom 本地怎么测

切到 `feat/quantum-signing-preview`，用 Node.js 24 从仓库根目录运行：

```sh
node examples/message-signing-preview/serve.mjs
```

用安装了浏览器钱包的 Chrome 打开 http://127.0.0.1:32228。选择一个无资产的临时钱包，手动切到 BNB Smart Chain Testnet（97），点 **Open signing window**。确认独立页面显示测试文案并点 **Request wallet signature**。钱包仅请求消息签名。关闭签名窗口后，示例页面显示测试指纹。

- 同一钱包连续打开两次，比较两次公开指纹。换浏览器或设备也重复一次。
- 分别检查拒签、关闭弹窗、错误网络和签名中途换账户。应返回对应状态，页面不会显示新指纹。
- 从开发者工具验证 Mini App 收到的结果只有状态和原始签名，示例页面仅显示本地计算的测试指纹。请反馈钱包名称、版本、是否恢复出同一指纹。请勿发送原始钱包签名、seed 或私钥。

## SDK 调用示例

```js
import { sdk } from "./sdk.mjs";

const result = await sdk.signing.open(); // 用户点击后调用
if (result.status === "ready") processTestSignature(result.signature);
```

示例接口由本地宿主演示提供。合约读写仍由现有 Flap SDK 负责。签名页使用独立 loopback origin，使用固定文案和 `personal_sign`，宿主返回原始测试签名，示例页面自行计算 SHA-256 指纹。测试文案、链和指纹与 Quantum Butterflies 资产密钥派生隔离。这份原型用于验证钱包签名稳定性与宿主通信，WOTS 承诺、存量 NFT 恢复及 Q-02 操作状态需要用 Tom 的实现另行联调。

```sh
node --test examples/message-signing-preview/protocol.test.mjs
```

## 交付顺序

1. Tom 先从分支跑本地示例。确认签名稳定性后，对齐正式消息样例、链与合约范围，联调旧 NFT 恢复、失败重试和换设备。
2. 本地验收通过后制作测试包，配套测试宿主验证实际 App 路径。
3. 测试包通过并完成安全复核后，再安排正式包和正式宿主部署。

## 在自己的 Mini App 中使用 Canary

单独的演示只是签名链路自检。实际联调切到 `feat/quantum-signing-preview`，安装同一提交生成的私有 npm tarball：

```sh
yarn install --frozen-lockfile
yarn add --dev --exact /absolute/path/to/flapsdk-vault-runtime-0.1.52-canary.<commit>.tgz
```

在项目的独立 Mini App 组件中保留模板的 SDK import：

```tsx
import { useMiniAppSdk } from "@/src/sdk";

// Inside the component:
const { signing } = useMiniAppSdk();
// On a user click:
const result = await signing?.open();
```

分别启动本地签名页和模板预览。在命令里填写自己 App 的 manifest slug。

```sh
node examples/message-signing-preview/serve.mjs
```

```sh
FLAP_PREVIEW_INSTALLED_RUNTIME=1 NEXT_PUBLIC_FLAP_LOCAL_SIGNING_SLUG=your-app-slug yarn dev --hostname 127.0.0.1 --port 3000
```

必须通过 `http://127.0.0.1:3000/<本地预览路径>` 打开。连接 BSC 测试网空钱包，并在独立签名页使用同一个账户。预览只为指定 App 开启能力，guest/connected fixture 不启用签名。生产宿主未接入时 `signing` 为 undefined。

`ready` 返回未改动的测试签名，适合验证 Tom 的组件、已安装 SDK 和签名宿主之间的完整调用链。固定测试文本和签名指纹与实际 NFT 密钥分开。真正的 WOTS 恢复、操作签名、Q-02 和正式包另行验收。私有 Canary 通过文件安装，只用于开发联调。
