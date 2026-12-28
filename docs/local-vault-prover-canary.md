# Vault 本地证明 Canary

此功能供开发分支测试 BLS12-381 Groth16 的存入与退出证明。模板预览宿主提供隔离窗口，Vault 组件通过共有 SDK 请求公开证明。

## 本地启动

先安装模板依赖。将已收到的 prover Demo ZIP 路径交给 `unzip`，从 ZIP 中只提取四个证明资源。使用绝对目录启动回环地址的开发服务。

```sh
yarn install --frozen-lockfile
assets_dir="$(mktemp -d)"
unzip -j /path/to/prover-demo.zip '*/artifacts/memo-bls12381-16.wasm' '*/artifacts/memo-bls12381-16.zkey' '*/artifacts/memo-bls12381-16.vkey.json' '*/artifacts/snarkjs.min.js' -d "$assets_dir"
FLAP_LOCAL_VAULT_PROVER_DIR="$assets_dir" yarn dev --hostname 127.0.0.1
```

打开 `http://127.0.0.1:3000/example?localProver=1&lang=zh`，选择存入或退出，再从隔离窗口导入测试向量 JSON，点击生成。预览页显示公开证明。修改自己的 Vault UI 后，可以在已注册的 `/{folderName}?localProver=1` 预览里调用同一个 SDK。

## Vault UI 调用

```tsx
const sdk = useFlapSdk();
const requestProof = sdk.requestLocalVaultProof;

// 在用户触发的点击处理函数中调用。
if (requestProof) {
  const { root, nullifier, proofBytes } = await requestProof("shield");
  // ABI 的 uint256 字段用 BigInt(root) 和 BigInt(nullifier)。
  const proof = { root: BigInt(root), nullifier: BigInt(nullifier), proofBytes };
  // 在测试 UI 中展示 proof，或用作后续测试交易的参数。
}
```

`requestLocalVaultProof("exit")` 请求退出证明。返回值还包含五个十进制字符串形式的 `publicSignals`。用户取消、宿主未启用或请求失败时，UI 应展示相应状态。在支持该 API 的 SDK 中，宿主未启用时该方法为 `undefined`。

宿主在独立的浏览器沙箱内加载校验过哈希的证明资源，从本地文件读取测试向量并验证输出。SDK 调用只接受操作类型，票据私钥和 witness 由隔离窗口处理。模板示例只展示公开结果。部署、链上 Vault 状态联调和正式上线需要对应宿主另外提供支持。

Canary `.tgz` 用于安装到隔离的消费者环境联调。`yarn runtime:pack:canary` 从干净的功能分支提交生成该归档。正式 Vault 源码 ZIP 沿用官方 `main` 和 npm `latest` 的版本及来源校验。
