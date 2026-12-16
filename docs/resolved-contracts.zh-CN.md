# Vault 动态地址声明（v1）

GT 的通用方案使用 factory binding 下的 `resolvedContracts`：声明 Vault 的地址查询方法、目标允许调用的方法、金额上限及固定校验条件。完整格式和示例见 [英文说明](resolved-contracts.md)。`sdk.withdrawNftAccount` 专用入口继续提供 NULL 提币的部署锁定和资金转出结果验证；通用路径现允许经过人工审核、明确声明的 `execute`。

查询方法必须已经存在于 Vault，至少接收一个参数且只返回一个 address；返回 tuple 的 NULL `item(id)` 不符合这个格式。因此通用能力不需要修改平台合约，但每个接入项目必须有符合要求的查询入口。

组件先 `await sdk.resolveContract("声明id", [参数])`，再把返回的原始 handle 传给 simulateContract/writeContract 的 contract 字段。禁止克隆、伪造、跨 Provider 复用或同时传 address。SDK 在发送前重新查询地址、校验代码/权限/收款人/余额，模拟后再次校验，并核对当前钱包和网络。命中失败条件时不发送交易。

限制包括：固定方法 selector；仅 factory binding 的 `resolvedContracts[].allow` 中明确声明、经人工审核的字面方法名 `execute` 可以携带动态 bytes（包括 tuple/array），且必须通过真实 handle 调用。其他写方法仍禁止动态 bytes，executeCall、executeBatch、multicall、delegatecall、approve 和管理方法仍被禁止；默认不允许附带原生币，开启 payable 必须声明单笔 maxValueWei；校验只支持 owner、ownerOf、recipient、balance 四种固定结构，不接受任意表达式。可选代码哈希及 EIP-6551 代理/实现哈希约束。代理形状不等于可信来源，所有方法的实际语义仍要对照源码。

`execute` 的审核必须覆盖内部目标地址、calldata/selector、operation、金额/value 及合约自身权限。SDK 只校验外层 ABI 和声明的固定条件，不解析或限制内部 calldata；`maxValueWei` 只限制交易外层 value。原始地址请求仍保留 NULL 四参数 execute 拦截和 EIP-6551 目标限制。未声明的重载、伪造/过期 handle 或同时传 address 仍会失败。

Workbench 完整展示声明并强制进入人工审核；声明本身不是批准。生产宿主必须核对 artifact 的内容哈希、factory 绑定和链上合约来源及升级权限。通用能力不会消除 Vault 升级/RPC 信任，也无法阻止签名窗口或上链前发生的变化；关键权限必须由目标合约执行。

生产默认严格限制原始地址写入。模板及 Workbench 预览用 warn 模式提示旧动态地址路径，检查器输出迁移警告；发布前需改为 handle。旧 SDK 会拒绝加载声明了通用能力的 UI。Provider 仅从 host 入口导出，组件不可导入。`0.1.36` 已引入这个经审核的 execute 例外，`0.1.35` 不支持；接收此类 UI 前须同步两个宿主的兼容正式依赖版本。`0.1.37` IPFS 发版保持这一范围。后续运行时修改仍先用同一份私有 canary 验证两个宿主。无需新增 manifest 字段，schema、源包格式及 runtime contract 版本不变。

自动测试覆盖规则、handle、状态变化、检查器及真实 React Provider 接线（链客户端为模拟）。真实项目还需针对实际部署补 fork 验证；当前不批准任何 NULL 部署，也不修改 NULL 合约。

## Vault 组装的代码校验

启用 `vault-assembly-v1` 时，SDK 在每轮校验的同一区块并行核对合约绑定、代币状态和额度。已知地址的代码哈希通过只读 `eth_call` 批量执行 `EXTCODEHASH` 获取，再与宿主提供的审核值比对。SDK 仍会核对代理槽、Beacon 和实际实现。项目方无需部署辅助合约或修改 UI。节点不支持或调用失败时，SDK 在同一区块回退到 `eth_getCode`。合约无代码、哈希列表格式错误或哈希不匹配时会阻止操作。每次写入仍重新校验。

## TAPEX Next v1.3 接入

沿用 `vault-assembly-v1`。在 `VaultABI.ts` 和 `allow` 中填入实际部署版本的 ABI，并用原始 handle 模拟和写入。v1.3 的九项写入均传零原生币。两种批领的 selector 沿用原值，v1.3 返回元组末尾依次增加 `minerBurnAmounts`、`minerPayoutWads`、`totalMinerBurn`。每个 selector 声明一套返回 ABI，旧产物继续使用旧版本。完整方法签名见[英文说明](resolved-contracts.md#tapex-next-v13)。

- 从 `@/src/sdk` 导入 `encodeVaultAssemblyFarmCode`，传入正好 8 个 UTF-8 字节的公开矿场编号。返回的 `code` 用于 `bytes8` 参数，`id` 用于数字型矿场 ID，包括 `claimRewards` 的矿场列表。加入矿场前，检查矿机归当前钱包所有、已验证且未挂牌，并展示一小时锁定时间和矿场当前等级的场主抽成（F009）。
- `claimMany` 的矿机列表和 `claimRewards` 的矿机、质押、矿场列表分别最多传 20 项。`claimRewards` 的 `account` 必须是当前连接钱包。有领取衰减时，签名前用 `previewClaimRewards` 的 `nextPayout` 和 `nextBurn` 展示预计到账和销毁数量，并提示领取后续到账比例会降低，扣减部分会销毁。确认后可用 `RewardsClaimed` 或 `MinerBatchClaimed` 事件显示实际结果。若使用签名前的数据，标明是预计值。
- `checkpoint` 的 `maxSteps` 范围为 1–200，`checkpointFarmStats` 为 1–100。将已部署合约的 `CheckpointRequired` 错误 ABI 加入 SDK 请求。SDK 保留自定义错误 ABI 供解码，并按已审核的函数 ABI 发起调用。遇到 `CheckpointRequired` 时先让用户确认推进结算，收到成功回执后读取实际 `asOf` 和结算状态。若更新后的 `complete=false`，展示已推进的部分进度。重新读取预览并按需更新价格证明，随后提供重试入口。
- `clearExpiredTapeout` 无调用者权限限制，过期条件由合约校验。页面从当前钱包的组装流程清理承诺时，将该钱包作为 `designer`。
- 质押和销毁用同一份 `proof` 调用 `previewParticipation` 和提交交易。按用户接受的滑点从预览结果计算 `minPower`，签名前展示项目币扣款和预计新增基础算力。提示本金锁到期，解锁时间向上取整到整点。销毁会将币转入 `DEAD`，确认后无法撤回。`amount` 和 `minPower` 必须为正数，`amount` 按项目币最小单位填写，分别是质押第 3 参和销毁第 2 参。额度不足时，仅向已审核的 Runtime 申请本次操作所需的额度，授权成功后重新读取额度。
- 币本位的 `proof` 使用 `0x`。U 本位算力使用入场价（F023）。确认授权后再获取价格证明，超过 40 秒时重新获取。刷新改变用户确认条件时，重新展示供用户确认。SDK 在签名前调用已审核合约进行模拟，价格证明由合约验证。收到成功回执后再刷新相关状态和余额。

模板检查器、Workbench 检查器和宿主 SDK 须同步到兼容版本。用实际 v1.3 源包重建，对新产物的 manifest 和组件摘要、部署绑定、合约和实现代码重新审核。SDK 测试覆盖写入规则，页面预览、价格证明和实际余额仍需结合 TAPEX v1.3 的源包和部署验证。
