# Vault 本地证明 Canary

模板的本地开发页可在隔离窗口测试 BLS12-381 Groth16 的存入与退出证明。正式集成使用 Flap 宿主批准的 Vault 操作。

## 本地启动

先安装模板依赖。将已收到的 prover Demo ZIP 路径交给 `unzip`，从 ZIP 中只提取四个证明资源。使用绝对目录启动回环地址的开发服务。

```sh
yarn install --frozen-lockfile
assets_dir="$(mktemp -d)"
unzip -j /path/to/prover-demo.zip '*/artifacts/memo-bls12381-16.wasm' '*/artifacts/memo-bls12381-16.zkey' '*/artifacts/memo-bls12381-16.vkey.json' '*/artifacts/snarkjs.min.js' -d "$assets_dir"
FLAP_LOCAL_VAULT_PROVER_DIR="$assets_dir" yarn dev --hostname 127.0.0.1
```

打开 `http://127.0.0.1:3000/example?localProver=1&lang=zh`，选择存入或退出，再从隔离窗口导入测试向量 JSON，点击生成。模板自己的预览页会显示公开证明。`requestLocalVaultProof` 仅供该本地开发预览使用。

## Vault UI 调用

在 `manifest.localVaultActions` 声明组件用到的操作。Flap 宿主按操作、组件和链上部署逐项审批。复抽需单独声明 `redraw` 并获批。

```tsx
const { executeLocalVaultAction } = useFlapSdk();

async function handleDraw() {
  const result = await executeLocalVaultAction?.("draw");
  return result?.status;
}
```

从用户点击处理函数发起操作。SDK 返回 `{ kind, status }`。待确认或状态未知时，按 Flap 宿主显示的原交易进度处理。

模板预览从本地测试向量读取输入，在独立的浏览器沙箱内加载经过哈希校验的证明资源并验证输出。票据私钥和 witness 由隔离窗口处理。实际交易由已接入对应部署的 Flap 宿主完成。

Canary `.tgz` 用于安装到隔离的消费者环境联调。`yarn runtime:pack:canary` 从干净的功能分支提交生成该归档。正式 Vault 源码 ZIP 沿用官方 `main` 和 npm `latest` 的版本及来源校验。
