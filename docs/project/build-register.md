## 2027-01-02｜R-88：holder RPC 错误不能被压成普通 Error，必须保留 JSON-RPC / 响应完整性边界

**本轮最高价值缺口**：重新核实 PR #23 当前 HEAD 后，发现现有 server/holders.js::rpcCall() 直接执行 r.json()，再把 j.error.message 压成普通 Error。这会丢掉 JSON-RPC error code，也无法区分 Cloudbreak/Agave 的方法错误（例如 -32601）、索引覆盖问题（例如 -32010）和 HTTP 200 但响应体不完整/非法 JSON 的情况。

**外部协议依据**：Solana Foundation 2026-12 RPC 2.0 资料确认：Agave v5.0 将把 getProgramAccounts、getTokenAccountsByOwner、getTokenSupply 等读方法移到 Cloudbreak；应用应请求 confirmed。Cloudbreak partial index 可能让真实账户表现为 null / 0，而未注册的方法返回 -32601；因此应用不能把这些结果解释成“无 holder/余额为 0”。RPC 2.0 的迁移计划仍未完全在主网完成，属于当前必须准备的兼容边界，而非本轮声称的主网故障。 citeturn352928news0turn352928search3turn352928search4

**原始源码依据**：holders.js 的 seedBook() 已使用 confirmed，但 rpcCall() 原先只返回 j.result，错误信息没有 code/kind；r.json() 对 HTTP 200 的不完整响应直接抛解析异常，业务层无法判断这是 transport/response-integrity failure。

**原位修正**：
1. server/holders.js 新增 parseRpcResponse(text,httpStatus)：保留 rpcKind=RPC_JSON_ERROR、rpcCode、HTTP status；没有 result 或 JSON 非法则标记 RPC_INVALID_RESPONSE。
2. rpcCall() 将 fetch/transport 失败标记 RPC_TRANSPORT_ERROR，并改为先读取文本再经过统一解析；没有新增 RPC client、provider、状态机或 holder ledger。
3. 新增 test/holder-rpc-response.test.mjs，覆盖 -32601、-32010、HTTP 200 malformed/incomplete JSON、无 result，以及正常 result。
4. 将该回归纳入现有 Node test 命令。

**可复现反例**：
- -32601 Method not found：旧代码只产生普通 Error，无法在业务层区分“RPC 方法不可用”与一般网络失败。
- -32010 Program is not indexed：旧代码同样丢失 code；如果上层继续把空/失败结果当 holder absence，会产生错误事实。
- HTTP 200 + {"result":：旧代码直接 JSON parse error，没有统一的 response-integrity 类型。
- JSON-RPC {jsonrpc,id} 无 result/error：旧代码返回 undefined，存在把异常响应继续向 seed 逻辑传递的风险；现在 fail closed。

**证据等级**：
- RPC 2.0 官方协议变化：EXTERNAL_SOURCE_OBSERVED。
- holder response classification：CODE_COMMITTED。
- offline regressions：TEST_COMMITTED。
- 最新 GitHub Actions for commit 1aa9f4b2：当前查询尚无 workflow run，故 CI=UNKNOWN/PENDING。
- 真实 Cloudbreak endpoint replay：UNKNOWN。
- 真实主网 holder snapshot：UNKNOWN。
- inventory/cost basis/PnL/cross-Mint control：UNKNOWN。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

**重要边界**：本轮没有把 partial-index 的 null/0 自动转成 UNKNOWN 数据对象；当前修改只是确保 RPC failure/invalid response 不会被压成无上下文的 Error。真正的 seed 业务状态仍需下一步检查：在 seedOne() 失败后是否应保留明确的 seedCoverage=UNKNOWN/PARTIAL 诊断，而不是仅依赖 seedFail。

**下一阻断 / 可证伪条件**：取得新 HEAD CI 后，在不启动 Blix server、不连接 live RPC 的前提下，进一步构造现有 seedBook() 的最小 failure fixture：-32601、-32010、getAccountInfo value:null、getProgramAccounts partial/empty response。验证旧 holder book 不被清零、supplyBasis 不被伪造，并让 AI capability 看到明确 UNKNOWN/PARTIAL，而不是“0 holder”。真实 Cloudbreak endpoint 仅在后续有明确只读授权和可控成本时验证。

## 2026-12-29｜R-65：RPC 2.0 迁移下 holder seed 不应使用 processed commitment

**本轮最高价值缺口**：重新核对当前 PR #23 HEAD 的 holder seed 路径后，确认 `server/holders.js::seedBook()` 对 `getAccountInfo`、`getTokenSupply`、`getProgramAccounts` 均显式请求 `commitment: "processed"`。Solana Foundation 于 2026-12 发布的 RPC 2.0 / Agave RPC Removal 计划明确：Agave v5.0 将移除 31 个 read methods；其中 `getProgramAccounts`、`getTokenAccountsByOwner`、`getTokenSupply` 等迁移到 Cloudbreak，RPC 2.0 对多数 moved reads 默认不接受 `processed`，建议 hosted-RPC 应用请求 `confirmed`。该计划尚未完全发布，故这是已证实的近期兼容性风险，不是当前主网故障。 citeturn962567search1turn962567search4

**原始源码依据**：当前 `holders.js::seedBook()` 的三次 seed read 均使用 `processed`；seed 失败时不会用新数据覆盖旧 book，但初次/部分 seed 仍可能直接进入失败/UNKNOWN。当前 getProgramAccounts 官方文档仍支持 processed/confirmed/finalized；本修正不是因为 processed 今天无效，而是为 RPC 2.0 的迁移兼容收紧 read consistency。 citeturn962567search0turn962567search2

**原位修正**：仅将现有 holder seed 的三个 RPC read commitment 从 `processed` 改为 `confirmed`；不新增 RPC、采集器、状态机、数据库或 provider。commit `de0545e954221b48b0afbc298b917be8bf09aa18`。

**反例**：未来 Agave v5.0/Cloudbreak endpoint 对 `processed` 返回 `-32602` 时，旧代码会把合法的 holder seed 当成失败；而 partial Cloudbreak index 还可能让真实账户表现为 null/0，因此任何 RPC error 或 index coverage 问题都不能升级为“没有 holder”。Solana Foundation 明确要求将 `-32601`、`-32010` 与 partial-index null/0 区分处理。 citeturn962567search1turn962567search7

**证据等级**：源码修正 = CODE_COMMITTED；GitHub tests run #52505479370 = 当前执行中，尚未宣称 PASS；真实 RPC 2.0/Agave v5.0 主网兼容 = UNKNOWN；真实 partial-index 行为 = UNKNOWN。没有 live Blix server/RPC 启动。

**未验证部分**：本轮没有改造错误码语义，也没有证明任何具体 provider 已进入 Cloudbreak。当前最大的后续问题是：`-32601`、`-32010`、partial-index null/0 是否会在现有 seed 路径中被明确保留为 UNKNOWN/PARTIAL，而不会被业务层解释为零余额/无 holder。

**下一阻断/可证伪条件**：在现有 holder seed 模块内增加最小离线 RPC 反例测试，覆盖 `-32601`、`-32010`、partial account null/0，并检查失败后旧 book 不被清零、`supplyBasis` 不被伪造；随后再用一个真实 RPC 2.0/Cloudbreak endpoint 做只读验证。不要新增第二套 holder ledger。

## 2026-12-28｜R-64：否证当前 block-order replay：transactionIndex 读取存在真实运行时变量错误

**本轮最高价值缺口**：在重新核实 PR #23 当前 HEAD `3337557a` 后，发现之前 R-86 所记录的 block-order protection 实际源码仍有一个未被 CI 捕获的变量错误：`recordBlockTransactionOrder()` 在遍历 `txs[index]` 时读取了不存在的 `tx` 变量。因为最新 HEAD 没有新的 GitHub Actions run，这个问题一直停留在源码层，不能把旧的“order regression 已通过”叙述当作当前事实。

**原始源码依据**：`server/economic-events.mjs::recordBlockTransactionOrder()` 原为 `Number.isInteger(tx?.transaction?.transactionIndex)`；该函数实际循环变量只有 `index` 和 `txs`。因此任何调用都会在到达 transactionIndex 读取处抛 `ReferenceError: tx is not defined`，包括已有 `test/wallet-evidence-chain.test.mjs` 中调用 `recordBlockTransactionOrder()` 的 same-slot fixture。

**原位修正**：
1. 将读取改为 `txs[index]?.transaction?.transactionIndex`；不改变 block array fallback、conflict detection 或数据库 schema。
2. 在现有 `test/wallet-evidence-chain.test.mjs` 增加真实 transactionIndex 回归：一致的 index 写入 `block_tx_index`；冲突的 index 不写入，并返回 `PARTIAL_CONFLICT`。
3. 没有新增采集器、状态机、图数据库、AI 工具或 RPC 连接。

**提交**：
- `2c0936e2c72d0b96ea3029d10c7d376ebddb7580`：生产代码修正。
- `7f2661c9cbb785d4f1802f0fbd7f5dda420a46c5`：回归测试。

**证据等级**：
- 当前源码：`CODE_COMMITTED`。
- 新回归：`TEST_COMMITTED`，但尚未取得该新 HEAD 的 GitHub Actions run。
- GitHub CI：`UNKNOWN`；push/pull_request workflow 查询均没有 run/status。
- 真实主网 block replay：`UNKNOWN`。
- transactionIndex 与 getBlock array 在真实归档中的一致性：`UNKNOWN`。
- same-slot later-sell / cross-Mint 顺序：仍依赖已捕获 block order；没有 order 就保持 `UNKNOWN`。

**错误与反例**：此前把 R-86 的 order protection 写成“已修复/可测试”过早；当前源码回读证明存在变量错误。旧记录保留为历史审计，但以后以当前 HEAD 源码和 CI 为准。

**下一阻断/可证伪条件**：获得最新 HEAD 的 Node24/economic evidence CI；若通过，再用一个许可的真实 `getBlock` + `getTransaction` archive 验证 transactionIndex、block array、slot 和后续 recipient/sell 顺序一致。若真实 archive 存在冲突，继续保持 `PARTIAL_CONFLICT/UNKNOWN`，不猜顺序。
## 2026-12-02｜R-63：当前持仓快照不能推出库存成本或 PnL

本轮选择原因：继续核对 PR #23 的 Mint facts 与现有 holder ledger 后，发现更高价值的缺口不是再加 holder 字段，而是防止 AI 把“当前持有多少”误解释成“成本多少/赚了多少”。现有 holders.js 的 sol 字段只是当前 live ledger 中 trade SOL legs 的 in-out 摘要，不是 cost basis、transfer-in provenance 或 realized/unrealized PnL。

跨项目反证：
- Solana Foundation 的 trading-portfolio 将 holdings、trades、PnL 分成不同 API；PnL 使用 wallet-group/mint weighted-average cost basis，并对 transfer-in、无价格历史、historyTruncated/hasUnpriced 明确降级，而不是用零成本填充。citeturn502784search0turn502784search1
- solana-multi-wallet-tax-engine 将 raw transaction、transfer lots、FIFO、sale/airdrop 分类分开，并对缺失 lot 数据报警，不把未知成本当 0。citeturn502784search6
- solana-wallet-pnl-tracker 将历史 backfill、增量 checkpoint、swap parsing 与 FIFO cost basis 分开，并明确其 PnL 仍依赖第三方价格/启发式解析。citeturn502784search5

当前 Blix 源码事实：holdersFor() 的 sol = w.in - w.out 来自当前 trade ledger；它无法表达跨钱包 transfer-in、airdrop、Token→Token swap、多批次库存或历史覆盖缺口。因此它不是 PnL。

原位修正：
1. server/intelligence/mint-facts.mjs 的 unknowns 明确写入：当前 holder balances 不是 inventory cost basis 或 realized/unrealized PnL，禁止从其反推 PnL。
2. test/intelligence-layer.test.mjs 增加回归，确保有效 holder snapshot 仍不会被解释为 PnL。
3. 不新增 PnL engine、cost-basis 状态机、数据库或供应商。

提交：
- a5c16df：mint-facts 边界修正。
- fe90ead：离线回归。

源码—台账纠偏：R-62 曾写“本轮尚未增加专门测试，TEST=UNKNOWN”。重新读取当前分支发现 test/intelligence-layer.test.mjs 已经包含 SOLANA_RPC_REPORTED + slot + commitment 的专门回归。因此该句不再代表当前事实。正确状态：R-62 supply provenance regression 已存在；当前 HEAD CI 仍需独立核验。

证据等级：
- 当前代码：CODE_OBSERVED / COMMITTED。
- 当前离线回归：PRESENT / COMMITTED。
- 当前 HEAD CI：UNKNOWN。
- 真实主网 PnL：UNKNOWN。
- 成本批次与 transfer-in provenance：UNKNOWN。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

下一阻断 / 可证伪条件：找一个真实、只读、可复核的单钱包/单 Mint 历史样本，验证“买入 → 转给另一钱包 → 后续卖出”的成本归属是否能从现有 PR #23 证据完整重建。若不能，再只补现有 economic evidence responsibility layer 的最小字段，不直接搬入完整 PnL engine。

## 2026-12-01｜R-62：Holder 百分比终于可以使用同一责任层的链上 supply provenance，但仍不宣称余额与 supply 同 slot\n\n**本轮选择原因**：R-61 已确认默认 1B 分母会让 AI 无法区分供应商报告与假设；继续回读现有 holders.js 发现它其实已经在 partial book seed 时读取真实 token accounts，却完全没有读取 Mint 的 getTokenSupply。于是同一份 holder snapshot 仍可能把默认 1B 当分母。跨项目成品与官方 RPC 都采用 getTokenSupply 作为 concentration 的分母，而不是写死供应量。\n\n**原始源码依据**：\n- server/holders.js::seedBook() 已通过 getAccountInfo + getProgramAccounts 扫描当前 Mint 的 Token/Token-2022 token accounts，并按 owner 聚合余额；但 holdersFor() 的分母仍来自 knownSupply(mint) 或 SUPPLY=1e9。\n- server/intelligence/mint-facts.mjs 已把 supplyBasis 传给 AI，但此前白名单只有 JUPITER_REPORTED / DEFAULT_1B_ASSUMPTION。\n\n**跨项目反证**：\n- Hermes-Workbench/solana-top-holders-analysis 的成品流程明确先 getTokenSupply，再读取 largest accounts、解析 owner、计算 top-N share；其 limitation 也明确区分 holder ranking 与完整历史 index。citeturn107942search0\n- non-contextual/solana-holder-analyzer 同样把 on-chain holders 与 token supply 分开取自 Helius RPC，并将 PnL/transfer history 作为另外的数据责任层，说明不能用 holder 账户扫描本身代替 supply provenance。citeturn107942search3turn107942search4\n- Solana 官方 getTokenSupply 返回 amount、decimals 和 context.slot，并允许 processed/confirmed/finalized commitment；因此 supply 本身应带 slot/commitment provenance。citeturn107942search7turn107942search10\n\n**原位修正**：\n1. server/holders.js::seedBook() 在现有 seed RPC 内增加 getTokenSupply(mint,{commitment:"processed"})；成功后保存 b.supplyBasis={tokens,source:"SOLANA_RPC_REPORTED",slot,commitment}。没有新采集器，也没有第二套 holder ledger。\n2. holdersFor() 优先使用同一 seeded book 的 SOLANA_RPC_REPORTED supply，其次才是已有 knownSupply/JUPITER_REPORTED，最后才落 DEFAULT_1B_ASSUMPTION。\n3. server/intelligence/mint-facts.mjs 允许 SOLANA_RPC_REPORTED，并透传 slot/commitment；同时明确告诉 AI：supply 是 RPC 在记录 slot/commitment 下的报告，而 holder balances 是另一份 snapshot，不能声称二者原子同 slot。\n\n**可复现反例**：一个未 seeded 的非 1B Mint 仍只能得到 JUPITER_REPORTED 或 DEFAULT_1B；一个已成功 seed 的 book 现在可以把 AI 分母升级为 SOLANA_RPC_REPORTED，而不会覆盖原始 holder balances 或伪造原子 snapshot。若 getTokenSupply 失败，seed 整体失败并保留旧 UNKNOWN 路径，不用默认值冒充链上 supply。\n\n**证据等级**：\n- 源码：CODE_OBSERVED / COMMITTED（7a78adf、403de14）\n- 离线回归：本轮尚未增加专门测试，故 TEST=UNKNOWN；不把源码变更写成测试通过。\n- GitHub CI：截至本轮最新 HEAD 尚无 workflow run，CI=UNKNOWN。\n- 真实主网执行：UNKNOWN；没有启动 Blix server，也没有触发真实 seed。\n- supply 与 holder balances 同 slot：UNKNOWN / 当前明确不宣称。\n- AI interpretation：仍 UNVERIFIED_MODEL_INTERPRETATION。\n\n**下一阻断 / 可证伪条件**：先补一个不启动原服务的离线单元回归，验证 mint-facts 能保留 SOLANA_RPC_REPORTED + slot/commitment，并验证 malformed/失败 supply 不会降级成“已验证”。然后再用一个真实 archived Mint 比较 Jupiter supply 与 getTokenSupply；只有出现可重复偏差，才继续改 supply responsibility layer。不要在 AI 层自行修正数字。\n\n## 2026-11-29｜R-60：后续出售的 slot-first 资格判断会被 blockTime 前置过滤静默吞掉——改为显式时间冲突 UNKNOWN

本轮高价值缺口：R-58/R-59 已经把图谱和 recipient candidate 排序改为 slot-first，但继续检查同一条“接收 → 后续出售”链发现更严重的问题：recipientOutcomes() 的 sell SQL 在 slot 顺序判断之前就要求 e.block_time IS NOT NULL AND e.block_time>=transferAt AND e.block_time<=transferAt+window。一个更晚 slot 的出售，只要 RPC 的 estimated blockTime 比接收交易更早，就会在 SQL 层直接消失，最终错误地表现为 NOT_OBSERVED_IN_CAPTURED_WINDOW，而不是让系统知道“链上顺序存在、时间窗口证据冲突”。

协议依据：Solana 官方把 slot 作为交易所在的链上位置，而 blockTime 是由投票时间推导的 estimated production time，且可以为 null；因此 blockTime 不是比 slot 更强的先后事实。citeturn873829search0turn361454search0

可复现反例：
- 接收：slot=5000, blockTime=2000
- 后续出售：slot=5001, blockTime=1999
- 旧 SQL：出售在 block_time>=2000 条件下被过滤掉 → NOT_OBSERVED_IN_CAPTURED_WINDOW
- 修正后：先保留 slot 后续候选，再分类 windowEvidence=CHAIN_ORDER_TIME_CONFLICT；不把它计入 observedSells，也不把它当成“没有出售”。

原位修正：
1. server/economic-events.mjs：sell 候选查询先按已有 slot / same-slot+block_tx_index 资格取候选，不再用 blockTime 在 SQL 层先杀掉后续 slot。
2. 对候选增加 windowEvidence：WITHIN_ESTIMATED_TIME_WINDOW、CHAIN_ORDER_TIME_CONFLICT、TIME_WINDOW_UNKNOWN、OUTSIDE_ESTIMATED_TIME_WINDOW。
3. sellObservation 在没有可确认出售但存在时间冲突时返回 CHAIN_ORDER_TIME_CONFLICT，存在缺失卖出时间时返回 SELL_TIME_UNKNOWN。
4. test/wallet-evidence-chain.test.mjs 新增逻辑级 regression：更晚 slot / 更早 estimated blockTime 必须被暴露为 CHAIN_ORDER_TIME_CONFLICT，不能静默变成无出售。

证据等级：
- CODE_OBSERVED：已提交 PR #23 当前开发分支。
- OFFLINE_REGRESSION_COMMITTED：测试已提交；当前两个新 commit 均尚无 GitHub Actions workflow run，因此 CI=UNKNOWN。
- ARCHIVED_REAL_REPLAY：仍未取得包含该时间冲突模式的真实主网 transaction。
- MODEL_INTERPRETATION：不适用。
- REAL_MAINNET_SELL_DETECTION：UNKNOWN；本修正是防止静默漏报，不证明真实主网冲突频率。

重要边界：这不是把“24小时”改成“无限窗口”。系统仍只有在 estimated time 可证明落入窗口时才把 sell 计入 observedSells；如果 slot 顺序与 estimated time 冲突，只报告冲突而不升级为出售事实。

当前工程状态：PR #23 仍 Draft/Open/未合并，base=blix；最新代码提交 a9eae0b，回归测试提交 97cbcb7。R-58/R-59 已存在于当前台账与源码；R-57 保留为历史审计记录，不再作为当前代码状态依据。

下一阻断 / 可证伪条件：取得一个真实 archived getTransaction / getBlock 样本，验证同一接收钱包的后续出售在 slot → block_tx_index → blockTime 三层证据下如何表现。如果没有时间冲突样本，R-60 保持为防御性正确性修复，不继续增加时间规则；如果真实样本频繁出现冲突，再评估是否需要把“时间窗口”从 hard filter 改成显式 uncertainty 区间，而不是扩大观察窗口。
## 2026-11-28｜R-59：recipient follow-up 查询也改为 slot-first，避免把接收→出售时间线按 estimated blockTime 排反

本轮最高价值缺口：R-58 已修正 server/intelligence/economic-network.mjs 的图谱排序，但继续核查同一证据链后发现 server/economic-events.mjs::recipientCandidates() 仍使用 ORDER BY t.block_time DESC, t.slot DESC。这会让“接收钱包候选”在跨 slot 的异常/估算时间组合下与 canonical chain position 反序。因为 recipientOutcomes() 以这些候选作为后续观察入口，R-58 只修图谱而不修这里会留下同一业务链的时间语义分裂。

可复现反例：
- candidate A：slot=200，blockTime=1001
- candidate B：slot=201，blockTime=1000
- 旧 DESC 排序：A → B；但 canonical chain position 的最新事件应是 B(slot 201) → A(slot 200)
- 新排序：slot DESC, block_time DESC；slot 不能被 estimated blockTime 覆盖。

原始源码依据：
- recipientCandidates() 当前从 econ_transactions 读取 slot、block_time，再供 recipientOutcomes() 做 follow-up observation。
- economic-network.mjs 已经采用 slot-first；本轮把同一证据原则落实到 recipient candidate consumer，避免图谱与 follow-up 查询各用一套时间语义。
- recipientOutcomes() 本身已经以 e.slot > r.slot 或同 slot + block_tx_index 判断 follow-up，因此本轮不修改该更严格的资格判断，只修 candidate list 的排序。

原位修正：
1. server/economic-events.mjs：recipientCandidates() 从 ORDER BY block_time DESC, slot DESC 改为 ORDER BY slot DESC, block_time DESC。
2. test/wallet-evidence-chain.test.mjs：增加独立 regression，使用 slot 200/blockTime 1001 与 slot 201/blockTime 1000，要求返回 slot 201 → 200。
3. 无新表、采集器、状态机、AI Agent、RPC 连接或生产服务。

证据等级：
- CODE_OBSERVED：提交到 PR #23 当前开发分支。
- OFFLINE_TESTED：regression 已提交；本轮最新 commit 尚无 GitHub Actions run，因此不能写 CI PASS。
- ARCHIVED_REAL_REPLAY：未取得。
- CONNECTED_READONLY_RUNTIME：未取得。
- MODEL_INTERPRETATION：不适用。
- UNKNOWN：真实主网中异常 blockTime/slot 排序组合的发生频率未测量；synthetic regression 不代表主网统计。

当前状态复核：
- PR #23 当前 head 在本轮开始时为 6bc5af8d009e5e190b549c61ad5dd7d70cb2c317；R-54/R-56 的实际代码在该 HEAD 中确实存在：transferCheckedWithFee fee/net 派生、mixed same-Mint ambiguity、prior-inbound 不覆盖强证据，以及相应 offline fixtures。因此不能继续引用 R-57 中“这些代码不存在于当前 HEAD”的旧判断；R-57 本身应视为一次已经被后续 HEAD 纠正的历史审计记录。
- 当前新提交链为：91e945a（代码）→ 94d5a08（回归测试）。CI 尚未运行。

下一阻断/可证伪条件：优先取得一个许可的真实 archived block/getTransaction 样本，同时包含跨 slot recipient transfer 与后续 sell；比较 slot → block_tx_index → blockTime 和 recipientOutcomes() 最终 observedSells 顺序。如果真实样本一致，R-59 停止；若同 slot 且无 block index 仍被错误升级，再只补已有 evidence journal 的 block transaction index 证据，不创建新采集器。

## 2026-11-27｜R-58：经济图谱时间排序改为 slot-first，避免 estimated blockTime 反转已知链上顺序

**本轮最高价值缺口**：不是继续增加 Token-2022/PnL 规则，而是检查现有经济图谱是否把“时间”当成事实使用。server/intelligence/economic-network.mjs 原来的 chronological() 先按 blockTime 排序，再按 slot；但 Solana RPC 将 slot 定义为包含该交易的 slot，而 blockTime 是估算的 Unix 时间，可能为 null。对图谱展示/下游排序，已知 slot 应优先于估计 wall-clock 时间。

**原始源码依据**：
- 当前 economic-network.mjs 的 projectMintNetwork() 会对事件执行 events.sort(chronological)；因此该比较器直接决定图谱事件顺序。
- 原实现：blockTime → slot → eventId。
- 本轮修正：slot → blockTime（仅在 slot 缺失/相同时作为回退）→ eventId。 不改变事件事实、金额、边、来源或任何交易语义。

**协议反证**：
- Solana getTransaction 返回 slot 与 blockTime 两个不同字段；slot 是包含该交易的 slot，blockTime 是估算的处理时间。citeturn141404search8turn141404search16
- getBlockTime 官方说明明确将 block time 定义为估算的生产时间，并可能返回 null。因此它不是图谱中应覆盖已知 slot 顺序的主排序键。citeturn141404search6
- getBlock 返回指定 slot 的交易数组；同一 slot 内若需要确定交易先后，应使用 block transaction index/完整 block 交易顺序，而不是只看 blockTime。citeturn141404search2

**可复现反例**：
- 事件 A：slot=200、blockTime=1001。
- 事件 B：slot=201、blockTime=1000。
- 旧排序会把 B 放在 A 前面；新排序按 slot 得到 200 → 201。
- 另测试 slot=199、blockTime=null：已知 slot 仍排在 slot=200/201 之前，不因缺少估算时间而被放到末尾。

**原位修正**：
1. 仅修改现有 economic-network.mjs 的排序函数。
2. 现有 test/economic-network.test.mjs 增加 slot-first regression。
3. 不新增表、采集器、状态机、图数据库或 AI 工具。
4. 该修正只保证事件排序事实；不证明跨 Mint 因果、资金来源、共同控制或库存/PnL。

**证据等级**：
- CODE_OBSERVED: 已提交。
- OFFLINE_TESTED: regression 已提交；最终 GitHub CI 需按最新 commit 独立核验。
- ARCHIVED_REAL_REPLAY: 未取得。
- CONNECTED_READONLY_RUNTIME: 未取得。
- MODEL_INTERPRETATION: 不适用。
- UNKNOWN: 真实主网图谱中 blockTime/slot 异常组合的频率未测量；本轮不把 synthetic counterexample 当主网统计。

**下一阻断/可证伪条件**：对一个真实 archived getBlock/getTransaction 样本比较 slot → transaction index → blockTime，确认图谱输出顺序与完整 block 顺序一致；若真实数据发现同 slot 的事件仍需要 block index 才能保持因果顺序，则继续保持同-slot无index为 UNKNOWN，不用 blockTime 猜测。

## 2026-11-26｜R-57：源码—台账一致性否证：此前 R-54/R-56 叙述不能作为当前 HEAD 的已实现事实

**本轮最高价值缺口**：不是继续增加 Solana 规则，而是对最近两轮交付做一次 source-of-truth 回读。当前 PR #23 HEAD 为 `343e219993db90df6a0b17f79536c6a82249402d`。重新读取该 HEAD 的 `server/economic-events.mjs`、`test/wallet-evidence-chain.test.mjs` 并搜索关键符号后，确认：此前对话中声称已提交的 R-54 `transferFeeRaw` / `transferNetAmountRaw` / `TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN`，以及 R-56 `INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS`，**在当前 HEAD 中均未找到**。GitHub commit search 也未找到此前叙述中的 `7aaf099`、`184d407`、`901f51c`、`aa199c9` 等短SHA对应提交。

因此本轮主动否证并降级：R-54/R-56 的这些“已提交代码/测试”叙述不能继续作为当前项目事实；R-55 也只能保留“真实主网样本已在公开索引中定位”的外部研究事实，不能引用不存在的 R-54 实现作为已完成前置条件。旧条目不删除，以保留历史审计轨迹，但以后恢复项目时必须以当前 HEAD 源码和 CI 为准。

**当前源码事实**：
- `server/economic-events.mjs` 当前确实识别 `transferCheckedWithFee` 为 `TOKEN_TRANSFER`，但现有持久化字段只有 `amount_raw`，没有独立 fee/net 字段。
- `recipientOutcomes()` 当前已经使用 slot / block_tx_index 进行后续事件约束；同slot仍需已有 block index 才能进入候选。
- 当前代码存在 `fullAccountKeys()`，对 jsonParsed 中 `source:"lookupTable"` 的 accountKeys 不重复追加 `meta.loadedAddresses`，并对 raw/full representation 提供另一条解析路径。
- 当前代码没有 R-56 所声称的 `INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS` 状态。

**官方协议反证**：
- Solana 官方文档确认 `TransferCheckedWithFee` 在转账时携带 expected fee，并且实际 withheld fee 记录在 destination token account；因此仅保存 gross/transfer amount 不能声称已经完成 fee-aware inventory accounting。[Transfer Fees](https://solana.com/developers/docs/tokens/extensions/transfer-fees)
- 官方 Transaction Introspection 明确区分静态账户、lookup-table 地址、outer instruction 和 inner CPI instruction；因此当前 Blix 保留完整 RPC JSON 并分层解析是正确方向，但不能把“解析结构存在”写成“经济语义已经证明”。[Transaction Introspection](https://solana.com/docs/core/transactions/transaction-introspection)

**证据等级修正**：
- R-54 fee-aware code：**NOT PRESENT IN CURRENT HEAD / UNKNOWN**
- R-56 mixed-flow guard：**NOT PRESENT IN CURRENT HEAD / UNKNOWN**
- 当前 Token-2022 `transferCheckedWithFee` recognition：**CODE_OBSERVED**
- synthetic fee test：**NOT FOUND IN CURRENT HEAD**
- real mainnet signature existence：**EXTERNAL_SOURCE_OBSERVED**
- real transaction replay through Blix：**UNKNOWN**
- PnL / inventory provenance：**UNKNOWN**

**错误/反例**：不能把聊天中曾经声称的 commit URL/短SHA当作 GitHub 已验证事实；当前可恢复的唯一事实来源是 PR #23 当前 HEAD、文件内容、实际 workflow runs 与可复核外部协议资料。

**下一阻断/可证伪条件**：在重新实现任何 R-54/R-56 之前，先从当前 HEAD 的真实测试入口建立一个最小可复现反例，并获得对应 CI run；若代码不需要该能力则不添加。真实 Token-2022 fee 归档仍必须独立验证，不用历史叙述代替。

## 2026-11-24｜R-55：真实 Token-2022 fee 主网证据已定位，但 Blix 尚未完成归档回放

**本轮最高价值缺口**：继续追 R-54 后没有再增加 Token-2022 规则，而是寻找真实主网 `transferCheckedWithFee` 交易来跨过 `OFFLINE_TESTED → ARCHIVED_REAL_REPLAY` 的证据门槛。

**实际外部证据**：
- 当前公开 Solscan 账户索引页面已经显示真实主网账户存在 `transferCheckedWithFee` 活动，并给出具体 transaction signature；例如 KuCoin Cold Wallet 页面列出 `2dRcDZxEtwYtrSumZB1dF7M5RyF2EnhdGCz2Fc53oRFXZvFjR2YLKHCLET287NsRT3NJAVFxczV8BShanMZin` 的 `transferCheckedWithFee` 活动。[Solscan account](https://solscan.io/account/6BhBoBB47wSGjK5uzcGWNcTf2oNRPQNuv6GVdkNyj9PB)
- Solana 官方 Token-2022 文档确认 `TransferCheckedWithFee` 携带 transfer amount 与 fee；fee 在目的 Token Account withheld，而不是简单等同于完整交易成本。[官方 Transfer Fees](https://solana.com/docs/tokens/extensions/transfer-fees)
- Envio 的实证索引文章进一步指出 `transferCheckedWithFee` 既可作为 top-level instruction，也大量出现在 inner instructions；这支持继续把 outer/inner 两层都作为 Blix 的证据入口，而不是只看顶层。[Envio Solana transfer indexing](https://docs.envio.dev/blog/index-solana-stablecoin-transfers)

**当前 Blix 源码状态**：
- `server/economic-events.mjs` 已存在 `transferCheckedWithFee` 的识别、`transferFeeRaw` / `transferNetAmountRaw` 派生和 `TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN` 降级。
- `test/wallet-evidence-chain.test.mjs` 已存在 gross=400M、fee=5M、net=395M 的离线反例。
- 这部分源码已经存在于当前开发分支，但 **build-register 在 R-53 后没有单独登记 R-54**；本轮补齐台账，避免代码与项目状态再次脱节。

**本轮没有声称的部分**：
- Solscan 页面只证明真实主网存在该 instruction/signature，当前工具没有取得该 signature 的完整 raw/jsonParsed RPC response，因此**尚不能称 `ARCHIVED_REAL_REPLAY`**。
- 尚未验证该真实交易的 Token Account/Owner、withheld amount、pre/postTokenBalances 与 Blix decoder 一致。
- 尚未验证 Token-2022 + CPI + ALT + DEX/multi-pool 联合样本。
- GitHub CI 对当前最新代码 HEAD 尚未取得新的运行结果；历史绿色 CI 不覆盖未验证的新 HEAD。

**下一阻断/可证伪条件**：用许可的只读 RPC/归档来源取得上述真实 signature 的完整 `jsonParsed` transaction；对照 instruction `amount`、`feeAmount`、source/destination Token Account、owner、pre/postTokenBalances 与 withheld 字段。如果现有 decoder 能完整重建，则 R-54 可以升级为 `ARCHIVED_REAL_REPLAY`；如果缺字段或语义无法重建，直接标 `UNKNOWN / insufficient RPC representation`，不继续用金额差值推断。
## 2026-11-22｜R-53：同一卖出交易的同Mint净余额变化不能直接作为库存来源证据

**本轮最高价值缺口**：继续追 R-52 的底层解析后，发现当前 `recipientOutcomes()` 在判断“接收钱包后续卖出是否与这次 Transfer 数量相容”时，使用 `ownerTokenBalanceDeltaRaw()` 的**净** Token balance delta。这个值在简单卖出中有用，但在一笔复杂交易同时发生同 Mint 入账与出账时会被抵消，从而产生一个危险的假阳性：例如钱包在同一交易中先收到 100M、又转出 500M，Owner 的净变化是 -400M；如果前一笔外部 Transfer 也是 400M，旧逻辑会把它标成 `AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN`，但真实 gross outbound 是 500M，净值不能代表出售数量或库存来源。

**原始协议/成品反证**：
- Solana 官方 transaction introspection 明确把一笔交易的 outer/inner instruction 顺序作为独立结构，并说明 versioned transaction/CPI 需要从 instruction tree 与 balance metadata 一起解析；不能把一个 owner/mint 的最终净余额变化当作完整执行语义。[官方 Transaction Introspection](https://solana.com/docs/core/transactions/transaction-introspection)
- Solana 官方交易历史验证示例使用 token account 的 pre/post balance 判断方向/金额，但这只能在该账户变化足以代表单一支付事件时成立；复杂交易仍需结合交易结构。[官方 Verification Tools](https://solana.com/docs/payments/accept-payments/verification-tools)
- GitHub 的实际 DEX parser 已把“同时 buy/sell”的复杂交易视为解析边界；其 issue #28 记录了同一 transaction 同时买卖时，简单 unique-token 假设会失败。[solana-dex-parser issue #28](https://github.com/cxcx-ai/solana-dex-parser/issues/28)
- 当前 Blix 的经济证据表已经保存同一 transaction 的 outer/inner Token Transfer instruction，因此不需要建立新采集器；可以在现有证据上识别“同Mint同一交易同时 inbound/outbound”的歧义。

**原位修正**：
1. `recipientOutcomes()` 在计算 sell 的 `inventoryLink` 前，检查该 sell transaction 中同 Mint、同 Owner 的 TOKEN_TRANSFER 是否同时存在 inbound 与 outbound。
2. 若同时存在，则不再使用净 balance delta 给出“数量相容”结论，改为 `INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS`。
3. 原有“卖出数量超过单次 Transfer”反例、same-slot UNKNOWN、observedSellsTruncated 等继续保留。
4. 没有新表、新采集器、新状态机、新 Agent；只是在现有 `econ_instructions` 事实之上降低错误的库存来源解释。

**可复现反例**：
- 外部：A → B = 400M M。
- 后续复杂交易：B 同一 transaction 收到 100M M，同时从自己的 Token Account 转出 500M M。
- Owner 净变化 = -400M。
- 旧逻辑：可能误标 `AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN`。
- 新逻辑：`INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS`。
- 这只否定错误的“净变化=卖出数量/库存来源”解释，不声称已经解析出真实 swap/gross sale amount。

**证据等级**：
- `CODE_OBSERVED`: 新歧义检测已提交。
- `OFFLINE_TESTED`: 现有 wallet-evidence-chain 测试加入 mixed same-Mint inbound/outbound counterexample；当前新HEAD GitHub CI 尚未取得。
- `ARCHIVED_REAL_REPLAY`: 未取得。
- `CONNECTED_READONLY_RUNTIME`: 未取得。
- `SECURE_OPERATIONAL`: 未取得。
- `MODEL_INTERPRETATION`: 不适用。
- `UNKNOWN`: 真实主网复杂 swap/transfer 同交易样本、Token-2022 fee、WSOL wrapping、multi-pool 路径仍未验证。

**错误/反例边界**：
- “净余额下降 400M”不等于“gross sell 400M”。
- “同交易存在 outbound Token Transfer”也不等于“这就是 DEX sell”；当前代码只把证据降级为 ambiguous，不重新发明 swap parser。
- 只有明确的 protocol-level swap/transfer 解析，才可能继续讨论 gross executed amount；当前 Blix 不应从净 balance delta 推断。

**下一阻断/可证伪条件**：取得一个许可的真实复杂 versioned Mint transaction，至少包含同 Mint inbound + outbound 或 swap + transfer，比较 `pre/postTokenBalances`、outer/inner Token instructions、实际 DEX event；如果真实样本证明当前歧义检测仍会漏掉 gross-flow masking，再决定是否需要在现有 decoder 中增加更细的 transaction-level flow summary，否则保持 UNKNOWN。 

## 2026-11-21｜R-52：否证并修正 R-51 的 Versioned/ALT jsonParsed 假设

**本轮最高价值缺口**：不是继续扩展 ALT 规则，而是主动否证上一轮 R-51。对照 Solana 官方 RPC JSON 结构后发现：R-51 的离线 fixture 把 `meta.loadedAddresses` 与 `message.accountKeys` 同时作为 `jsonParsed` 输入，但官方定义中 **jsonParsed 的 `message.accountKeys[]` 已包含 lookup-table accounts，并以 `source:"lookupTable"` 标记；`meta.loadedAddresses` 在 jsonParsed 模式被省略**。因此上一轮“static keys + loadedAddresses”的 fixture 不是实际 jsonParsed 形态，不能继续作为真实 RPC 形态依据。这是本轮必须修正的错误，不保留错误知识。

**原始协议依据**：
- Solana 官方 RPC JSON Structures：parsed transaction 的 `message.accountKeys[]` 包含 static 与 lookup-table accounts；lookup-table account 的 `source` 为 `lookupTable`。同一文档明确 `meta.loadedAddresses` 在 `json/full` 中存在，而在 `jsonParsed` 中 omitted。[官方 JSON Structures](https://solana.com/docs/rpc/json-structures)
- 当前 `server/solana.js` 的真实请求仍使用 `getTransaction(..., { maxSupportedTransactionVersion: 1, encoding: "jsonParsed", commitment: "confirmed" })`，所以 R-51 的 ALT fixture 必须首先符合 jsonParsed 形态，而不是把 raw/full 形态混入其中。[当前代码](https://github.com/sunshihao001/grok/blob/integration/blix-evidence-readonly-20261108/server/solana.js)

**原位修正**：
1. `server/economic-events.mjs` 的 `fullAccountKeys(tx)` 现在先判断 `message.accountKeys` 是否包含 `source:"lookupTable"` 的 parsed account；若存在，直接使用该完整 accountKeys，不再追加 `meta.loadedAddresses`，避免 accountIndex 被重复/错位。
2. 若输入是 raw/full JSON 形态（static `accountKeys` + `meta.loadedAddresses.writable/readonly`），仍支持按 static → loaded writable → loaded readonly 组合；但这种路径不冒充 jsonParsed。
3. 现有 `test/wallet-evidence-chain.test.mjs` 的 ALT fixture 已改成真实 jsonParsed 形态：lookup-table Token Account 位于 `message.accountKeys`，`source:"lookupTable"`，`pre/postTokenBalances.accountIndex` 直接解析到 B/POOL Owner。没有新表、新采集器或新状态机。

**关键错误/反例**：
- 错误：把 `jsonParsed` 理解为“static accountKeys + meta.loadedAddresses”。官方文档否证。
- 错误：如果继续追加两份地址，`accountIndex` 会发生位移，可能把 Token Account/Owner 解析到错误地址。
- 边界：parsed accountKeys 的存在只解决地址索引；仍不能证明 Owner 是实际控制人、Transfer 是 Sale、或 Sell 使用的是刚接收库存。
- raw/full JSON 与 jsonParsed 是不同 response representation；以后真实归档必须先记录 encoding/mode，再选择解析路径。

**证据等级**：
- `CODE_OBSERVED`: 修正后的 resolver 已提交。
- `OFFLINE_TESTED`: 现有 ALT regression fixture 已修正为官方 jsonParsed 形态；新HEAD CI需要单独核查。
- `ARCHIVED_REAL_REPLAY`: 未取得。
- `CONNECTED_READONLY_RUNTIME`: 未取得。
- `SECURE_OPERATIONAL`: 未取得。
- `MODEL_INTERPRETATION`: 不适用。
- `UNKNOWN`: 尚未取得一个真实主网 versioned transaction 的完整归档来验证当前 resolver 对复杂 CPI/Token-2022/ALT 联合样本的覆盖。

**下一阻断/可证伪条件**：取得许可的真实 versioned Mint transaction，确认实际 `encoding=jsonParsed` 返回的 `message.accountKeys`、`source:lookupTable`、Token Account/Owner、CPI 与 pre/post balance 是否能被现有 resolver 一致重建；若真实样本需要 raw/full 才能补足字段，则把两种 representation 的证据等级分开，不让 AI 混用。

# Blix 滚动建设台账｜继承、修复、研究与验收

> 2026-11-08 初版。**这不是新的产品架构或专家体系**，仅作为当前 `blix` 主体的一个持续更新的工程事实清单；以后说“按照建设来”时，先更新状态和证据，再按信息价值/业务价值选下一项工作。旧知识和历史参考原位保留，不机械挪入本表。
>
> 主体：`sunshihao001/grok` 的完整原版 `blix` 产品。**2026-11-09 当前唯一集成候选为 [Draft PR #23](https://github.com/sunshihao001/grok/pull/23)，现已直接以 `blix` 为base，包含历史PR #18/#22能力而非待合并的平行产品；仍未合并/部署**。本表下方旧日期的PR #18状态为历史记录，必须以最新状态节和GitHub CI为准。


## 2026-11-20｜R-51：经济证据表自初始化契约与 Versioned/ALT 地址索引反例

**本轮最高价值缺口**：复核 R-50 后没有继续扩展 block-order。直接重新检查 `server/economic-events.mjs` 的“新库可从零工作”与 Solana versioned transaction 解码，发现两个会让 O3/O4 证据出现**静默错误或直接不可写**的基础问题：

1. `persistEvidence()` 已经写入 `econ_transactions.status`，但该表的首次 `CREATE TABLE` 定义没有 `status`，且原 migration 列表也没有补这个列。对真正从空 SQLite 开始的 evidence journal，这是 schema/写入契约不一致；不能用历史绿色CI替代当前HEAD的 fresh-DB 证明。
2. `decodeEvidence()` 和 `ownerTokenBalanceDeltaRaw()` 原先只用 `message.accountKeys` 解析 `accountIndex`。Solana versioned transaction 的 lookup-table 地址需要与静态 key 合并；否则 Token Account 的 `preTokenBalances/postTokenBalances.accountIndex` 可能无法映射到 Token Account，进而把 Owner/库存变化降级为缺失或错误。

**原始协议依据与成品反证**：
- Solana 官方 RPC JSON 结构说明：parsed transaction 的 `message.accountKeys`包含账户元数据；versioned transaction 可以使用 address table lookups；`meta.loadedAddresses` 是另一组加载地址，且不同响应模式对该字段有差异，因此实际归档必须保留可用于账户解析的完整结构/适当响应模式。[Solana RPC JSON Structures](https://solana.com/docs/rpc/json-structures)。
- 官方结构同时说明 `accountIndex` / `programIdIndex` 依赖交易账户索引，因此不能只看静态 `message.accountKeys`。
- GitHub 成品实现中可看到同样的组合规则：`solana-defi` 在解析 ALT 时显式维护 `loadedAddresses` 并把账户索引映射到完整账户列表；`Solana Explorer` 也保留 `meta.loadedAddresses`；`BEpusdt` 与 `solana-dex-cli` 均将 loaded writable/readonly 地址追加到账户列表。[solana-defi](https://github.com/Shyft-to/solana-defi/blob/c1bef8ac15075ca3a2909c48c841d44a5adc0684/Bots/Typescript/grpc-copytrade/utils/transaction-formatter.ts)、[BEpusdt](https://github.com/v03413/BEpusdt/blob/8a91be6a155c28cc07db18aa0ed0ecd06aae71582/app/task/solana.go)、[Solana Explorer](https://github.com/solana-foundation/explorer/blob/b1231e17daaeaa011a520360944c4c469a1533f9/app/entities/transaction-data/lib/adapt-parsed-transaction.ts)。

**原位修正**：
1. `econ_transactions`首次建表加入 `status TEXT NOT NULL DEFAULT 'RPC_OBSERVED'`，并增加兼容旧库的 `ALTER TABLE` migration；这与现有 `persistEvidence()` / `recipientCandidates()` / `recipientOutcomes()` 的事实状态字段一致。
2. 新增 `fullAccountKeys(tx)`，按 **static transaction keys → loaded writable → loaded readonly** 组合；`decodeEvidence()` 与 `ownerTokenBalanceDeltaRaw()`统一使用它。没有新表、新采集器、新权限。
3. 现有 `test/wallet-evidence-chain.test.mjs`增加 fresh-schema 断言和一个 versioned/ALT fixture：Token Account 只出现在 loaded writable 中，`pre/postTokenBalances.accountIndex`必须仍能解析出 B/POOL Owner；若以后移除组合逻辑，该测试会直接失败。

**关键错误/反例**：
- “历史CI曾绿”不能证明当前分支新建空DB时schema一定一致；这轮将其变成可复现 schema assertion。
- `message.accountKeys` 只有静态 key 时，ALT Token Account 的 balance index可能没有对应地址；不能把 `owner=null` 当成“没有Owner”。
- ALT address resolution 成功也只证明账户索引映射正确；仍不能证明 Token Account Owner=控制人、Transfer=Sale、或库存来源。
- 不同 RPC encoding/mode 对 versioned transaction 的 loaded-address字段存在差异；真实归档必须确认当前请求模式是否保留足够字段，否则应标 `UNKNOWN`，不能靠AI补齐。

**证据等级**：
- `CODE_OBSERVED`: schema migration 与 full-account-key resolver 已提交。
- `OFFLINE_TESTED`: fresh schema + ALT fixture 已提交到现有经济证据测试；当前HEAD的GitHub CI需要重新检查。
- `ARCHIVED_REAL_REPLAY`: 未取得。
- `CONNECTED_READONLY_RUNTIME`: 未取得。
- `SECURE_OPERATIONAL`: 未取得。
- `MODEL_INTERPRETATION`: 不适用。
- `UNKNOWN`: 真实主网 versioned transaction 的归档覆盖、RPC encoding/mode组合、复杂 CPI/Token-2022 与 ALT 的联合样本仍未验证。

**下一阻断/可证伪条件**：取得一个许可的真实 versioned Mint transaction（最好包含 ALT + Token transfer/CPI），用现有原始归档完整重放；对照 `message.accountKeys`、loaded addresses、Token Account/Owner、instruction index 与实际 balance delta。若当前RPC/归档模式不能同时提供足够字段，就明确把该交易降为 `UNKNOWN`，而不是继续扩展推断层。

## 2026-11-19｜R-50：同slot交易只有在已有 getBlock 顺序证据存在时才升级为后续事件

**本轮最高价值缺口**：R-48 将同slot transfer→sell 保持 UNKNOWN 是正确的，但 Solana 官方 getBlock(slot) 返回该 slot 的完整 transaction 数组；如果当前已有 econ_transactions 中的两笔交易都能在同一个完整 block 归档里定位，就不必永久丢弃同slot顺序证据。问题应解决为“可选补证”，而不是新建第二采集状态机。

**协议与成品反证**：
- Solana 官方 getTransaction 只返回单笔交易的 slot、blockTime、transaction/meta；没有同slot block transaction index。getBlock 返回指定 slot 的 transactions[]，因此只有 block-level archive 才能提供同slot位置证据。[getTransaction](https://solana.com/docs/rpc/http/gettransaction)、[getBlock](https://solana.com/docs/rpc/http/getblock)、[RPC JSON Structures](https://solana.com/docs/rpc/json-structures)。
- Solana 官方代码文档的 transaction introspection 继续把交易内部 instruction order 与 block/transaction context 区分，不能用处理到达顺序替代账本事实。[transaction introspection](https://github.com/solana-foundation/solana-com/blob/main/apps/docs/content/docs/en/core/transactions/transaction-introspection.mdx)。
- GitHub 成品/索引项目也把 slot、transaction、instruction 分开保存，而不是从单笔交易的时间戳推断全局顺序；例如 Indexer_TX 明确保存 transaction slot/blockTime 并在链上数据上做分类，完整历史索引项目则以 block/transaction/instruction 为不同层级数据。[Indexer_TX](https://github.com/kotarowatanabe107/Indexer_TX)、[GetBlock indexed archive](https://github.com/GetBlock-io/getblock-docs/blob/main/solana-advanced-data-tools/solana-indexed-archive.md)。

**原位代码改进**：
1. server/economic-events.mjs 给现有 econ_transactions 增加可空 block_tx_index，不新增采集器/状态机。
2. 新增 recordBlockTransactionOrder(db, block, slot)：只接受已有 block 归档对象，按 transactions[] 中签名位置写入对应已捕获 transaction；重复 signature、缺 slot 等输入拒绝；如果重新捕获同 signature 发现 slot 变化，会清空旧 block index，避免错误复用。
3. recipientOutcomes() 继续以 sell.slot > transfer.slot 为默认规则；只有 transfer/sell 同slot且两边都有 block_tx_index、且 sell index 更大时，才把 sell 纳入 follow-up。没有 block index 仍是 UNKNOWN。
4. test/wallet-evidence-chain.test.mjs 新增离线反例：同slot sell 初始不进入；注入一个 getBlock 形状的 block fixture，transfer index=0、sell index=1 后，该 sell 才进入。已有“数量超过5条”“数量大于单次transfer”等反例继续保留。

**证据等级**：
- CODE_OBSERVED: block_tx_index 与 recordBlockTransactionOrder() 已提交。
- OFFLINE_TESTED: block-order fixture 已加入现有经济证据测试；GitHub CI需按最新HEAD单独确认。
- ARCHIVED_REAL_REPLAY: 未取得。
- CONNECTED_READONLY_RUNTIME: 未取得。
- SECURE_OPERATIONAL: 未取得。
- MODEL_INTERPRETATION: 不适用。
- UNKNOWN: 真实主网 block archive 的可获得性、RPC ledger retention、同slot复杂 CPI/多池交易的完整覆盖仍未知。

**错误/反例边界**：
- getBlock 返回 block transactions ≠ 自动证明交易是“经济上的先后因果”；它只解决 ledger transaction order。
- block index ≠ inventory provenance；接收前已有库存、同Mint多次转入、部分卖出仍需库存账本证据。
- 同slot没有完整 block 归档 → 继续 UNKNOWN。
- 只拿 signature list 而没有 block-level order → 不能升级同slot顺序。

**下一阻断/可证伪条件**：取得一个许可的真实 Mint 归档，至少包含一个同slot transfer/sell 对及对应完整 block transactions[]，验证该补证是否与现有 econ_transactions 一致；若真实样本发现 block archive 常缺失或交易详情被裁剪，则保持 UNKNOWN，并评估是否只对已有完整归档开放该证据等级。

## 2026-11-17｜R-48：经济证据后续事件不能用 blockTime 排序（同slot反例修正）

**本轮最高价值缺口**：R-47已经把“接收后卖出数量相容≠该批库存来源”做成反例，但继续审查 `server/economic-events.mjs` 发现另一个会直接污染 O3/O4 的时序问题：`wallet_trades.t`来自 `blockTime * 1000`，而 Solana 的 blockTime 只有秒级；仅按时间窗口会把**同一秒甚至同一slot内、实际顺序未知的卖出**误当成 transfer 之后的卖出。对 Meme 快速交易尤其危险。

**原始源码依据与跨项目反证**：
- 当前 `server/economic-events.mjs` 的旧 `recipientOutcomes()` 以 `t>=transferAt` 查询后续 sell；旧 `crossMintCandidates()` 也以 `a.t<=funding_time<=b.t` 建立跨Mint时序候选。
- Solana RPC 的交易响应以 `slot` 标识所在区块；`blockTime` 是区块时间戳，并不是同slot内交易顺序。Solana 官方交易结构/JSON-RPC文档确认 transaction 由 slot/transaction message/指令构成，versioned transaction 还存在 lookup-table accounts；因此不能把秒级 `blockTime` 当作严格事件顺序。[官方 getTransaction](https://solana.com/docs/rpc/http/gettransaction)、[RPC JSON Structures](https://solana.com/docs/rpc/json-structures)。
- 独立成品 `anchoys1337/solana-wallet-behavior-analysis`明确把 ledger ordering 作为归因基础，并使用 **slot → block time** 的顺序而不是处理到达顺序；同时把 transfer-out 与 sell 分开，避免把库存移动当价值实现。[GitHub](https://github.com/anchoys1337/solana-wallet-behavior-analysis)。

**实际代码修正**：
1. `recipientOutcomes()`现在只把已捕获、已验证的 sell transaction 纳入后续集合，并要求 `sell.slot > transfer.slot`；同slot卖出保持 UNKNOWN，不因为相同 `blockTime` 被升级为“后续卖出”。同一 signature 也排除。
2. `crossMintCandidates()`现在要求 `sell.slot < funding.slot < buy.slot`，只有三段均有已捕获经济交易记录时才形成时间顺序候选；同slot路径不再被解释成资金先后。
3. 没有新增采集器、数据库状态机或权限；只是收紧已有只读证据查询。原始 RPC仍完整保留。

**可复现反例**：
- 在现有 `test/wallet-evidence-chain.test.mjs` 新增：transfer 与 B sell 使用相同 `slot/blockTime`；旧实现会进入 follow-up sell，新实现必须排除。
- 原有数量反例仍保留：400M transfer 后800M sell → `CANNOT_BE_FULLY_SOURCED_FROM_THIS_SINGLE_TRANSFER`。
- 该测试仍是 synthetic/offline，不代表真实主网验收。

**证据等级**：
- `CODE_OBSERVED`: 新查询已提交。
- `OFFLINE_TESTED`: 同slot反例已进入现有经济证据测试，但本轮尚未得到对应新HEAD的GitHub CI运行结果。
- `ARCHIVED_REAL_REPLAY`: 未取得。
- `CONNECTED_READONLY_RUNTIME`: 未取得。
- `SECURE_OPERATIONAL`: 未取得。
- `MODEL_INTERPRETATION`: 不适用于此修正。
- `UNKNOWN`: 同slot交易的真实全链归档覆盖、block内精确交易索引是否需要更高层 `getBlock`/ledger replay，当前仍未知；本修正选择“不确定就不升级”。

**下一阻断/可证伪条件**：下一步不是继续扩大知识图，而是取得一个许可的真实Mint归档，验证同slot/跨slot的 transfer→sell 与 sell→fund→buy 顺序；若发现当前 `wallet_trades` 缺少足以严格排序的交易索引，则继续保持 UNKNOWN，并考虑只在已有 `getBlock` transaction index 或可证明顺序数据下提升证据等级。

## 2026-11-14｜R-47：将现有知识按O1–O6转成真实可见的证据缺口与AI取证问题（不新建目标层）

**起点与纠偏**：用户要求“以积累知识进行真实转换，按子部锚点推进整体及别的锚点”。R-46已在原`DOMAIN-MODEL.v1.json`明确G0–G4目标层、O1–O6业务成果、四入口/条件交接与S1–S7方法。**本轮不是再画一次图**：直接审查`investigation-continuation.mjs`发现报告六阶段虽有状态，但不能具体说明哪条专业知识对应缺失哪种事实；更严重的是任意Coin指定Mint/`/inspect`也返回“用户提交或选择Pulse观察”，混淆本地档案与市场事实。初稿尝试使用G1–G5名称，核对现有原图后立即统一改为原业务O1–O6，避免重复目标体系。

**实际代码交付**：

1. `server/intelligence/investigation-continuation.mjs`在已有`stages`/钱包/跨Mint/纸面证据之外新增`anchors`。其中`researchPriority`与`tradeReadiness`严格分开；前者只说明是否有可供审阅的**局部证据**而不对Token打研究价值分数；后者在缺信号首可得/进出场报价时必为不可评价。保留`evidenceLineage`的本地历史范围和Pulse浏览器来源差别、`knowledgeContext`的“已提供≠实际使用/增益”及六项`nextEvidence`：O1时间与覆盖；O2钱包Owner和公共设施；O3签名/指令/库存；O4真实SOL/WSOL资金路径；O5交易可参与性与退出报价；O6新事件/迟到回补及知识对照。它们是**只读建议**，没有新增RPC、市场数据源、交易权限或强制流程。
2. `server/intelligence/research-http.mjs`仅为`/discover`传入由原`validatePulseDiscoveryInput`校验的`marketObservation`。手动`/research`和`/inspect`保持`NO_PULSE_MARKET_OBSERVATION_IN_THIS_RECEIPT`，即使本地有转账，也不假装具备行情/实时来源/可复制利润。
3. `server/intelligence/pulse-discovery.mjs`把被选中Mint的**有限来源证明**传给后续AI任务；`ai-workflow.mjs`根据已经执行的局部只读工具事实算出六项证据缺口后交给模型`interpret`；`chat-completion-model.mjs`只传短`{anchor,status,missing}`，遵守24KB模型上下文预算、工具/成本/权限与事实界限。模型可综合推理，不新增固定Agent或篡改原Blix来源。
4. `web/src/pages/Intelligence.tsx`在现有调查收据展示研究值/交易准备度的独立状态、Pulse来源是否存在、六个可展开子目标和知识实际提供记录。修改测试`test/investigation-continuation.test.mjs`、`test/pulse-ai-discovery.test.mjs`、`test/intelligence-workbench-http.test.mjs`及原UI契约，涵盖正确/错误Mint、归档签名、空档案、跨Mint候选、伪来源、模型收到了缺口提示以及不会升级为真实交易信号。D08/D09、D12原领域正文和产品说明已原位增加与运行代码的连接。

**独立验收与已知失败**：`8f85212cd`旧一轮锚点UI/HTTP代码的[Node24完整测试43592248525](https://github.com/sunshihao001/grok/actions/runs/43592248525)通过；模型适用补充过程曾在`a61e00ed`触发一条测试代码错误：解析模型上下文时把真实换行误写为字面`\\n`，当时602项通过、1项失败；已在`9470fc39`修复，该提交[完整测试43592623759](https://github.com/sunshihao001/grok/actions/runs/43592623759)成功。承接Pulse来源后的`449a5289`已有[完整测试43592650490](https://github.com/sunshihao001/grok/actions/runs/43592650490)、[前端构建43592650437](https://github.com/sunshihao001/grok/actions/runs/43592650437)、[审计43592650492](https://github.com/sunshihao001/grok/actions/runs/43592650492)成功；**此后其他文档提交产生的新HEAD也需按SHA单独核查**。独立Uptime仍失败，不能写“全部工作流绿色”。这证明**实际代码+伪模型/合成SQLite+CI**，不是已在真实Meme市场上找到可赚钱币，也不是用户原机完整UI与授权主网数据源实跑。

**整体锚点影响**：本轮减少“图上O1–O6闭合”与“运行时实际不知道下一步查什么”的断层，但尚未把任何真实Mint引入当前会话的可授权本地SQLite。下一轮最值得做**冻结同一真实Mint及其source timestamp/原始签名/Owner、一次新证据反证造成O2→O3→O5判断实际修订**；若合法档案不足，保持UNKNOWN和原版源责任，不在AI层重造数据来源。G0经济价值的成功仍取决于同批机会候选、真实可参与报价与样本外对照，不因O子目标/知识被显示就宣布达成。

## 2026-11-14｜R-46：Meme多路线知识图谱和三重闭环（ai-d方法→Blix原位映射）

**需求**：R-42/R-45已完成知识归位与业务主线纠偏，本轮要解决“知识与业务都在，但如何按语义连接多入口、不同领域、数据/代码/测试、失败反馈并闭合”的跨层缺口。首先回读独立[ai-d K1–K9](https://github.com/sunshihao001/ai-d/blob/main/knowledge/foundations/knowledge-lifecycle-nine-stages.md)、[ai-d S1–S7/五视图/双向追溯](https://github.com/sunshihao001/ai-d/blob/main/knowledge/foundations/cross-layer-project-anchors.md)，以及本仓既有10轴11关系、D01–D12、O1–O6与PR#23代码。没有新建平行知识系统、数据源、Bot或交易层。

**具体改变（PR#23现有集成分支）**：

1. 原位更新`knowledge/DOMAIN-MODEL.v1.json`的现有`cross_axis_alignment`：追加`businessRouteGraph`，其中**14个已有认知概念的承接说明（映射到原S类/轴/归属）、6个既有业务结果O1–O6、4个自然入口（MARKET_FIRST/MINT_FIRST/WALLET_FIRST/CROSS_MINT_FIRST）、16条**条件性业务交接边（含O2→O5机会评价接力）、**5个反馈回路**、K1–K9与原维护位置的对应，以及清晰的UNKNOWN/授权/同控/实测边界。既有10轴11关系、12领域和历史152单位未改；此图不是实际链上关联图。
2. `scripts/audit-knowledge-trace.mjs`在旧`--axes/--unit/--target/--all`不变的前提下新增**`--routes`**：检查O1–O6唯一性、领域和现有源码引用存在、S类/十轴引用、四入口路径及可选支路、所有条件交接、反馈回路首尾闭合、K1–K9与文件引用、未验和权限边界。校验失败时退出2；不会联网、运行AI或交易。已给`test/knowledge-lineage-trace.test.mjs`追加两条静态回归。
3. 原位扩写`docs/project/cross-layer-anchor-map-20261113.md`的**V0.5多路线与知识闭环**说明：14类概念分工，业务关系Mermaid图，四入口具体职责，知识/业务/工程三重闭环，失败逆向追责、一份Mint的概念越级反例与实际验收门槛；`knowledge/INTEGRATION-CROSSWALK.md`和`knowledge/README.md`补导航。原业务、来源、领域主述未被复制。

**真实检查的分级状态**：初次新增测试时，在先于V0.5文档的提交`14e5291`上，CI `43591010132`发生一项**测试文字与尚未写入的文档顺序不一致**（找不到「多路线」），其他测试通过；随后实际补上V0.5关系文档的提交`de896ae58`，其[Node24完整回归`43591180982`](https://github.com/sunshihao001/grok/actions/runs/43591180982)已显示SUCCESS（涵盖`--routes`路径检查），同一SHA的[前端构建`43591184448`](https://github.com/sunshihao001/grok/actions/runs/43591184448)及[audit`43591184451`](https://github.com/sunshihao001/grok/actions/runs/43591184451)SUCCESS。**后续两次知识导航提交的最终HEAD完整CI应重新复核**；本轮全部成果是静态图关系/文件与CI，未经真实Mint、实跑模型、真实交易机会、长期Case监控或部署。独立Uptime失败依然存在，不与代码测试合并为成功信号。

**风险锚点与下一次行动**：目前闭环只证明原位结构可自洽，不证明事实/AI/交易业务已经闭合。应停止增加更多概念图：先取得许可合法、原始签名/CPI/Owner/可见时点完整的真实Mint归档，沿任一入口跑`Coin→Intelligence→/inspect`并真实触发跨O2/O3/O5的反馈，记录哪个事实改变了哪个判断；无合法源则明确UNAVAILABLE，接着按源责任修复而不在AI侧补采。若后续实测发现多路图对业务帮助不大，应删减其静态负担而非扩成自动Agent。

## 2026-11-14｜R-45：工作重心转换为 Meme 机会发现与按需专业调查

**用户纠偏**：先前围绕知识生命周期、概念、层级、证据关系研究过多，容易将“建知识体系”误当 Blix AI扩展的主要交付目标。现确定**完整Blix市场终端+机会优先筛选+AI按需专业调查**为工作重心；异常Mint研究继续保留，但其价值和可参与交易机会价值分别评估。D01–D12/L0–L7/K1–K9属于知识/方法支援，**不是每个Mint必经筛选层或必须开发的模块数**。

**本轮真实核对的代码证据**（SOURCE_READ，不等于已在真实市场验证）：`server/engine.js` 原市场Discover/Safety/Signal流程；`triage.js`早期规则及可选快速模型分类；`early.js`早期样本、30/60/120/300秒观察；`research.js`原AI研究/钱包买入指标；`brain.js`历史结果与成本代理；`wallets.js` 的 `walletSignals`已支持钱包买入→adopt Mint→vet→raise，不能说“钱包→Mint”尚不存在；`paper.js`具有纸面报价机制。`server/intelligence/pulse-discovery.mjs` 仅能从用户浏览器提交的最多12个候选中选择**调查对象**，未独立证明实时全市场覆盖和可交易优势；`ai-workflow.mjs`仅有当前已批准的 Mint facts 和经济证据工具；`opportunity-read-comparison.mjs`是同来源/同时间候选对照，不是盈利评测。`research-http.mjs`的`/inspect`可不使用模型读取已授权本地经济证据，不能凭没有归档自动补采真实交易。

**本轮交付**：原位更新 [goal-map](goal-map.md#2026-11-14工作重心纠偏知识是支援meme市场机会是业务主线)、[现有总蓝图](blix-ai-workbench-master-plan-v1-20261113.md#2026-11-14工作重心纠偏从通用知识系统转为-meme-机会发现与专业调查) 的业务分工、钱包/市场双入口、两个独立价值判断、D01–D12→Meme实际问题与程序现状对照；[专业知识入口](../../knowledge/README.md)及[知识实际用法](knowledge-use.md)仅更正主从关系，不删除原研究、无新知识层、无新数据源/API/市场评分器、无交易与付款操作。新认知的结构内容属于**项目目标/源码对应检查**，尚未改变实时市场机会发现能力。

**下一项真正验收**：一段时间冻结的同批原Blix市场候选与Wallet→Mint候选（含被排除者）→统一来源/首次可见/成本/池报价→原版筛选与AI按需专业调查对照→只读可跟随性与失败样本复盘。没有源级首可得、钱包历史/原始RPC或有效报价时应明确UNKNOWN；优先补真实许可的证据和连接，而非再扩D/L/K概念、关键词、知识目录。当前PR#23是Draft，合并/CI状态以GitHub最新HEAD单独核查。

## 2026-11-14｜R-44：不用付费模型也能从Coin进入真实SQLite只读经济证据检查

**本轮切入点**：用户要求继续把已整理的专业知识发展成可运行的Blix AI扩展。检查最新PR#23后发现R-43已独立完成“指定Coin Mint不回退Pulse、缺Mint索引在模型调用前拒绝”等P0-B工作，因此本轮**不重复R-43**，改为解决**当前有真实本地归档但没配置收费模型就完全无法使用经济调查页面**的成品障碍。完成一个真正允许用户先读事实、再按需启动AI的增量功能，而非另一套采集/推理引擎。

### 已交付的运行能力

1. **`server/intelligence/research-http.mjs`**：新增`POST /inspect`，JSON仅允许`{mint}`；同原研究服务的loopback、Host、Origin、body长度、Mint合法性、单任务互斥与SQLite来源/指定Mint预检。无索引返回HTTP422`MINT_LOCAL_EVIDENCE_UNAVAILABLE`、无现成Schema返回503；明确“本地无记录不等于链上无交易”。新接口**无需`model`/API key/AI费开关**，只调用现有白名单`runCapability('mint-economic-evidence')`，读取原`makeOfflineEconomicReader`（现有`inspect-economic-mint.mjs`只读CLI），用现有`summarizeInvestigationContinuation`给六业务环节/UNKNOWN状态；不请求外部行情、RPC、不启动原版服务器、不签名交易。返回`modelMode:'NOT_USED'`、`verifiedMarketOpportunity:false`、`liveExecutionValidated:false`。
2. **`/health`将两个能力就绪分开**：原`ready`仍要求显式配置模型+现有归档；新增`inspectionReady`只要求现有已授权归档可读，`remainingInspections`默认24次/进程，**不消耗原`maxTasks`模型任务配额**。不因零费用就允许无限查询；保留原HTTP安全规则和收费模型严格opt-in。
3. **`web/src/pages/Intelligence.tsx`**：在原Blix AI工作台加入**“免费查看指定 Mint 的本地经济证据（不使用AI）”**按钮；始终绑定R-43的`researchMint`而非“当前列表其他币”；显示本地交易与地址、局部卖出摘要、六环状态及未知；无模型时仍能使用；真实模型调用保留原独立按钮与显式费用前提。无证据的Mint不能临时创造市场价格或补采交易。
4. **真实HTTP/SQLite进程验收**：`test/intelligence-workbench-http.test.mjs`加入无模型的Origin拒绝、额外字段拒绝、错Mint预检、独立配额、免费检查不消耗模型额度；新`test/intelligence-inspect-sqlite-http.test.mjs`两项测试，一是实文件`persistEvidence`→只读经济CLI→HTTP `/inspect`检查签名/地址/卖出摘要，二是**实际启动生产用`scripts/start-intelligence-workbench.mjs`进程**且仅设本地SQLite、不设模型，验证`/inspect`返回、`/research`为503、无交易/模型请求、SQLite SHA前后一致。另在`intelligence-ui-candidates.test.mjs`加免费路径页面回归，并将新SQLite验收列入`npm test`、`test:evidence`、`test:intelligence`。
5. **文档原位维护**：用户操作前提/权限/真实资料局限见`ai-readonly-local-workbench.md`；产品路线见`intelligence-layer.md`。没有新增专业知识领域/数据源/真实交易模块。

### 可复查验收与准确证据边界

- 包含真实进程启动和临时SQLite链路的 [综合Node24测试 #43570966620](https://github.com/sunshihao001/grok/actions/runs/43570966620) **SUCCESS**，对应 [前端构建 #43570966614](https://github.com/sunshihao001/grok/actions/runs/43570966614) **SUCCESS**、[audit #43570966671](https://github.com/sunshihao001/grok/actions/runs/43570966671) **SUCCESS**（这些指向当时经过验证的提交；最新HEAD应另行复查）。
- 测试环境**是真实本地HTTP+真实Node子进程+真实SQLite文件**，里面的交易数据是**SYNTHETIC**且在测试文件中明确标记；不是用户浏览器真正交互、真实Solana历史RPC、真实成功/失败成交或AI模型效果实证。此前封网Docker原版Blix启动验收与这个sidecar独立运行验收不能合并成已接入主网整套产品。
- `/inspect`不需要收费模型，而不是宣称所有市场数据都“免费”：用户仍需**已经存在、许可可用**且满足Schema的SQLite归档。没有归档就只能报告不可用；没有当时可用报价与首次可见时间，不能评级为可交易盈利机会。公网/远程认证仍未完成、PR#23仍Draft未部署、原版`npm start`安全门禁继续存在，外部Uptime独立失败。

### 下一项最有价值的工程缺口

**P0-C / P1-A 真实资料贯通**：查找已授权且带原始Solana `getTransaction` 签名/CPI的实际Mint归档，不把仅DEX Screener/RugCheck供应商市场快照说成链上经济交易；用已有`audit-intelligence-source-readiness.mjs`按`mint/source/first_seen/observed_at/slot`比较原Blix与经济存档的语义/覆盖，再走一次真浏览器`Coin→Intelligence→4547→报告`。只有在有真实原文和可核验时点后，才能检验接收卖出、钱包群体和交易价值。**不要再做第三次同类合成测试替代真实市场进度**。如需要联网供应商、收费模型或目标云电脑，必须核实许可、配额和运行隔离；禁止未经授权交易/签名。

## 2026-11-14｜R-43：Coin指定Mint不串币、AI入口可用与未归档收费前阻断

**承接 R-42 的P0-B**：原版Coin → Intelligence导航虽已可传Mint及问题，但原 `Intelligence.tsx` 逻辑在指定Mint不在Pulse可见候选时 `selected=candidates.find(...)??candidates[0]`，导致目标消失甚至回退到另一枚币；`SIDECAR_URL`对`127.0.0.1`使用了错误转义的RegExp；本机sidecar实际启动配置`BLIX_AI_ALLOWED_ORIGINS`默认未包含原版4421（此前仅修了HTTP模块默认值）。另外，旧sidecar只做SQLite结构预检，无法在调用可能收费的模型之前辨识当前Mint没有归档记录。

**本轮实改并且保留原版Blix所有业务代码**：

1. 原位扩充`web/src/pages/intelligence/candidates.ts`的`resolveResearchTarget`：**用户明确指定Mint的优先级高于Pulse候选**；同一Mint若在Pulse列表有原观察则显示观察来源，无则`USER_MINT_LOCAL_ARCHIVE_ONLY`，不虚构代币行情、不回退成另外的币。未指定Mint时保持原Pulse选择逻辑，不改变其榜单顺序。
2. `Intelligence.tsx`通过hash/路由和明确任务状态分别管理选中Mint、已知市场数据和已有AI回执；`runLocalResearch`与`copyTask`绑定实际`researchMint`，市场未观察时仍能对指定Mint发起**用户手动**的已授权只读调查请求、展示无行情状态。用户切换市场过滤/列表时清理显式指定状态及旧回执；`127.0.0.1`浏览器hostname正则由错误双反斜线修为正确单反斜线，避免无故禁用本机4547。
3. `scripts/start-intelligence-workbench.mjs`也将`http://127.0.0.1:4421`和`http://localhost:4421`补进**实际启动脚本的默认Origin**，保留`research-http.mjs`的loopback、Host、Origin和额度门禁。不是允许远程公网、签名、交易或模型自动启动。
4. `offline-economic-reader.mjs`新增`probeExistingEconomicMint`，在**指定的现有**SQLite只读打开、`query_only`、索引查`econ_instructions`/`wallet_trades`目标Mint是否留存；`research-http.mjs`在`/research`模型/任务额度前调用（仅实际服务被显式配置时）。未索引返回HTTP 422 `MINT_LOCAL_EVIDENCE_UNAVAILABLE`及受限状态字符串，前端显示本地未收录，不谎称全链无交易；数据库缺失、结构错、非法Mint仍拒绝，不创建数据库。该门禁只适用于**已有本地证据**，不是全链完备判定。
5. 回归：`test/intelligence-ui-candidates.test.mjs`真实调用`resolveResearchTarget`确保不串币，检查手动按钮与localhost正则；`test/intelligence-source-readiness.test.mjs`临时真实SQLite以文件哈希确认Mint级预检无写入；`test/intelligence-workbench-http.test.mjs`真实HTTP+注入伪模型确认缺Mint返回422，模型调用0、任务额度不减；存在Mint才在正确地址执行授权的模型模拟和SQLite报告。**没有用真钱、网络供应商、真实收费模型、交易或签名**。

**验收级别**：现有Node回归、HTTP注入伪模型及前端构建是**CODE/OFFLINE_MOCK_HTTP**证据；原版Blix独立封网冷启动是此前R-41证明。二者均不等于用户当前浏览器真实交互、已授权市场联网、生产云电脑或完整链上资金/库存实测。本轮没有触发既有`npm start`安全门禁覆盖，也未将整个Blix宣称为只读模式。PR#23继续Draft未合并；按每次最新HEAD检查GitHub Actions并保留独立Uptime失败。

**下一项工程入口**：P0-C/P1-A：确认一份已获授权、含同一Mint实际`econ_transactions`和`econ_instructions`/钱包历史的现有SQLite快照，与原Blix源消息的时间/池/Token账户对齐。再走一次`Coin→Intelligence→本地4547→只读归档→报告`真实浏览器E2E；无真实归档时，正确的成果是精确报不可用，不是模拟链上业务成功。真实供应商/模型费用及目标运行机器仍需明确授权与条件。


## 2026-11-14｜R-43：AI研究结果Mint身份校验与候选防替换

**执行起点已变化**：重新核查PR#23最新源码时，上一轮R-42记录的Coin指定Mint未在Pulse短名单时错误回退问题，已由并行进展修复：`web/src/pages/intelligence/candidates.ts`的`resolveResearchTarget`优先保留显式Mint，`Intelligence.tsx`已有手动`/inspect`、`/research`和“未归档不调用模型”的只读路径，服务端`mintReadiness`在模型费用/预算前拒绝缺失Mint。因此本轮**没有重复开发该功能**，转向检查下一处真实证据链漏洞。

**新发现**：`Intelligence.tsx`的模型`/research`结果原本只检查`evidence/knowledgeUse/calls`是数组，随后`setResearchResult({...data,mint})`把请求Mint直接写入结果。若服务端返回或未来适配器错误地携带其它Mint的工具输入/事实，页面会把不相干证据展示在当前Mint下；`/discover`也未在前端复核返回选择属于**实际提交的12币短名单**。服务端有自身的Mint校验，但界面是独立边界，不应以信任假设代替验收。

**本轮实际代码**：

1. `web/src/pages/intelligence/candidates.ts`新增`validateMintResearchReceipt`：检查模型研究的Mint（若声明）、所有工具调用输入、每条证据输入和实际返回结果都属于**用户指定Mint**；不允许把`verifiedMarketOpportunity:true`或`liveExecutionValidated:true`显示成已验结果；无证据的研究计划仍可作为无验证草稿。
2. 同文件新增`validatePulseSelectionReceipt`：候选数量必须匹配浏览器提交数量，模型选出的Mint必须属于**这次实际提交的短名单**，无选中时不得附带其它Mint调查；如有调查结果，复用逐笔Mint校验。
3. `web/src/pages/Intelligence.tsx`将两个校验放在`setResearchResult`、`setDiscoveryResult`前；拒绝跨Mint错误归属，不增加外部API、付费模型、交易或后台采集。
4. `test/intelligence-ui-candidates.test.mjs`新增伪造另一Mint工具输入/返回、错选非短名单Mint、错误候选数量、错误收益标志、合法无证据/拒绝候选等回归；在最终HEAD上的CI状态必须独立核实。

**验收性质**：本轮只加固前端**结果归属一致性**，不能证明本地经济档案完整、真实机会或主网数据来源正确。下一项最有价值的真实进展仍是选择一个可核验的真实SQLite Mint，完成Coin→/inspect→/research→本地经济签名→模型知识使用的同Mint回放和负例，而不是再扩知识索引。PR仍Draft，原Blix启动安全门禁继续有效。

## 2026-11-14｜R-42：十二领域专业知识原位归拢 + 扩展成品合同 + 本机AI来源修复

**本轮用户目标**：把分散在L0–L7/D01–D12、旧Grok/Hermes/qb-/meme-、65参考、GMGN/OKX/Synapse/ai-d中的专业知识整理清楚并归回正确位置，然后判断完整原版Blix上的AI扩展怎样走到可运行成品。**不是**新建概念层级、专家制度、第二套数据源或以整理文件数判定业务完成。

### 1. 已进行的实际知识修订（直接修改原文件，而不只是新增目录）

- [knowledge/README.md](../../knowledge/README.md)现在列出**12/12现有专业领域的唯一主述责任**：专业问题、知识深度、目标/业务、完整来源、当前代码/证据等级。G0–G4、L0–L7、D01–D12、K1–K9、O1–O6与D0–D9按不同用途保持独立，没有增加第13领域或额外运行Agent。
- 八份既有**主述正文**都补入“2026-11-14｜全域归位”：`foundations/solana-chain-and-market.md`（D01/D02/D10）；`mechanisms/market-price-mechanism-research.md`（D03）；`mechanisms/wallet-roles-and-inventory.md`（D04/D06）；`mechanisms/capital-organization-and-incentives.md`（D05）；`methods/anomaly-and-cohort-discovery.md`（D07）；`mechanisms/strategy-and-execution-economics.md`（D08/D09）；`cases/independent-validation-and-failure-cases.md`（D11）；`ai/intent-knowledge-selection-and-reasoning.md`（D12）。每份不是只登记名称，而是阐述需要区分的经济对象/错误推断、市场行为与反证、源级责任、原版模块、已测试边界与待验缺口。
- [外部参考入口](../../knowledge/references/README.md)、[跨知识结构表](../../knowledge/INTEGRATION-CROSSWALK.md)、[实际任务调用](knowledge-use.md)、[能力地图](capability-map.md)、[交付判断](delivery.md)及[项目入口](README.md)指向现有主述，不另建平行“知识真源”。**原始来源与独有反例保留**：Synapse笔记14/14信号、3+3 DEX、4+5 HL、5原则/4噪音及跨市场研究仍以`USER_PARAPHRASE`标记；GMGN Wallet Radar/First70/PnL/Copyability/参数在原项目对照完整保留；152旧知识ID/65历史参考/未读仓树继续跟踪`NOT_REVIEWED`和`mapped_unverified`。
- 新增的`test/p1-p2-knowledge-integrity.test.mjs`静态回归核对12个领域都指向现存的八份专业正文、历史原始资料未丢失、完整来源与成品验收引用仍在；**静态完整引用不等于逐条专业命题的独立实证**。

### 2. 扩展成品发展（不重复原版Blix）

[单一扩展层](intelligence-layer.md)现已加入明确的**三条真实用户路径**（Pulse发现/交易价值、Coin单Mint、Wallet跨币监控）、`research_priority`与`trade_readiness`两个不同结果，以及P0-A/P0-B/P0-C、P1-A/P1-B/P1-C、P2-A/P2-B的**输入依赖、组件责任、最低验收、失败/停止条件**。明确三种交付层次：可演示本地V0.1、真实只读Mint V0.2、前瞻机会评价/Case持续监控V1候选。原版采集/报价/钱包/交易代码保留，AI仅用按需只读工具解释已有事实。

**检查源码时发现具体P0-B阻断**：`webapp.js`的原版React端口4421，而`research-http.mjs`默认允许来源仅4420和5173；本机4421用户运行AI研究会被Origin拒绝。已在`research-http.mjs`默认allowlist**最小增加 `http://127.0.0.1:4421`与`http://localhost:4421`**，保持loopback/Host/Origin严格门禁、无交易或费用变更；`test/intelligence-workbench-http.test.mjs`新增真实HTTP+伪模型验证两种4421来源允许、外部网站403、返回只读标志，不调用收费模型。变更提交`1946a6e7` / `a5d4bdab`。**尚需按最终HEAD复核GitHub CI，不把源码修改当验收。**

**另一个已确认但未解决的P0-B断点**：Coin深链接能够传Mint/goal，但`Intelligence.tsx`的`selected=candidates.find(...)??candidates[0]`意味着指定Mint**不在Pulse当前观察名单**时可能回退到另一枚币。下一轮应把“用户显式指定Mint只查已授权本地归档”与“Pulse观察候选”分开建页面状态/合同，绝不合成一个伪造的市场币；测试必须确保指定Mint不被替换、无归档直报`UNAVAILABLE`、研究不会凭GET触发原版未知副作用。

### 3. 交付状态与最短后续任务

- **已核实过**：原版Blix封网容器冷启动/再次启动/HTTP/SQLite完整性；知识与部分经济/模型工具离线CI；现有PR#23草稿分支可逆更新。上述运行成果与真实联网市场完全不同。
- **本轮尚未做**：逐条全文深读65个参考及全部152历史映射；Synapse官网阈值实证；GMGN付费API；Coin任意Mint的完整交互修复；真实提供方first-available/完整RPC资金链；真实模型费用调用；云电脑部署；自动交易/盈利实证。
- **下一项高价值建设**：P0-B Coin显式Mint不依赖Pulse候选的只读UI/HTTP/SQLite接通→P0-C 使用有授权、现成真实归档校对Blix原源覆盖与首可得时间→P1-A 单Mint实际买→转→接收卖出/资金跨Mint可复查报告。若现有数据库缺真实经济表，先找原版采集/授权数据源负责的位置，不能让AI另建一个“补采事实层”。

**风险锚点**：如新的知识文档无法改变知识选取/专业判读/实际源码验收，则停止增加分类；如新的代码只让界面看起来可以研究而Mint身份或来源不一致，必须拒绝报告，而不是假装成品。当前`npm start`仍默认fail-close，隔离容器成功不准用作生产解锁凭据。

## 2026-11-14｜R-41：原版Blix真正隔离冷启动、重启与首个数据库初始化缺陷修复

**业务起点**：上一轮已经完成Coin→Intelligence导航，但不是原版Blix可运行验收。本轮从既有PR#23的实际 `npm start` 和 `server/server.js` 出发，**先测试安全门禁，再在外网彻底隔离的容器中运行原版完整服务**。不改变原版交易/账户功能语义，不运行真实钱包、RPC、收费AI或生产部署。

**首先修正上一轮引入的测试错误**：`test/intelligence-ui-candidates.test.mjs` 中深链接回归测试错误转义正则使完整Node测试在`52f270a`失败（前端构建和独立审计当时成功，不能冒充全CI成功）；`110b0469`改为直接验证实际文字及手动触发按钮，恢复绿灯。

**启动安全与实际验收路径**：
1. `test/read-only-audit.test.mjs` 现在在独立临时`RADAR_DATA`下真实执行`npm run --silent start`，清除原版危险运行确认环境变量，并断言在任何原版`server.js`模块导入/SQLite创建前以退出码2被拦截。`package.json`已将此测试加进默认完整`npm test`。这证明**缺授权时默认启动失败关闭**，不是服务安全认证。
2. 新增`scripts/verify-blix-airgap-boot.sh`及`.github/workflows/blix-airgap-boot.yml`。GitHub Actions先构建原Blix React，随后在`node:24-bookworm-slim`临时容器内运行**原版`server/server.js`**；参数 `--network none`、`--read-only`、`--cap-drop ALL`、`no-new-privileges`、资源上限、无Secrets、只读源码挂载和唯一临时`/data`数据库目录。容器只向内部loopback开放4420/4421，不映射公网端口。**这是离线诊断，不是允许用户关闭生产门禁**。
3. 首次真正冷启动暴露原版缺陷：`server/people.js`在Fomo模块完成建表前 eager `db.prepare('SELECT ... FROM fomo_traders')`，全新SQLite产生`ERR_SQLITE_ERROR: no such table: fomo_traders`，服务器立即退出。修复提交`0982817db62a63d4ca945800b7e2baff1d3d2c43`：保留各Fomo模块表的既有所有权，将次级头像来源SQL改为**首次查询时才编译**，某个可选表仍未初始化时独立跳过该来源、继续读取其它来源；不在AI层造库。新`test/people-cold-start.test.mjs`在真实独立Node子进程、全新SQLite中验证缺表不崩溃、其它来源随后建表后可读取，纳入完整测试。
4. 进一步将离线启动测试升级为**在同一个临时SQLite上冷启动→停止→第二次启动**，两次均真实HTTP检查`/api/health`、`/api/pulse`、React`/ `（4421）；关闭后执行SQLite`PRAGMA integrity_check`。 [双轮复启GitHub Actions #43550153919](https://github.com/sunshihao001/grok/actions/runs/43550153919) **SUCCESS**，原始日志包含 `BLIX_AIRGAP_BOOT_CYCLE_OK cycle=1`、`cycle=2`和`BLIX_AIRGAP_RESTART_SQLITE_INTEGRITY_OK`；此前首次成功在线CI [#43549973968](https://github.com/sunshihao001/grok/actions/runs/43549973968)。这不是实时行情源联网验证。

**证据边界与下一阻塞**：原版服务现已在完全封网容器里真实启动、可HTTP访问并重启，**不是**经过授权的联网只读运行模式；网络关闭也意味着无法检验PumpPortal/DEX/Helius/GMGN真实性、模型API、资产交易或实际机会收益。独立只读AI sidecar依旧需有真实`econ_transactions`归档与受许可模型配置；测试通过不代表Coin页面已经把AI结果直接嵌入原版面板。PR#23仍Draft/open、未部署，外部Uptime的失败与隔离启动不同。

**下一个真实任务**：先在用户确定的机器上核实Grok云电脑的Node24、磁盘持久化、端口/网络出口和只读权限边界；让原版市场数据源以可核费用/额度运行并保留首次观察时点与断流证据，随后用相同Mint联调原Blix→SQLite经济归档→本地AI服务→结果。禁止把沙箱运行直接当生产联网安全批准，也不另造第二套数据采集器。

## 2026-11-14｜R-40：PR23与blix无损研究合并 + 本地AI服务数据就绪门禁

**任务与交付目标**：承接R39“距离实际运行差什么”的P0阻塞，先消除累计 PR#23 与最新 `blix` 的 Git 合并冲突；然后修复现有**独立只读AI服务**把“已构造SQLite读取函数”误报为“已有可用本地SQLite”的真实启动就绪缺陷。保留原版Blix市场、账户、真实交易与Paper全部源码和本地风险拦截，不默默解锁原版完整运行或开启付费模型。

**已经实做的集成冲突修复**：
- 核对 GitHub `blix`、PR#23 与共同祖先 `3bc1f7d4` 的三方差异：当前 `blix` 相比PR#23主要多20个项目/知识文档改动，无原版运行核心差异。不能把其中8份双方新写的材料直接一边覆盖另一边。
- 使用三方逐行合并保留双方新增标题/段落，另以**按键、按来源项联合**的JSON合并 `knowledge/references/source-coverage-v0.1.json`，保留blix原11个外部参考、8轮旧研究、PR23新P1/P2调查记录以及来源覆盖字段；新增Synapse全分类及GMGN总览保留，未重写业务源码。
- 由现有PR#23提交 `9305637c` 与最新`blix` `1560528a` 创建双亲 `70932df9d5f11bb46731c9e00efcf7704bf7f547` 作为**同一PR23集成分支的普通快进更新**，没有合并草稿PR到正式`blix`。经GitHub最新核实：PR#23 `mergeable:true`、base SHA `1560528a`、Draft、open、未合并，比较 `behind:0`。该SHA [完整CI](https://github.com/sunshihao001/grok/actions/runs/43547571970)、[前端构建](https://github.com/sunshihao001/grok/actions/runs/43547572029)、[独立审计](https://github.com/sunshihao001/grok/actions/runs/43547571984) 均已PASS；外部Uptime仍失败，未混入成功项目。

**本地AI服务的真实运行阻塞与代码修复**：
- **错误入口**：`research-http.mjs` 旧 `ready()=typeof model==='function'&&typeof readEconomic==='function'`，即使 `BLIX_AI_DB_PATH` 指向不存在的文件或缺表的SQLite，仍可能显示健康就绪；点击研究后才在工具处失败，可能产生之前可避免的收费模型调用与任务预算消耗。
- **修正确切责任层**：`offline-economic-reader.mjs::probeExistingEconomicArchive` 在Node内建SQLite中以 `readOnly:true`、`PRAGMA query_only=ON` 核对**已有**文件与 `econ_transactions`/`econ_instructions`/`wallet_trades` 必要字段。永不创建数据库/启动原Blix/RPC。生产启动脚本 `scripts/start-intelligence-workbench.mjs` 将其接到 `createResearchHttpServer` 的可选 `sourceReadiness`。真实本机 `/health` 在无文件/缺schema时返回 `ready:false` 与不含机密路径的状态；`/research`和`/discover`在模型与任务预算之前拒绝，保持原有非预检调用方的兼容返回契约。
- **严格能力边界**：`ready:true` 只能证明模型函数已配置且**经济归档Schema可读**，不证明该Mint有数据、历史完整、模型API可达或交易盈利；任何缺源依然要保留UNKNOWN。原版 `npm start` 带真实交易/钱包与自动AI副作用，由 `scripts/read-only-audit.mjs --gate` 禁止不经风险认可启动；本轮**没有**改变原版运行安全策略、没有启动原版服务、没有授权支付，也不宣称已取得原版“全功能只读安全模式”。

**验收**：
- `test/ai-economic-workflow.test.mjs` 新增SQLite不存在/表缺失/已有归档三组实际文件/表结构检查，并比对前后SHA，严格无文件创建或修改。
- `test/intelligence-workbench-http.test.mjs` 新增受控伪模型测试：缺归档预检→HTTP503/健康非就绪、模型零调用、预算不消耗，模拟归档恢复后状态变就绪；另以子进程真启 `scripts/start-intelligence-workbench.mjs`，确认默认不开模型/交易原版HTTP路由，健康非就绪、研究拒绝。
- 中间提交 `fea1a174` / `85906615` 的CI出现旧测试中 `RESEARCH_NOT_CONFIGURED` 响应结构变化，**已通过** `648cba584b8ad0425948a22177aea61878bec1cf` 保留原调用方错误响应合同，同时在正式预检调用时返回具体`archiveStatus`；不掩盖中间回归。
- **本登记提交后最新 CI必须重新查最终 HEAD**，不能把已通过合并CI或代码修改的旧SHA当作真实运行验收。现有所有研究HTTP测试、GitHub CI均属**隔离本机模拟/文件测试**，仍未部署、联网调用真实AI、启动原版市场服务器或完成用户环境端到端。

**剩余阻塞与下一轮最短动作**：R0 当前P0“原版Blix安全市场服务启动”尚未完成，需要明确目标机器/真实配置、在无签名/无收费行为的隔离环境对源码与自动后台路由实测；Coin→真正Agent调用仍只在Intelligence页面接通，Coin Copilot仍为复制任务；若没有真实RPC事件归档，预检即使通过也不能算真实Mint调查。下一轮先用受控启动/健康/原版UI全流程实测与一份真实已授权SQLite，而不是再扩GMGN知识分类。

## 2026-11-14｜R-39：到期前取回真实DEX/RugCheck原档，发现第二枚同批Mint并校验机会假象

**为什么从R-38调整研究入口**：R-38已有对同一浏览器Pulse候选的合成AI A/B和严密的时点/Hash检查，再重复合成“B选中好币”只会空转。此前文档认为真实样本只有一个BNB，不足构成双币比较；**2026-11-14实际取回GitHub Actions原始ZIP后发现第一批同时包含第二枚SIS真实Mint**。这恢复了一个此前未利用的实证市场对照，但**并没有恢复原版Blix的真正两币候选队列、模型回执或市场优势**。

**数据恢复**：
- 从PR#16历史Actions [run 41266389009](https://github.com/sunshihao001/grok/actions/runs/41266389009)取回artifact `13067198705`，ZIP SHA256 `afeb32206d063a2f1e2ab68dbc35f736a1caa3fe093f8ecb13691171ced05053`（GitHub报2026-12-01到期），含BNB、SIS的DEX原始JSON；复核原始JSON SHA分别 `240dca2d3df8cfbf9e0f09d806d61b2ae6040abc07bcebc4b9dd3e07f3d09897`、`5cdeb33076e1df0a2efc24c1c3daf6b4cce4c3832ac131ddaf4f5ab105dbf7b4`。
- 从[run 41268982018](https://github.com/sunshihao001/grok/actions/runs/41268982018)和[run 41269179918](https://github.com/sunshihao001/grok/actions/runs/41269179918)取回artifact `13068437092`、`13068576712`，含BNB两次DEX和RugCheck原始JSON；GitHub报2026-11-15 03:23:32和03:26:31 UTC到期；全部源JSON SHA与旧归档报告相符。
- 本次会话已生成**完整17个原归档成员、三个原始ZIP、manifest SHA与双Mint有界Case**的下载包 `blix-20261101-original-market-snapshots-preserved-20261114.zip`（复合SHA256 `b8ade9d33bfc16cbbb43c78fa49415490f1860e08548bae06d4853ce2325bcf8`）。**该文件是ChatGPT本轮下载产物，尚未作为二进制文件永久提交GitHub**；在GitHub档案到期前下载到安全长期位置很重要。完整哈希表与原始业务区别见[单Mint审查新增真实双Mint来源段](single-mint-audit.md)。

**真正多币同次供应商观察的事实**（首次获取时间分别为2026-11-01 02:44:23.396和02:44:23.526 UTC）：
- BNB `EYqygbhZjP7EbM4fSn8devctnksAvPAD1Bt57XBFpump`：5个配对，主PumpSwap池报价`0.0008148` USD、流动性`$91,059.46`；Orca池`$47.83`、报价`0.0008145`。三次快照延续原研究，对Pool/Holder身份校核有用，非主网Swap验收。
- SIS `FdKdpz11GsTofLaNiddrhxrsE4APZYSSfLFqQ9YKpump`：7个配对，主PumpSwap池`0.0005512` USD、流动性`$64,871.47`；Orca池`0.0004137` USD、`$52.31`。Orca报价较主池约低24.9456%，而流动性约小`1240×`，不能称实际套利；另有四池无可用报价/流动性。
- 同源两币能说明**“池数多”与“流动性好”、不同池展示价差与“可执行收益”均不是同一判断**；但没有原Blix的完整发现/拒绝名单、源最早可见、实时双边路由报价/延迟、GMGN Radar真实历史导出，也没有真钱收益。

**离线程序交付（仅增加源数据fixture和检验，不造新市场引擎）**：
- `test/fixtures/public-provider-two-mints-20261101.json`：原ZIP+原始JSON哈希、两个Mint首次来源时间、主池/旁池原始数值、覆盖边界与UNKNOWN，全部为原档复算，不标伪“Blix Pulse已发现”。
- `test/public-provider-two-mint-history.test.mjs`：确认同批双Mint与来源而非原Blix Pulse名单；重算池深比及SIS近25%**展示**价差不构成可执行套利；通过既有 `followability-replay` 验证无首次可见时间/报价的真实样本为`UNKNOWN_SIGNAL_AVAILABILITY` / `MISSING_ENTRY_EXECUTION`。
- 两项测试已加入现有`package.json`的综合与`test:intelligence`脚本；未更改原版发现、Research、真实下单、API源或自动筛币。
- [包含新测试的提交c5e7778](https://github.com/sunshihao001/grok/actions/runs/43545133023)已有Node24综合CI PASS，独立[audit](https://github.com/sunshihao001/grok/actions/runs/43545133009) PASS；**后续证据文档/台账更新至最新HEAD时需按对应SHA重新查**，不能以旧绿灯证明未来提交。

**下一项真正能回答“专业增强发现优势了吗”的数据要求**：至少一次真实 Blix Pulse/Wallet 信号窗口中的**候选全集与拒绝理由、原始来源事件/捕获/浏览器首次可见时点、两版本同预算模型回执及延迟后真实可得报价**。没有这些条件时，R-38 A/B只证明合成输入条件下两种研究方案可以改变选择；R-39仅证明实际供应商两币市场结构存在分歧并能避免错误套利推断。**真实市场优势与净可跟随性仍未建立。**

**风险锚点**：这轮真实数据对过去“只有一个Mint”的认识做了修正，但没有推翻“真实A/B不可验”的结论。**若下一轮没有获取带真实首次可见时间和候选基线的源记录，不再无限增加类似合成A/B和模型分数**，优先保存源证据并寻找真正基线。

## 2026-11-14｜R-38：GMGN/Million/Synapse机会研究进入同候选离线A/B验收

**用户目标**：不再只做成熟项目名称/标签的抽象结合，而是让GMGN Wallet Radar、Million双向发现、Synapse分发/资金行为等与原Blix发现和Paper在**同一个真实业务目标**下产生可比较、可验收的差异。优先确认是否比原版早发现值得研究或可参与的Mint，而不是增加评分。前轮[原Blix参考产品再整合](https://github.com/sunshihao001/grok/blob/blix/docs/project/reference-driven-goal-model-v0.1.md#13-2026-11-14gmgn--既有成熟产品--blix机会优先全局再整合v04)仍是知识主真源；本轮新增**实际离线验收程序**，不另做交易终端/扫描器。

**真实历史样本**：[2026-11-01三次供应商归档复查](single-mint-audit.md)的`EYqygbhZjP7EbM4fSn8devctnksAvPAD1Bt57XBFpump`。主要PumpSwap池三次报价分别`0.0008148/0.0007653/0.0007819`美元，流动性约`$91,059/$88,619/$89,628`，Orca旁池仅约48美元，头部Token Account的Owner与主要AMM池地址精确匹配。**专业分析可提出库存方向、LP与公共设施假设，但既有档案没有逐笔真实Swap/LP、候选全集和当时可执行报价，因此无法评价真实A/B挑币率或收益。** 不把合成第二Mint混进这份真实归档。

**代码成果（现有PR#23集成分支）**：
1. 在 `server/intelligence/pulse-discovery.mjs` 的旧输入校验和发现回执加入 `candidateDigestSha256`，涵盖标准化Pulse候选数组及顺序、目标、browser时点、boardStatus；**仅证明两回执采用完全相同的浏览器输入，不证明提供方数据首次可见/完整性**。
2. 新纯函数 `server/intelligence/opportunity-read-comparison.mjs::compareObservedInvestigations` 只接受已有 `snapshot/baseline/enhanced` 调查回执，可选固定时点带源线索/纸面收据；验证A/B候选哈希和时点一致、不得选未经原始候选授权的Mint；有`firstAvailableAtMs`且晚于冻结浏览器时点的增量证据被拒；时间未知保持UNKNOWN。复用原 `followability-replay`，即便收据算正收益也不变成实盘Alpha。报告原样输出 `modelBenefitEstablished:false`、`NOT_REAL_MARKET_ADVANTAGE`，不可凭模型选中不同Mint称提高质量。
3. `test/opportunity-read-comparison.test.mjs` 使用**两种脚本mock模型**比较完全相同的两Mint合成Pulse输入：A只看市场资料，B收到标记为`SYNTHETIC_TEST_ONLY`的GMGN/Million式研究线索，允许Mint选择发生变化，但不得生成已确认市场优势。负例包含更改内容同数量哈希、增量晚到、未知首可见时点、外部Mint注入、坏缓存板、纸面假阳性。
4. 额外独立CLI `scripts/audit-opportunity-comparison-offline.mjs --input EXISTING_FROZEN_A_B.json` 只读有界本地JSON并输出详细对照报告；`test/offline-opportunity-comparison-cli.test.mjs` 确保输入SHA不变、缺文件不创建、非法输入拒绝。npm脚本`audit:opportunity-a-b:offline`可用于将来Grok云电脑真实离线历史的安全对照，但目前不会自己生成真实A/B回执或从外部抓全市场。
5. 以上测试已加入`package.json`原有`test`、`test:intelligence`，未改原版`research.js`、`brain.js`、`wtrack.js`、交易/钱包/签名代码，也未使用收费接口。

**已验收**：在增加第一个对照测试后的代码提交`3aac4ff5b688ca783ef6c8c1b89047fcffd92494`，[GitHub Node24 CI #43542355930](https://github.com/sunshihao001/grok/actions/runs/43542355930) **571/571综合、20/20安全、91/91经济证据、前端构建PASS**；[独立审计 #43542355842](https://github.com/sunshihao001/grok/actions/runs/43542355842) PASS。**后加CLI与本记录的最终SHA必须分别回看最新CI，不能沿用较早的绿灯**。Uptime原外部远程健康流程出现失败，不能把它混为对照测试用例失败或忽略为上线验收成功。

**仍未实现/未验的工作**：①Blix原版完整候选Universe的历史留存与遗漏；②从钱包而非Pulse新增的Mint必须另作来源覆盖/时点对照；③全市场实时数据、GMGN/OKX真实接口和模型A/B；④真实交易信号首次对人可见时间；⑤真实双边可成交报价/失败/退出；⑥样本外收益与真正的回访学习；⑦PR#23与blix基线仍有合并冲突、未合并。下一次要**先获取同一真实观察窗口的候选和来源时间档案**并验证历史覆盖，而不是继续堆合成正收益测试。

[同Mint真实证据及离线对照详细报告](blix-ai-investigation-product-comparison-20261113.md#10-2026-11-14gmgnmillionsynapse-与原-blix-同批候选的首次离线-ab-验收)。

## 2026-11-14｜R-37：GMGN与历史成熟项目重新梳理的知识承接（不重造代码）

**本轮依据用户提出的“GMGN这些有用的项目与之前看过的项目结合重新梳理”进行源级复核。** 原位成果位于**另一个分支**（本PR的base `blix`）：[参考成品逆向目标体系新增第13节](https://github.com/sunshihao001/grok/blob/blix/docs/project/reference-driven-goal-model-v0.1.md#13-2026-11-14gmgn--既有成熟产品--blix机会优先全局再整合v04)。2026-11-14 已再次检查当前PR #23仍Draft/open/未合并/mergeable=false；**本PR工作树没有因链接自动包含那份blix知识修订，不应声称已合并**。

**新增研究结论与工程连接**：
- GMGN官方 [Wallet Radar](https://docs.gmgn.ai/index/wallet-radar.md)可从多个Mint查重复交易、较早买入、共同持有与历史利润，最贴近现有 [Million](https://github.com/Kelows/million) Token↔Wallet 双向发现与本项目跨币群体入口；但重叠地址/共Slot/同源付款均不代表同控。
- GMGN [wallet-score](https://github.com/GMGNAI/gmgn-skills/blob/main/skills/gmgn-wallet-score/SKILL.md)区分钱包历史Track Record与跟单者可获得的Copyability，涉及跟随延迟、滑点、费用、持仓节奏；对应原Blix Paper/Track Record、PR23 followability-replay及Million的copyability，不将供应商评分当实盘Alpha。
- GMGN [First70/Insider](https://docs.gmgn.ai/index/insider-traders-snipers-first-70-buyers.md)明确存在部分持仓/卖出与转仓状态难辨的限制。R35/R36已在现有PR23经济档案层做了可复核的Swap+Transfer说明，避免在AI层重新计算源交易。
- [OKX OnchainOS](https://github.com/okx/onchainos-skills)、[PumpTrace](https://github.com/AntC215/Pumptrace)、[Pulse](https://github.com/nirholas/pulse)、[HoldTech](https://github.com/co-numina/holdtech)以及Synapse用户原笔记、Nansen/Cielo/Arkham/Bubblemaps/pumpwatch/PumpGrok、旧Hermes/qb-/meme-均已按“业务结果→不同专业机制→现有Blix承接→证据/成本/授权差距”在blix文档中重新对照。**历史65项候选目录仍是全量来源索引，不表示本次65项都再次独立核验**。

**不会因此改造的部分**：原Blix已存在的市场发现/Wallet/BubbleMap/Risk/Paper与PR23只读经济采集、原版受保护Research；不拉GMGN付费源/交易钱包、不复制第二套筛币或UI、不把供应商标签堆成“庄家分数”。

**下一次真实增量验收入口**：以同一批有完整发现时点与拒绝理由的Mint，对照原版Blix，观察“多Mint→钱包候选→Mint反查”的新发现和真/伪独立群体，对已到手行情做只读费用/时效/退出判定；计入失败样本/旧盲点，只有超越原版基线时才建议接入独立自动化能力。原来的“研究优先级 vs 交易机会”保留可并存输出，**尚无真实市场优势验证**。

**状态**：SOURCE_REVIEW + DOC_COMMITTED(blix) + PR_REGISTER_POINTER；本项没有新增生产代码、API实跑、付费或真实订单，**不能引用此前CI证明本轮研究改善交易收益**。

## 2026-11-14｜R-36：原版 Research 钱包数语义与同签名交易证据进入 AI 工作台

**起点与责任边界**：承接 R-35 的两个已验证边界：原版 `research.js::gather` 统计 `COUNT(DISTINCT wt.wallet)`（当前 watching=1、side=buy、同 Mint、无历史时窗），不是独立经济主体；`wtrack.parseTransfer` 对「同笔买入+独立 Token 转移」无法提供完整单动作摘要，但 PR #23 的 `economic-events.mjs` 已归档指令级转移。**本轮不解除受保护的 `server/research.js` 文件校验，不改原交易/签名/付款代码，不新建 RPC 采集器或数据库。**

**实际增量（已提交到 PR #23 现有集成分支）**：

1. `scripts/inspect-economic-mint.mjs` 使用已有 SQLite 只读文件和现存 `wallet_trades`、`wallets` 表，在表结构可用时执行与原版 Research 相同条件的**不同跟踪买入地址计数**，并记录时间口径 `ALL_LOCALLY_STORED_WALLET_TRADE_ROWS_NO_TIME_CUTOFF`；表缺失返回 null / UNKNOWN，启发式关系组与独立经济主体都保持 null / UNKNOWN。这个报告不进入原版 Research 的评级逻辑，也不是改写用户跟踪名单。
2. 通过同一份已保存的 `econ_transactions/econ_instructions` RPC 指令与 `wallet_trades` 摘要，逐条给已核转移事件新增 `sameSignatureSenderBuySummaryObserved`。它的含义是「发出方同笔签名有本地买入摘要，且另有 Token 转移指令」，**不**代表这两个动作可以相加、不代表转仓=卖出、更不证明后续卖出的就是这批库存。RPC 完整性、Owner 和指令位置仍由原经济证据链负责。
3. 现有 `server/intelligence/mint-economic-evidence.mjs` 向模型/调用方传递源标记的 `facts.trackedWalletActivity` 与每条 `facts.recipients` 的同签名标记，同时增加不确定性说明。没有新增 Agent 工具或授权。
4. 现有 `web/src/pages/Intelligence.tsx` AI 研究收据界面（**非原 WTrack 页**）展示原始地址数、关系组及真实控制者未知，以及同笔买入摘要与 Token 转移候选，清楚提醒旧 WTrack 简化列表可能不显示混合交易。原版 Pulse、Research、WTrack 和交易入口保留。
5. `test/offline-mint-report.test.mjs` 使用 3 个地址、2 个 watched、重复买入、合成「Pool→A 买入并 A→B 转移」fixture 验证：原始跟踪地址数为 2，组数 UNKNOWN；归档指令 A→B 400 单位仍可发现，同笔买入标记为真；同一 Pool 转移不被标为 A 买入；AI 证据适配透传且 SQLite 前后 SHA256 不变。此前缺表时的 UNKNOWN 与只读测试继续保持。
6. `test/intelligence-ui-candidates.test.mjs` 增加静态 UI 审查，保障新语义文字及同签名混合事件提示不丢失。前端应再由独立 Node24 CI 的 TypeScript/Vite 编译验收；静态匹配并非界面实操测试。

**已验证层级（在本段写入前）**：包含离线 Mint 新增测试的代码提交 `b8900820c29d233d2ebfea6362adb829e98e02de` 已通过 [Node24 综合 CI](https://github.com/sunshihao001/grok/actions/runs/43536813708) 和 [审计](https://github.com/sunshihao001/grok/actions/runs/43536813668)。**后续 UI/静态测试头提交 `c8596e8064f25752c1468cf9c349b4a049cc5739` 的 CI 在本段落写入时还没有可核验结果，不能沿用旧绿灯冒充最终 HEAD 通过。** Uptime 外部服务检查失败属于既有独立事项。

**尚未完成与下一步验收**：真正原版 `research.js` 的深读提示词仍只接收 legacy raw count，AI 研究工作台通过独立能力追加语义，不等于原版已经换算关系组。WTrack 原有普通交易列表尚未接入已捕获混合交易的只读注释，且本轮**没有开放其原过滤条件**以防将池/路由交换腿误写成普通转仓。下一项应在不破坏原版保留基线下核对 UI 数据契约，选择受控 Mint 的**同一触发时刻**，对照原版候选与现有专业解释的误报/漏报以及可执行成本；主网历史、实盘盈利仍 UNKNOWN。

## 2026-11-14｜R-35：钱包群组归因与同笔转仓的跨模块契约实测

**本轮根据用户确认的工作起点**：对照 Synapse 全分类研究，针对 Blix walletSignals、Research、WTrack 与 PR #23 经济证据的两处实际语义问题，在已有责任层进行有限修改/离线验收，**没有新增市场扫描器、RPC 数据源、AI Bot、交易入口**。经济归因以真实事件和当前覆盖为限。

**C1｜钱包数量与群组归因已做源码级纠正 + 回归测试**：
- 原 `server/wallets.js::walletSignals` 对 `independent()` 启发式关系分组使用“独立钱包”口径，且将 90 秒内同步买入说成“通常意味着同一操作者或复制机器人”。两个判断均超过证据：clusters() 的同币同期交易、共同手续费付款人不能直接确定经济主体。
- 在**现有 walletSignals** 原位改为：记录原始地址数与启发式关系组数；真实独立经济主体为 `UNKNOWN`；同期买入仅为时间事实，既不能证明同控，也不能证明相互独立需求。现有安全门禁和不安全代币提示保留，原本监控事件触发逻辑不变；保留代币符号的 `$` 显示。
- 新增 `test/wallet-signal-interpretation.test.mjs`，三合成钱包 A/B/C 中 A、B 共享第三方手续费付款人，C 单独买入；相同 Mint 上 `COUNT(DISTINCT wallet)=3`，现有 `independent()` 启发式组数为 2，测试要求告警不声称共同控制、不夸大独立需求，并维持不安全资产警示。此**不是**确认 A/B 由同一个人控制。

**C2｜同笔 Swap+Token Transfer：源侧证据存在，旧 WTrack 摘要有视图边界**：
- 直接沿用现有 `test/wallet-evidence-chain.test.mjs` 的合成“Pool→A 1000、A→B 400、A 净增 600”交易，确认 `wtrack.parseTransfer(tx,A)` 对该混合动作返回 `null`，而 `wallets.readTx` 通过现有 `economic-events.mjs` 原始 RPC 存档仍可将 A→B 的 400 单位指令作为 `recipientCandidates` 追踪。**旧 WTrack 当前视图不显示不能当作链上没有转仓**。
- 原本 `wtrack.js::fromTx` 检测 Swap 就直接返回，确有“混合交易不进入普通转账馈送”的源码条件；本轮未莽撞放开这道保护（可能把 DEX 资金池腿误标普通钱包转账），**没有宣称已经修复其 UI/馈送覆盖**。应在原 WTrack 责任层先设计与历史结构兼容且可区分交易池的安全增量，或通过已有 PR #23 经济调查面板提供指令级事实，不另建源采集器。
- `server/research.js` 仍统计原始钱包地址数，尚未使用上述关系组口径；现已用独立测试量化两者不同，但**未修改原 Research 受保护逻辑**。下次应明确 API 字段语义或经原版保留回归后做针对性衔接，不假装全产品统计一致性已完成。

**CI 实际核验（代码 HEAD `97068d589658e9610361bd2a1c44289fa47f7650`）**：
- [Node24 测试流水线 #43532644105](https://github.com/sunshihao001/grok/actions/runs/43532644105)：**564/564 全部通过、20/20 安全通过、90/90 经济证据专项通过**，同时跑过静态前端构建。
- [独立审计 #43532644125](https://github.com/sunshihao001/grok/actions/runs/43532644125)：**PASS**。此前两个 CI 失败来自本轮测试标题 `$` 字符的替换错误，已修正并经仓库回读、最终 CI 重新确认。不能把中途失败隐去，亦不能把外部网站 uptime 测试失败混作本代码回归。
- **未实施**：原版 Blix 全服务启动、真实 RPC/钱包历史回放、云环境部署、模型费用、交易、签名、付款、独立利润证明；PR #23 仍 Draft 且未合并。

**下一项高价值验收**：冻结同一 Mint 的观察时点与钱包名单，比较原版 Early/Triage/Research/Wallet 信号与证据增强版本的发现结果；先确定 source/consumer 字段语义、混合动作在 WTrack UI 的安全显示契约，保持原有数据源唯一。若增强只增加标签与文件而无纠错或机会发现增量，停止扩建。

## 2026-11-14｜R-34：RPC实时流中断状态在原源层暴露，防止重连被误读为补回

**发现与边界**：server/rpc-stream.js的重新订阅从tip继续，单靠连接状态`connected:true`不能证明中断期间消息已重放；这与原版engine.js有界发行补查、wallets.js签名轮询并不冲突。此项是**源连接状态语义**修正，不是已证实链上漏包或缺少补查。

**已实施**：在现有server/rpc-stream.js的onStatus中为失败/重连增加`coverageGap`（since、reason、until、recovered:false），保留原connected/error；该字段表示此RPC流本身**尚未提供重放收据**，不是断言其他原版补查失效。test/intelligence-source-readiness.test.mjs加入FakeSocket重连正反测试。无平行数据采集器、无新AI历史补齐、无真实RPC、无交易/签名。

**当前效果与待验证**：这只是已有上游回调的可观测状态，消费者尚未验证是否读取coverageGap，不能声称下游报告已正确降级或源端恢复完整。需按最新HEAD核查CI，真实供应商回放与跨模块受益UNKNOWN。下一步应先查看既有status消费者，避免为了传播一个字段新增并行状态系统。


## 2026-11-14｜R-33：纠偏实际工程试点——无旧锚点的钱包签名扫描错误判定“已覆盖”

**目标与授权**：接续R-31/32“主动发现→定位负责层→修复→验证”，并继承R-30“数据源问题优先改善原采集层，不在AI报告私补数据”。本轮找到可由源码逻辑复现、可隔离修复的真正判断错误，而不是再扩纠偏术语。

**被证实的代码逻辑缺陷**：原server/wallets.js::pageSignatures在first=false且lastSig=null时把reached初始化为true。若扫描RPC签名每页均满50条，因pages预算耗尽、没有观察到旧锚点或短页时，函数仍返回reached=true；下游checkpointWalletPage可能记录INCREMENTAL_ANCHOR_REACHED，误导“当前窗口已追溯到边界”，虽walletSignatureCoverage.historyComplete仍保持false。复现条件并不证明真实RPC历史曾发生特定漏包，只证明逻辑存在过度确认。

**修复在正确责任层**：wallets.js::pageSignatures改为首次采样以外默认reached=false，直到实际遇到短页或显式旧锚点；已存在wallet-signature-coverage.mjs继续承担窗口、缺口/风险与游标的唯一记录。原miss日志从“the oldest were skipped”的确定陈述改为“older events may be missing”的正确不确定性，避免纠偏误报。未更改外部供应商、AI sidecar、新建游标、交易/签名入口或数据库结构。

**离线验收**：test/wallet-evidence-chain.test.mjs新增正反测试：无锚点增量扫描连续两满页（page budget）必须reached=false；短页自然结束和旧锚点场景仍true。既有test/wallet-signature-coverage.test.mjs已有reached=false持久化与historical risk测试。GitHub Actions测试/审计状态需核最后分支HEAD；本登记不预判真实主网覆盖。

**跨层影响**：O2关键钱包、O3资金Token经济链、O4跨Mint、S4血缘/来源、S5覆盖契约、S6测试、S7纠偏与防复发。通过源层共同函数影响所有钱包用户；下游报告不再直接复写RPC采集逻辑。

**仍未知**：无真实RPC/网络重放，本轮不能证明供应商实际遗漏率或补查完整性，也没有增加签名源头本身提供的事件数量。纠正的是**检测到不足时不错误报“已完整”**，属于更可靠的源数据覆盖评价，而非承诺填补历史数据。


## 2026-11-13｜R-32：纠偏机制第一次纠正自身错误诊断（已执行的跨模块复核）

**原诊断的问题**：前面的数据源责任台账只看到了server/sources.js::pumpStream里有重连、无独立历史补查，于是容易把该文件缺口扩大成“原Blix发行补查能力缺失”，进而推动新建采集逻辑。**这是证据覆盖范围错误，属于知识/源码审查失效，而不是已证明的运行BUG。**

**这轮新增的原仓源码事实**：
- server/engine.js::fillLaunchGaps()由server/livetrades.js::onLiveCreate供给链上发行事件，和PumpPortal共同发现；engine.js::backfillLaunches()从pump.fun近期列表按最多8页启动、最多4页周期补查（45秒），429停止；server/engine.js::scanRecent()另查其他发行平台近期代币。**Blix已具备有界发行回补和多来源交叉发现**。
- server/livetrades.js::loadState有2分钟内的状态恢复；这是恢复快照，不等于实时流断线期间所有交易补齐。
- server/wallets.js::pollOne/pageSignatures已提供钱包交易签名轮询补查，并经wallet-signature-coverage.mjs记录原子游标、窗口与gap。不能提议AI再建一套钱包签名源。
- server/rpc-stream.js对过期流从tip重连的行为仍成立，但“哪个具体钱包/市场事件因此漏掉、已有哪个补查组件能否弥补”需限定流种类和时间窗口，不能将不同发行、市场交易、钱包处理流混为一个事故。

**已经修复的是项目错误判断**：在[多层锚点第11–12节](cross-layer-anchor-map-20261113.md)明确撤回“缺少发行补查本身”的宽泛假设；保留真正待验问题：**已有补查对源时点、原始交易、特定断流的历史完整性与可观测coverage能否提供独立收据**。此修订为DOCUMENT_DIAGNOSIS_CORRECTED / SOURCE_CODE_REVIEWED，不能谎称发现或修复了实际漏包问题。

**新的可检验工作起点**：在R0权限范围和实际可取得的原版源证据内，选一个断流或历史不足场景，先对比engine现有补查、钱包轮询与不同RPC源的实际覆盖，再确认是否仍缺独立gap记录、重放或质量验收；必要修复只落在各自**既有**来源所有者。不在AI sidecar另造源。若现有机制已经足够，则保留观察而不增加代码。

**纠偏是否有效的证据**：这轮已从狭窄文件观察纠正为跨模块实际代码事实并避免错误开发方向；真实漏包恢复效果仍UNKNOWN，尚无新增主网/模型/付费执行。今后每条源端缺陷候选在提修复前至少查完同责任链的现有补偿机制；不要求所有小bug执行复杂RCA。


## 2026-11-13｜R-31：纠偏概念全层扩写——定位源头，修责任层，防止过度纠偏

**用户明确提出**：多个项目部位存在纠错需求，需要把“纠偏”作为完整能力打磨；它不限于改错文案或代码缺陷，涵盖目标、知识、来源、语义、采样、设计、程序、验收和AI任务选择。**总目标O1–O6不变，仍保留完整原Blix和只读扩展，不额外建设纠偏Agent。**

**本轮承接的两个权威位置**：
- [ai-d第13节：偏差/修正/根因/CAPA/单环双环学习](https://github.com/sunshihao001/ai-d/blob/main/knowledge/foundations/cross-layer-project-anchors.md#13-2026-11-13纠偏能力的深层扩写纠错校准根因修复与学习v03)，作为跨项目方法来源。
- [Blix多层锚点第12节：纠偏对象、归属、样例与验证](cross-layer-anchor-map-20261113.md#12-2026-11-13纠偏的专业扩写从修一处错到首个失效环节职责与全链结果-v03)，只在现有O1–O6/源/代码/测试中追查，不创建新的全仓映射引擎。

**源码核对与风险优先级**：原版rpc-stream.js重连有从链头接续且跳过消息的明确实现取舍；sources.js PumpPortal WS已有重连，**但不能只看此文件就推断Blix没有发行补查**：engine.js::backfillLaunches已有启动和周期有界近期列表回填，fillLaunchGaps通过livetrades.js交叉发现；钱包端wallets.js已有轮询补查，wallet-signature-coverage.mjs仍清楚记录初次采样不足/历史不完整，economic-claim-trace.mjs明确sell摘要不能证明同批转入库存；pulse-discovery.mjs只处理有限浏览器候选；followability-replay.mjs可计算有严格来源的纸面收据但不证明真实盈利。**这些只是源可见事实与潜在错误传播路径，不证明供应商/真实市场实际漏包或已验证的具体资金错误**。见原映射中带证据等级的优先对象表。


## 2026-11-25｜R-56：弱历史 inbound 不得覆盖当前交易的强歧义证据

**本轮高价值缺口**：复核 R-54 Token-2022 fee 与 R-53 mixed-flow 判断在同一 `recipientOutcomes()` 路径中的优先级。源码显示，`priorInbound` 只证明“该接收钱包在更早时间有过同 Mint inbound activity”，证据强度明显低于当前交易的 mixed same-Mint flow 或 Token-2022 transfer-fee 事实。

**发现**：原逻辑会在当前交易已经得到 `INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS` 或 `TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN` 后，再用任意更早 inbound 覆盖为 `PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS`。这会丢失更强、与当前交易直接相关的证据。

**修正**：仅当当前 `inventoryLink` 为 `PROVENANCE_UNKNOWN` 或 `AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN` 时，弱 prior-inbound context 才能覆盖；不得覆盖 `INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS`、`CANNOT_BE_FULLY_SOURCED_FROM_THIS_SINGLE_TRANSFER` 或 `TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN`。

**证据等级**：源码修正 = `CODE_OBSERVED`；现有 R-53/R-54 fixtures 可作为离线回归入口，但本次新 HEAD 的 CI = `UNKNOWN/NOT VERIFIED`，真实主网库存归因 = `UNKNOWN`。本修正不证明 provenance、common control、PnL 或交易机会。

**外部反证**：Solana 官方 `getTransaction` 将 innerInstructions、pre/post token balances、fee 分开定义；token balance 是 account-level state，而 instruction amount/fee 是 execution-level facts，因此不同证据强度不应在后处理阶段互相覆盖。citeturn149341search1turn149341search12 GitHub 的 solana-explain 也将 token balance fixtures、WSOL wrap/unwrap、Jupiter swap 与 Token-2022 fee 作为不同 transaction cases，而不是用单一 net delta 解释全部行为。citeturn149341search17

**下一阻断**：继续 R-56/R-57 的最高价值验证应是把一个真实 archived transaction 同时跑过 mixed-flow、Token-2022 fee、WSOL/SOL balance 与 block order，确认当前证据优先级在真实样本上不会产生错误升级。
## 2026-11-30｜R-61：Mint/Holder 分母与来源身份不能由请求路径隐式证明

**本轮选择原因**：R-56/R-60 已把经济事件证据优先级与时间窗口边界钉在 PR #23；下一处更高业务价值的单 Mint 证据缺口是 AI 工作台目前读取的 holder 百分比。源码审计发现 holdersFor() 在 knownSupply(mint) 未就绪时对任意 Mint 使用默认 1B 分母；同时 mint-facts 原来没有接收响应中的 Mint 身份/分母来源，因而 AI 看到的 top10Pct 无法区分供应商已报 supply、默认假设与未知。

**原始源码依据**：
- server/holders.js 原实现为 const sup = knownSupply(mint) || SUPPLY；SUPPLY = 1e9，注释语义是 pump.fun coin，但函数自身没有在未知 supply 时证明该 Mint 属于这一固定分母。
- server/jup.js::knownSupply() 只返回本地已缓存的 Jupiter/链上 supply；Jupiter 未返回且非 major-mint 时可以是 null，因此 holder 百分比会落入默认 1B。
- server/intelligence/mint-facts.mjs 原先直接接受 /api/holders/:mint 返回的 top10/top，没有验证 holder response 的 mint，也没有供给分母 provenance。

**已实施（现有 PR #23 集成分支，最小可逆）**：
1. holdersFor() 增加 mint 与 supplyBasis：JUPITER_REPORTED 或 DEFAULT_1B_ASSUMPTION。没有删除原 holder 计算，也没有改变原产品交易/监控入口。
2. mint-facts 升级 schema 0.2：若 holder response 显式 Mint 与请求 Mint 不一致，整份 holder ledger quarantine 为 SOURCE_MISMATCH；仅通过请求 URL 绑定时标为 REQUEST_PATH_ONLY。
3. supplyBasis 必须通过白名单和数值校验；默认 1B 明确进入 UNKNOWN；Jupiter 报告的 supply 也明确是 supplier-reported、不是独立链上验证。
4. malformed holder rows 被隔离而非把 null 映射成可用地址/百分比。
5. 新增 3 个离线回归：错 Mint quarantine、默认分母显式 UNKNOWN + malformed row 隔离、legacy response 保留真实 0 但不伪造 identity/denominator。

**证据等级**：
- 源码修改：CODE_OBSERVED / COMMITTED
- 回归测试代码：COMMITTED / CI_PENDING
- 真实主网 holder supply：UNKNOWN
- Jupiter supply 与链上 supply 一致性：UNKNOWN
- holder 百分比是否因此改善交易判断：UNKNOWN
- wallet/controller identity：UNKNOWN
- PnL/机会价值：UNKNOWN

**未做**：没有启动原 Blix server、没有真实 RPC、没有模型付费、没有交易/签名/广播/部署、没有合并 PR #23/#24。

**下一可证伪条件**：当前 HEAD 的 Node24 full/evidence/security CI 必须通过；随后用一个真实 archived Mint，同时拿到 getTokenSupply 与现有 Jupiter supply，对比 holdersFor() 的 supplyBasis 和实际分母。若 Jupiter 与链上存在可重复偏差，下一步只修现有 supply 责任层，不在 AI 层补猜测。

## 2026-12-03｜R-64：跨 Mint 资金路径的本地时间戳会静默过滤真实 slot 顺序候选

**本轮选择原因**：R-63 已把“当前 Holder ≠ PnL”边界固定；继续回读现有 economic-events.mjs 后发现更高价值的实际缺口在跨 Mint 路径：crossMintCandidates() 同时使用已捕获交易的 canonical slot 和 wallet_trades 的本地 t 时间。旧 SQL 要求 seller 的本地 t <= funding transaction.block_time、buyer 的本地 t >= funding block_time 且 buyer.t-seller.t 在窗口内。wallet_trades.t 是本地读入时间/摘要时间，不是链上 blockTime；因此一个本地时钟/消费延迟与 RPC blockTime 不一致的合法路径可能被 SQL 静默过滤，而系统没有告诉 AI “路径存在但时间证据冲突”。

**协议反证**：Solana getTransaction 明确同时返回 slot 与 blockTime；slot 是交易被处理所在 slot，而 blockTime 是 estimated production time，且可以为 null。getBlock 还提供同一 slot 内的 transactions 顺序；当前项目已有 block_tx_index 责任层。因此跨 Mint 候选的链上先后应优先使用 slot，估计时间只用于窗口证据，而不是用本地消费时间做硬过滤。citeturn268674search0turn268674search1

**原始源码缺陷**：server/economic-events.mjs::crossMintCandidates() 原 SQL 使用 a.t / b.t 与 t.block_time*1000 比较；这把本地 wallet_trades 时间和 RPC estimated blockTime 混为同一时钟。recipientOutcomes() 后续又按 sold_at 本地时间过滤 cross-Mint 候选。

**原位修正**：
1. crossMintCandidates() 删除 a.t/b.t 对 funding blockTime 的硬过滤，改用已有 ta.slot < funding.slot < tb.slot 作为 canonical ordering。
2. 同时返回 seller/funding/buyer 的 RPC block_time，并计算 timingEvidence：WITHIN_ESTIMATED_TIME_WINDOW、CHAIN_ORDER_TIME_CONFLICT、TIME_WINDOW_UNKNOWN、OUTSIDE_ESTIMATED_TIME_WINDOW。
3. recipientOutcomes() 的 cross-Mint follow-up 改用 sell_slot > transfer slot + timingEvidence，而不再使用本地 sold_at 作为链上顺序/窗口过滤。
4. test/wallet-evidence-chain.test.mjs 增加本地 wallet_trade 时间故意偏移的反例：同一 canonical slot 路径仍必须被发现并标为 WITHIN_ESTIMATED_TIME_WINDOW。

**重要限制**：本轮不是证明任何真实主网资金关系成立。crossMintCandidates 仍只覆盖已有 wallet_trades + 已捕获 System SOL transfers；接收地址/买入地址不能因此被认定为同一控制者，SOL transfer 也不能因此被认定为唯一资金来源。没有真实主网 replay，不能估计该类时间偏移的实际发生率。

**证据等级**：
- 源码：CODE_OBSERVED / COMMITTED（c8d135f、f1737da、5391f82）。
- 离线回归：COMMITTED（4810f209），但当前最新 HEAD 尚未有可核验 GitHub Actions run，故 CI=UNKNOWN。
- 真实主网：UNKNOWN。
- 模型解释：不涉及；仍由 AI facts 的 provenance/unknowns 约束。

**下一阻断 / 可证伪条件**：先取得一个许可的 archived transaction/block 样本，验证同一跨 Mint 路径的 sell slot → funding slot → buy slot 与 blockTime 三层关系；特别寻找 blockTime null/异常或同 slot 情况。如果真实样本与 slot-first 规则一致，R-64 停止，不继续增加时间模型；若同 slot 需要 block transaction index 才能判定，再只扩充现有 block order responsibility layer。


## 2026-12-04｜R-65：跨 Mint 候选在同一 slot 内会被旧严格 slot 比较静默漏掉；现有 block_tx_index 可安全补回

**本轮选择原因**：R-64 已修正本地 wallet_trades.t 不应作为链上先后过滤条件，但回读最新 crossMintCandidates() 后发现仍有一个更窄、可直接复现的漏报：SQL 仍要求 ta.slot < t.slot AND t.slot < tb.slot。因此即使现有 econ_transactions.block_tx_index 已记录，同一 slot 内按交易顺序成立的 sell → SOL funding → next-Mint buy 也会被直接排除。这属于真实候选漏检，不是继续增加时间模型。

**官方协议依据**：Solana getTransaction 的确认交易结构包含 slot、estimated blockTime，以及在 Agave v4.0+ 节点上可提供的 transactionIndex；官方 JSON 结构明确说明 transactionIndex 是交易在其 block 中从 0 开始的位置。getBlock 返回一个 slot 的交易数组，且 signatures 与交易顺序对应。因此 (slot, transactionIndex) 可以作为已有证据表中的链上顺序；缺少同 slot 两侧 index 时必须保持 UNKNOWN。citeturn506699search0turn506699search11

**跨项目反证**：shaurya35/solana-realtime-indexer 将 slot/gap/recovery 作为索引器的核心事实，并用真实 mainnet golden fixture + verify-range 验证连续性；Hiraeth010/escapement-indexer 也明确以 slots 而不是 seconds 作为可复现账本顺序。两者支持“slot 是主顺序轴、时间是辅助证据”的工程取向，但不证明 Blix 当前跨 Mint 业务关系在主网上准确。citeturn506699search4turn506699search1

**已实施（现有责任层，最小可逆）**：
1. server/economic-events.mjs::crossMintCandidates() 改为 (slot, block_tx_index) 有条件排序：不同 slot 直接按 slot；同 slot 只有当 sell→funding、funding→buy 两侧的 block_tx_index 都存在且严格递增时才保留。
2. 没有 block index 的同-slot候选不猜、不降级为时间排序，直接保持未观察候选，避免把同 slot 的执行顺序伪造出来。
3. 原有 timingEvidence 继续只承担 estimated blockTime 窗口/冲突说明，不承担链上先后。
4. test/wallet-evidence-chain.test.mjs 增加正反例：同 slot + 已记录 block order 必须发现跨 Mint candidate；清空三笔 block_tx_index 后同 slot candidate 必须消失，保持 UNKNOWN。

**证据等级**：
- 源码：CODE_OBSERVED / COMMITTED（1676256e、3351a15f）。
- 离线回归：CODE_PRESENT / CI_PENDING；当前最新 HEAD 尚无可核验 GitHub Actions run，故 CI = UNKNOWN。
- 真实主网同-slot跨 Mint 发生率：UNKNOWN。
- 真实主网 archived replay：UNKNOWN。
- SOL transfer 是否唯一资金来源：UNKNOWN。
- 钱包是否同一控制者：UNKNOWN。
- 库存/PnL：UNKNOWN。
- 模型解释：未涉及；仍保持 candidate-only / no-common-control 语义。

**未做**：没有启动原 Blix server、没有调用实时主网 RPC、没有交易/签名/广播/部署、没有合并 PR #23/#24、没有新增供应商或状态机。

**下一项阻断 / 可证伪条件**：需要一个许可的 finalized archived mainnet block/transaction 样本，验证三笔真实交易在同一 slot 时 (slot, transactionIndex) 与当前 SQL 条件一致；若样本中同-slot候选存在且 index 可取得，R-65 的修正成立。若历史节点/响应不提供 index，则保持 UNKNOWN，不再以 blockTime 猜顺序。

## 2026-12-05｜R-66：增量签名扫描在“窗口未验证”时仍会推进 last_sig，存在永久跳过旧签名的恢复缺口

本轮最高价值缺口：R-65/PR #25 已把 recipient 的 blockTime 秒/毫秒单位问题和同slot顺序门槛列为候选修正；继续回读同一条链的工程恢复层，发现更基础的实际风险：pageSignatures() 在增量扫描无法到达既有 last_sig 时会返回 reached=false，但 checkpointWalletPage() 原实现仍无条件把 wallets.last_sig 更新成当前页的 newest signature。这样下一轮会从 newest 继续向后查，原来未验证的 newest→old anchor 区间可能被永久跳过。现有 wallet_sig_windows.gaps_seen 只能记录“有缺口”，不能恢复已经越过的 cursor，因此这是实际的 resume correctness 缺口。

源码依据：
- server/wallets.js::pageSignatures() 已明确：reached=false 表示 bounded window / anchor 未验证，旧区间可能缺失。
- server/wallets.js::pollOne() 会把 all 交给现有 checkpointWalletPage()，随后再 enqueue；因此 checkpoint 的 cursor 是否推进直接决定下一次历史扫描起点。
- 原 server/wallet-signature-coverage.mjs::checkpointWalletPage() 无论 reached 是否为真都写入 newest。
- 这与函数自身语义冲突：它记录 WINDOW_TRUNCATED_OR_ANCHOR_LOST，却同时把 durable cursor 越过了该未验证区间。

可复现反例：
1. 当前 last_sig=known-anchor。
2. 下一次增量页得到 newest,middle，但 RPC page budget 到期，reached=false。
3. 旧实现把 last_sig 改成 newest。
4. 下一轮使用 until=newest，不会再以 known-anchor 为边界扫描中间缺口；即使数据库保留 gaps_seen=1，这些尚未返回的旧签名没有自动重放入口。
5. 新实现：只有 first=true 或 reached=true 才推进到 newest；增量窗口未验证时保留 priorAnchor，同时保留当前页 jobs。

原位修正：
- server/wallet-signature-coverage.mjs：增加 nextAnchor = first || reached ? newest : priorAnchor；只有初始样本或确认到 anchor 的增量扫描才移动 durable cursor。
- test/wallet-signature-coverage.test.mjs：增加截断窗口回归，要求 last_sig 仍为 known-anchor、缺口状态保留、当前页签名仍进入 durable jobs。
- 没有新增表、采集器、RPC、状态机或 AI Agent；复用现有 wallet_sig_jobs / wallet_sig_windows / econ_wallet_processing。

跨层反证：
- 当前 PR #25 已把同一 wallet reader 的“可恢复 checkpoint”作为工作项，但其候选 diff 只修 recipient block_time 秒/毫秒单位与测试，没有解决 checkpointWalletPage() cursor advancement 问题。因此本轮不是重复 PR #25，而是对其恢复承诺做反例审计。
- Solana 官方将交易的 blockTime 定义为 Unix timestamp seconds，transactionIndex 为 block 内位置；这支持继续把时间单位与账本顺序分开处理，而不能用“有一个新 cursor”替代未验证的链上历史边界。citeturn929334search0turn929334search2turn929334search6

提交：
- 786591d：防止 truncated wallet scan 推进 durable cursor。
- 63a8d52：新增恢复回归测试。
- 当前最新台账提交随后包含本条 R-66。

证据等级：
- CODE_OBSERVED / COMMITTED: 是。
- OFFLINE_REGRESSION_COMMITTED: 是；测试为网络无关 SQLite 单元回归。
- GITHUB_CI: 本轮提交后需按最新 HEAD 单独核验；不能继承历史绿色。
- ARCHIVED_REAL_REPLAY: UNKNOWN。
- REAL_MAINNET_HISTORY_COMPLETENESS: UNKNOWN。
- MODEL_INTERPRETATION: 不适用。
- ECONOMIC_OPPORTUNITY_VALUE: UNKNOWN。

错误与边界：
- 修复只保证未验证窗口不会被 durable cursor 静默越过；不保证 RPC 本身提供完整历史。
- reached=true 只说明本次增量扫描触达既有 anchor，不证明 wallet lifetime completeness；现有 historyComplete=false 保持不变。
- 初始 25 条样本仍是 INITIAL_SAMPLE_ONLY，不能解释为全历史。
- 如果 prior anchor 本身已经不可被 provider 找到，系统仍只能报告 gap；不能通过把 cursor 向前移动来制造连续历史。

下一件最高价值工作 / 可证伪条件：
先对 R-66 的最新 HEAD 做 GitHub Node24 evidence/security CI；随后只做一个恢复验收：构造“page budget 未触达旧 anchor → restart → 下一轮仍从旧 anchor 继续”的离线两轮测试。如果 CI 与回归均通过，R-66 停止，不再增加第三套恢复状态；下一业务价值最高的工作再回到一个许可的真实 archived Mint/transaction，验证 recipient→sell→fund→next-Mint 的完整链路。若真实归档不可得，保持 UNKNOWN，不以更多 synthetic 代替主网证据。


## 2026-12-06｜R-67：最新 HEAD 的 CI 反证发现 holders 供应量改动含字面量 \\n，导致 Node 模块 SyntaxError

本轮首先核查 R-66 后的真实 CI。GitHub Actions 对 HEAD b10a6fbe 的 Node24 tests 为 FAIL、audit 为 PASS、web build 为 PASS；失败日志暴露 server/holders.js 的 seedBook() 在 R-61 supply provenance 改动中写入了字面量 \\n，而不是源码换行，Node 解析时直接报 SyntaxError: Invalid or unexpected token。该缺陷属于真实代码阻断，不是 R-66 的 wallet cursor 逻辑。

原始源码依据：GitHub commit 7a78adf 的 diff 将 getTokenSupply 段作为 R-61 修改写入；当前文件回读确认 8 个字面量 \\n。数字校验也需要恢复为正常 JavaScript 正则 /^\\d+$/。

已实施最小可逆修正：只修复 server/holders.js 的源码转义，恢复实际换行和正常数字正则；不删除 holders/supply provenance 功能，不改变原 Blix 产品入口，不启动 server/RPC，不触碰交易/签名。

提交：6ac9fbb8a957bc128c1f541d5ef827c5b5e7be64。

CI：R-66 的 tests run 47509615268 = FAIL；audit 47509615208 = PASS；web build = PASS。修复后的 6ac9fbb8 截至本轮尚未产生新的 GitHub Actions run，因此 CI = PENDING/UNKNOWN，不能声称修复通过。

同一次 Node24 日志还显示独立失败：ai-economic-workflow capability/invalid-followup、economic-events 跨-Mint synthetic fixture、本地 SQLite follow-up/recipient-sell fixtures。没有把这些不同问题一起修改。R-65 跨-Mint失败需重新检查 fixture 是否提供 block_tx_index；若没有，同-slot candidate 被拒绝可能正是新证据门槛，而非代码错误。

证据等级：holders 源码缺陷 = CODE_OBSERVED / FIX_COMMITTED；CI失败 = REAL_GITHUB_CI；修复后CI = UNKNOWN；真实主网 holders supply = UNKNOWN；真实跨-Mint = UNKNOWN；AI解释 = UNVERIFIED_MODEL_INTERPRETATION。

下一阻断：先核实 6ac9fbb8 的 Node24 tests + evidence/security CI；SyntaxError 消失后再逐项隔离剩余失败，不通过删除测试或放宽 UNKNOWN/证据门槛换取绿色 CI。

## 2026-12-07｜R-68：CI 反证继续发现 mint-facts 中第二处字面量 \\n，修复后等待最新 HEAD 复验

本轮先核查 R-67 修复后的真实源码，而不是把 6ac9fbb8 视为已经通过。对 PR #23 当前 HEAD 回读发现，R-61 supply provenance 同批修改不只在 server/holders.js 存在字面量 \\n；server/intelligence/mint-facts.mjs 的 JUPITER_REPORTED unknown 分支后也存在同类字面量换行。该文件会被既有 ai-workflow / intelligence-layer 测试直接 import，因此它解释了 R-67 失败后的 AI workflow / mint-facts registry 连锁失败，而不是一个独立业务逻辑结论。

真实 CI 反证：GitHub run 47509615268 在 b10a6fbe 上 Node24 test/evidence 均失败；日志同时给出 holders.js SyntaxError。进一步对当前 PR #23 patch 与源码回读发现 mint-facts.mjs 同样包含源码级字面量换行。旧 run 中 PR24 AI workflow calls PR23 offline evidence 与 integration with existing mint-facts registry 的失败分别表现为第二工具未执行、GET paths 未被调用；这与 mint-facts import 失败相符：execute 捕获模块加载错误后，后续 follow-up/reader 断言自然无法成立。该解释基于源码与 CI 日志，可复现但在修复后仍需 CI 反证。

原位修正：
- server/intelligence/mint-facts.mjs：仅把源码字面量 \\n 恢复为真正 JavaScript 换行；不改变 supply provenance、holder unknowns 或 capability contract。
- 提交 06407488e306e08e44c629cf5082777a58c4eb9d。
- 未修改 AI workflow 流程、未放宽工具门槛、未删除失败测试。

证据等级：
- holders.js R-67 修复：CODE_OBSERVED / COMMITTED（6ac9fbb8）。
- mint-facts R-68 修复：CODE_OBSERVED / COMMITTED（06407488）。
- R-67 原始 CI：REAL_GITHUB_CI / FAIL（Node24 test；audit/web build PASS）。
- 06407488 修复后 GitHub Actions：当前尚无 workflow run，CI=UNKNOWN；不能写 PASS。
- AI workflow真实模型：NOT RUN；模型解释仍 UNVERIFIED。
- 真实主网经济证据：UNKNOWN。

错误与反例：不能因为旧 CI 中 AI workflow 只有两个失败测试就直接修改 AI capability 选择逻辑；源码表明两个失败均可能由下游 capability module import failure 触发。必须先让模块恢复可解析，再观察剩余失败。如果最新 CI 仍失败，再逐个处理真实责任层。

下一阻断 / 可证伪条件：最新 HEAD 首先应证明 mint-facts 与 holders.js 均可被 Node24 import；随后检查 ai-economic-workflow 的 follow-up 是否恢复为 mint-facts → mint-economic-evidence，以及原有 wallet-evidence-chain / cross-Mint fixtures 的剩余失败。若这些通过，再继续真实 archived Mint/transaction replay；不以 synthetic 绿灯代替主网证据。

## 2026-12-08｜R-69：recipient follow-up 的 same-slot cross-Mint 候选仍被第二层过滤静默漏掉

本轮先核实最新 PR #23 HEAD 52e2a435、PR #24 与真实 GitHub Actions。最新 Node24 tests run 47802800717 仍为 FAIL（90/99 pass）；security 在同一 job PASS，web build PASS，audit run 47802799665 PASS。失败日志将问题分成多个责任层，不能合并成一个“AI workflow 回归”。

**本轮选择原因**：R-65 已在 crossMintCandidates() 中正确允许 (slot, block_tx_index) 证明同-slot sell → funding → buy 顺序；但继续沿 recipient → follow-up → cross-Mint 的实际消费者回读发现第二层 recipientOutcomes() 又写了严格 x.sell_slot > r.slot。因此即使底层已经证明“同 slot 且 block index 明确晚于 recipient transfer”的跨 Mint 候选，上层 follow-up 仍会把它过滤掉。最新 CI 的失败 wallet-evidence-chain.test.mjs:246 正好是这一反例：same-slot cross-Mint path should be retained when block order is captured。

**原始源码依据**：
- server/economic-events.mjs::crossMintCandidates() 已按 (slot, block_tx_index) 处理同-slot顺序；无 index 时保持 UNKNOWN。
- 同文件 recipientOutcomes() 的 cross-Mint 二次过滤原来只接受 x.sell_slot > r.slot，没有同-slot index 分支。
- 因而同-slot候选在底层存在、在上层被静默删除；这不是模型解释问题，也不是时间窗口问题。

**已实施最小可逆修正**：
- recipientOutcomes() 现在接受 x.sell_slot > r.slot；或 x.sell_slot === r.slot 且 recipient transfer 与 cross-Mint sell 都有 block_tx_index，且 sell index 更晚。
- 仍要求 timingEvidence === WITHIN_ESTIMATED_TIME_WINDOW。
- 没有把 blockTime 当成链上顺序；没有放宽“缺 index 的同-slot候选”。
- 提交：99ff82baf421caa91da3c664a1ef8e93cc7314b0。

**CI真实结果（修复前 HEAD 52e2a435）**：
- Node24 tests: FAIL，99 tests / 90 pass / 9 fail。
- security: PASS。
- web build: PASS。
- audit: PASS。
- 修复 99ff82b0 后的新 CI：截至本轮尚无可核验 run，因此 CI=UNKNOWN，不宣称绿色。

**同一 CI 中其余 8 个失败不在本轮一起修改**：
1. ai-economic-workflow: evidence[1] undefined；需要先判断 fixture/reader 与 current schema 的责任层。
2. economic-events cross-Mint fixture：默认所有交易使用同 slot，旧测试没有提供 block index；在 R-65 规则下应更新 fixture，而不是降低生产证据门槛。
3. recipient follow-up fixture：同样存在旧的 slot/time 假设。
4. offline SQLite HTTP / offline mint report：当前结果为 NOT_OBSERVED_IN_CAPTURED_WINDOW，需要判断 fixture 是否给 sell transaction 完整 RPC capture；不能把 UNKNOWN 改成 positive observation。
5. fresh evidence schema：测试直接检查 econ_transactions，但未显式初始化 evidence schema；应单独确认测试责任层。
6. recipient ordering fixture 使用非 Solana 地址，当前 addWallet() 正确拒绝。
7. full chain same-slot failure：本轮已修上层真实生产过滤缺口。

**证据等级**：
- 生产源码修正：CODE_OBSERVED / COMMITTED。
- 失败反例：REAL_GITHUB_CI / reproduced on GitHub Actions。
- 修复后 CI：UNKNOWN。
- 真实主网 same-slot cross-Mint：UNKNOWN。
- archived replay：UNKNOWN。
- 钱包共同控制：UNKNOWN。
- SOL transfer 是否唯一资金来源：UNKNOWN。
- inventory/PnL：UNKNOWN。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

**下一项最高价值工作**：先核验 99ff82b0 的最新 Node24/evidence/security CI。若 same-slot full-chain 反例消失，再逐项修正剩余测试 fixture/contract，不降低证据门槛。CI 稳定后再回到真实 archived mainnet Mint/transaction replay；没有真实归档就继续保持 UNKNOWN，不用 synthetic 测试替代主网事实。


## 2026-12-09｜R-70：把最新 CI 的“旧 fixture 与当前证据契约不一致”落实为最小离线修正

**本轮选择原因**：最新真实 GitHub Actions run 48041766376（HEAD 39b3c689）已经没有 R-67/R-68 的源码解析阻断，但 Node24 仍失败。回读失败日志后，剩余失败中有一组共同的上游原因：离线测试用例仍把“wallet_trades 摘要行”当成后续卖出事实，而当前经济证据契约要求后续卖出必须有对应的 `econ_transactions` + decoded Token transfer；另有测试直接写 `econ_transactions`/`econ_instructions` 却没有初始化现有 evidence schema。

**原始 CI 依据**：run 48041766376 的 `npm test`/`test:evidence` 失败包括：`PR24 AI workflow calls PR23 offline evidence for one Mint`、`intelligence-inspect-sqlite-http` / `offline-mint-report` 期待 `LOCAL_SELL_SUMMARY_OBSERVED` 但实际为 `NOT_OBSERVED_IN_CAPTURED_WINDOW`；`wallet-evidence-chain` 报 `fresh evidence schema must include status`、`no such table: econ_transactions`、无效 Solana wallet address，以及同-slot cross-Mint 旧反例。security、web build、audit 均通过。

**本轮最小修正**：
1. `test/ai-economic-workflow.test.mjs` 与 `test/offline-mint-report.test.mjs`：为 synthetic later-sell 同时写入现有 `persistEvidence()` 的完整 RPC capture，再写 `wallet_trades` 摘要；不再用 summary-only 行伪造“observed sell”。
2. `test/wallet-evidence-chain.test.mjs`：在测试开始显式调用现有 `initEvidence(db)`，使直接 schema/index assertions 与现有生产初始化契约一致；并将时间冲突 fixture 的占位字符串地址替换为已有合法 Solana base58 地址常量，不放宽生产地址校验。
3. 没有修改生产经济语义、AI tool authorization、UNKNOWN 门槛、cross-Mint ordering 或原 Blix 功能。

**提交**：0498fb3（AI economic fixture）、1fa6ce9（offline Mint fixture）、f2f4c7f（wallet evidence fixture）。

**证据等级**：
- 失败：REAL_GITHUB_CI / reproducible（48041766376）。
- 本轮修正：TEST_FIXTURE_CONTRACT_CORRECTION / COMMITTED。
- 新 HEAD CI：PENDING；尚未取得新 run，不能写 PASS。
- 真实主网：UNKNOWN。
- 模型解释：未运行，仍 `UNVERIFIED_MODEL_INTERPRETATION`。

**错误与反例**：本轮没有把 `NOT_OBSERVED_IN_CAPTURED_WINDOW` 改成 positive observation，也没有放宽 same-slot/no-index 规则；如果新的 CI 仍失败，继续按责任层处理，而不是修改 UNKNOWN 语义。

**下一件最高价值工作 / 可证伪条件**：取得最新 HEAD 的 Node24/evidence/security CI。若 summary-only sell 失败消失，说明这是测试契约漂移；若仍失败，则继续定位生产 reader。随后重点处理同-slot cross-Mint 的真实生产/fixture反例，直到当前离线链条稳定，再进入许可的真实 archived Mint/transaction replay。

## 2026-12-10｜R-71：wallet-evidence-chain 的 slot/time-conflict 回归被共享 fixture 污染，先修测试隔离，不放宽生产证据规则

本轮重新核实了 PR #23、PR #24、最新 HEAD 925a0f3 以及 GitHub Actions run 48282049976。最新 Node24 tests 为 9 failures；security、web build、audit 仍通过。失败中 later-slot/earlier-blockTime 回归实际出现 2 个冲突而测试期望 1 个，同时同一测试文件多处复用了模块级 B/C/M/N 经济 fixture。该模式足以证明测试隔离本身是当前评测可靠性的缺口，不能直接把数量异常解释为生产算法错误。

原始 CI 证据：48282049976 的 test job 日志显示该回归失败；同 run 的 audit 48282049785 成功。官方 Solana getTransaction 同时提供 slot 与 estimated blockTime；slot 是交易所在 slot，blockTime 是估计生产时间，因此本轮没有降低 slot-first / same-slot block transaction index 的生产证据门槛。citeturn236113search3turn236113search7

原位修正：test/wallet-evidence-chain.test.mjs 的 time-conflict regression 改用独立合法 base58 sender/receiver/Mint，避免共享模块级经济数据让一个 contradictory-time case 受到其他测试污染。未修改 server/economic-events.mjs，未放宽 CHAIN_ORDER_TIME_CONFLICT、same-slot block_tx_index 或 UNKNOWN 规则。

提交：67606386f550356f5f22e805fc076514a1668a34。

证据等级：生产源码规则 CODE_OBSERVED；本轮测试隔离修正 COMMITTED；修正后的 GitHub CI PENDING/UNKNOWN；真实主网 replay UNKNOWN；模型解释不涉及本轮；原 Blix 服务器未启动。

同时发现的其余 CI 失败仍未凑数修复：AI workflow 的 MODEL_INTERPRET_FAILED、cross-Mint candidate 缺失、HTTP/local Mint report evidence contract、original preservation manifest、holder seed regression、post-capture inventory expectation 均需要分别归因。尤其 server/holders.js 已被 R-62 有意修改以记录 getTokenSupply 的 SOLANA_RPC_REPORTED provenance；因此 preservation byte-hash 失败不能简单覆盖成“原功能回归”，应在下一轮先核对 baseline manifest 与已批准 modified-original-module 列表是否自洽。

下一件最高价值工作：先验证 67606386 新 CI；若 time-conflict 失败消失，再集中处理 cross-Mint candidate + recipient follow-up 的真实生产链路，而不是继续扩大 synthetic 规则。真实链上 sell → SOL transfer → next Mint buy 仍未证明。


## 2026-12-11｜R-72：cross-Mint CI 反例确认是 fixture 证据链不完整，不降低生产证据门槛

本轮先核实 PR #23/#24、当前 HEAD e9728611，以及真实 GitHub Actions run 48522887246。Node24 当前为 92/99 pass、7 fail；security、web build、audit 均通过。围绕当前最高业务价值阻断 cross-Mint chain 逐层回读 server/economic-events.mjs 与 test/economic-events.test.mjs，确认生产 crossMintCandidates() 的 JOIN 合约要求：卖出 wallet_trade、资金转移 econ_instruction/econ_transaction、跨 Mint 买入 wallet_trade 之外，卖出与买入签名本身也必须存在 RPC capture；否则生产查询应返回 0，而不能把 wallet_trades 摘要行冒充已捕获链上事实。

原始 CI 反例：test/economic-events.test.mjs 的 “cross Mint chain B sell M -> B sends SOL to C -> C buys N” 只存了 B_to_C 的 RPC transaction，却只插入 B_sells/C_buys 两条 wallet_trades summary；生产 SQL 明确 JOIN econ_transactions ta/tb，因此实际 0 rows 是当前 evidence contract 的正确结果，不是可以通过放宽 JOIN 来修复的生产 bug。recipient follow-up 测试也存在同类问题：B-sell/C-buy summary 没有对应 captured RPC transaction，所以它不能证明 observed sell / cross-Mint。

本轮最小可逆修正：只更新 cross-Mint 专项测试 fixture，为 B_sells、B_to_C、C_buys 都写入现有 persistEvidence() 的 RPC capture，并按 slot 19→20→21 建立 sell→funding→buy 的明确顺序；wallet_trades 仍保留作为业务摘要输入。没有修改生产 SQL、没有放宽 UNKNOWN、没有把 wallet_trades 当成链上事实。

提交：aab07dfe12fa72a9c41e6051d90549c4c929b19e

证据等级：生产 crossMintCandidates() = CODE_OBSERVED；原失败 = REAL_GITHUB_CI / reproducible；R-72 fixture correction = COMMITTED；新 HEAD CI = PENDING/UNKNOWN；真实主网 cross-Mint = UNKNOWN；SOL provenance = UNKNOWN；common control = UNKNOWN；inventory provenance = UNKNOWN；PnL = UNKNOWN。

错误与反例：本轮没有修 AI MODEL_INTERPRET_FAILED、offline Mint report、time-conflict、post-capture inventory 等其他失败；它们属于不同责任层。尤其不能把“wallet_trades 有 sell/buy”升级为 RPC observed sell/buy，也不能因为 cross-Mint 候选为 0 就删除 captured-evidence JOIN 条件。

下一件最高价值工作：先验证 aab07dfe 的最新 Node24/evidence/security CI。若 cross-Mint fixture 恢复为 1 candidate，下一步处理 recipient follow-up 的同一 evidence-complete fixture，再回到真实 archived/mainnet transaction replay；若 fixture 修复后生产仍为 0，才进入 crossMintCandidates() SQL 本身的生产缺口定位。


## 2026-12-12｜R-73：original preservation gate 与实际批准修改模块清单失配

本轮选择的高价值缺口是“评测是否真的在检查正确的对象”。当前 CI 的 original-blix-preservation.test.mjs 将 28 个核心模块做 byte-identical 保护，同时允许 reviewed_modified_original_modules 作为有意修改清单；但实际 baseline 的 reviewed_modified_original_modules 没有包含 server/holders.js，而当前分支自 R-62 起已明确有意修改该原始模块以记录 getTokenSupply 的 chain-reported supply provenance，并加入 bounded RPC reseeding。于是 preservation 失败不能被解释为“原 Blix 功能被破坏”，但也不能直接忽略：它证明批准修改清单没有与真实代码变更保持一致。

原始源码/测试依据：test/original-blix-preservation.test.mjs 明确把 reviewed_modified_original_modules 作为“有意修改并有理由”的路径集合；test/fixtures/blix-import-baseline.json 当前包含 server/server.js、server/wallets.js、server/wtrack.js、server/bubblemap.js、AI UI 等已审查修改，但缺少 server/holders.js。当前 server/holders.js 的实际扩展包括 getTokenSupply、SOLANA_RPC_REPORTED/supplyBasis、RPC reseeding 与状态恢复；这些是本项目已有扩展，不是本轮新建功能。

已实施最小可逆修正：仅在 test/fixtures/blix-import-baseline.json 的 reviewed_modified_original_modules 中登记 server/holders.js，并明确其扩展理由；没有修改 holders.js 生产代码，没有删除 holder 功能，也没有把它加入 28 个 byte-identical 核心集合。提交 8f63cbe785d536c7d04d105506a7d708df8522e4。

证据等级：preservation failure = REAL_GITHUB_CI / reproducible；holders.js extension = CODE_OBSERVED / existing committed change；R-73 baseline correction = COMMITTED；新 CI = PENDING/UNKNOWN；真实主网 holders replay = UNKNOWN；inventory/PnL = UNKNOWN。

错误与反例：不能把 preservation manifest 失配简单 suppress，也不能为绿 CI 回退 R-62 holders supply provenance。正确边界是：未批准的原模块改动应失败；已批准且有回归依据的原模块扩展应进入 reviewed_modified_original_modules；真正未改的 28 个核心模块继续 byte-identical。

下一阻断 / 可证伪条件：验证 8f63cbe 后的 original-preservation test 是否恢复；若恢复，再按剩余 CI 失败逐项处理 AI interpretation、recipient follow-up 与 post-capture inventory。若 preservation 仍失败，必须回读实际 diff，而不是扩大白名单。


## 2026-12-13｜R-74：评测反证确认 Mint-first sender discovery 是“有界 owner 候选集”，不是单一原始发送者；同时修正 preservation manifest 与旧 fixture 假设

本轮先核实 PR #23/PR #24、R-73 后真实 CI 48965896750，以及当前 economic-events / offline Mint / AI workflow 源码。最新 Node24 为 606/614 pass、8 fail；security PASS、web build PASS、audit PASS。失败中有四类可由源码直接解释的评测契约问题：

1. Mint-first sender discovery 的顺序与数量假设已过时。scripts/inspect-economic-mint.mjs 明确按 captured RPC TOKEN_TRANSFER 的 from_owner 建立 bounded sender candidates，优先 locallyObservedTrades，再按 capturedSignatures；最多取 10 个，且明确标记为可能 pool/router/service 的 UNCLASSIFIED_OWNER_CANDIDATES。当前 fixture 同时包含 A→B 和 B→POOL，因此 selectedSenders=2 是当前产品合同下的正确结果，不是生产回归。测试原来强制 =1，且 AI interpret 又假设 recipients[0] 必然是 A→B；本轮改为验证候选集包含 B 的本地交易相关候选，并让 AI 测试按 toOwner=B 寻找目标候选，而不是依赖数组顺序。

2. cross-Mint/recipient follow-up 测试再次确认必须有完整 captured RPC evidence。test/economic-events.test.mjs 原来只为 B→C funding 写 RPC capture，却用 wallet_trades summary 冒充 B sell/C buy；生产 JOIN 正确要求 sell/funding/buy signatures 都有 RPC_OBSERVED capture。本轮补齐 B-sell 与 C-buy 的现有 persistEvidence() fixture，不改生产 SQL 或 UNKNOWN 门槛。

3. original preservation manifest 存在真实重叠错误。server/holders.js 同时出现在 protected_unchanged_core_blob_shas 和 reviewed_modified_original_modules；后者已正确登记 R-62 的 supply provenance 扩展，因此前者会无条件失败。本轮移除 holders.js 的 byte-identical 保护，并用 e2c69d42 原始快照逐字节核对仍未修改的 server/fee-ledger.js 补回 28 个保护项；没有放宽“未审查原模块不得修改”的 gate。

4. time-conflict fixture 的地址仍有损坏。R-71 声称已隔离但当前 HEAD 仍使用非 Solana 地址字符串，导致 wallets.addWallet() 在真正测试逻辑之前就 400。本轮改用已有合法 A/B/M 常量；没有放宽地址验证。

原始源码依据：scripts/inspect-economic-mint.mjs 的 sender discovery 直接从 captured TOKEN_TRANSFER.from_owner 分组并以 locallyObservedTrades 优先；server/economic-events.mjs 的 crossMintCandidates() 要求 sell/funding/buy 都能 JOIN 到 RPC_OBSERVED transactions；test/original-blix-preservation.test.mjs 无条件遍历 protected_unchanged_core_blob_shas，而 baseline 同时把 holders.js 放在 reviewed_modified_original_modules；Solana 官方 getBlock 提供一个 slot 的 transaction array 与 transaction order，getTransaction 当前文档也包含 slot、blockTime，并在较新的节点返回 transactionIndex；blockTime 是 estimated time，不应替代 canonical block order。

本轮提交：a9fdcf0（preservation manifest）、5608835（cross-Mint evidence-complete fixture）、9dda5e4（Mint-first sender-count contract）、6ff8bc0（time-conflict valid addresses）、948c8e8（AI recipient assertion no longer depends on candidate order）。

证据等级：
- Mint-first sender candidate contract = CODE_OBSERVED / OFFLINE TEST CONTRACT CORRECTED；
- cross-Mint fixture correction = COMMITTED；
- preservation gate correction = COMMITTED；
- time-conflict fixture correction = COMMITTED；
- latest pre-R74 CI = REAL_GITHUB_CI / 606 pass, 8 fail；
- R-74 新 HEAD CI = PENDING/UNKNOWN；
- real mainnet Mint-first history = UNKNOWN；
- wallet controller identity = UNKNOWN；
- transferred-inventory provenance = UNKNOWN except bounded compatibility/ambiguity labels; no cost basis or PnL inferred；
- SOL capital provenance/common control = UNKNOWN；
- AI interpretation = model-only/unverified。

下一阻断：先核验 R-74 最新 HEAD 的 Node24/evidence/security CI。如果这些 fixture/manifest 问题消失，再单独处理剩余生产/contract failure。尤其 inventory attribution 现有代码已经明确把 AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN、PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS、CANNOT_BE_FULLY_SOURCED_FROM_THIS_SINGLE_TRANSFER、INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS 和 Token-2022 fee 情况区分开；下一轮应优先用一个真实 archived transaction set 验证这些分类，而不是继续用数组顺序或 summary rows 推断库存来源。

## 2026-12-14｜R-75：把两条 CI 失败还原为测试时间线/库存证据契约，而不是放宽生产经济规则

本轮先核实 PR #23 当前仍为 Draft/Open/未合并，HEAD 仍以 integration/blix-evidence-readonly-20261108 为集成候选；PR #24 仍独立 Draft，且其已选 AI workflow 已经进入 PR #23，不重复建设。当前 build-register 的 R-63..R-74 与源码一致性继续以当前分支为准。

本轮重新读取 R-73/R-74 之前的真实 GitHub Actions 48965896750 日志，而不是把旧 CI 结果当作新 HEAD 结果。日志实际 checkout 到 36f798cc，说明该 run 不能证明 R-74 提交已通过；其失败包括：recipient follow-up 的 sell signature 为空、wallet-evidence-chain 的 inventory expectation 与当前代码不一致、AI economic workflow 的 model interpretation failure，以及 holder seed 的旧 fixture 问题。

第一项真实反例：recipient follow-up 测试时间线倒置。test/economic-events.test.mjs 的 A→B transfer 默认 slot=20，但 follow-up B-sell 原来写成 slot=19；生产 recipientOutcomes() 正确要求 sell.slot > transfer.slot（同 slot 时还必须有 block_tx_index 且严格更晚），因此 observedSells 为空是正确的。原测试却期待 B-sell 已被观察。本轮只把 fixture 改成 slot 21 → B→C SOL slot 22 → C-buy slot 23，保持生产 slot-first 规则不变。提交 bea0f66a6121ae85b202a415c55eba8e72dc8ab5。

第二项真实反例：inventory provenance 测试期待值落后于当前实现。full read-only chain fixture 先记录 A→B 400M 的 captured inbound，再让 B 卖出 400M。当前 recipientOutcomes() 会检查 transfer 之前是否已有 captured inbound；该 fixture 本身就是这种情况，因此结果正确升级为 PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS，而不是 AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN。两者都不证明“卖的是 A 转入的那批”，前者只提供更强的上下文反证：B 的历史 captured inbound 已存在，不能把当前卖出唯一归因于本次转入。本轮只更新测试期望，未修改生产库存逻辑。提交 43b81fffef3c32601471118ab4d2d56768222538。

跨项目反证：GitHub 上成熟的交易/账本实现通常把 transfer、position lots、ledger/evidence 作为不同责任层，并在缺少 basis 时 fail-closed，而不是把 transfer 数量直接当作 cost basis。参考 tradgents Solana backend data model。urltradgents Solana backend data modelhttps://github.com/argenestel/tradgents/blob/b2c526e6a4e0ec89cc7bb1b9ca72ca39af5bae8c/solana/docs/BACKEND.md 这与当前 Blix 的 PROVENANCE_UNKNOWN / PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS / INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS 方向一致；本轮没有因此新建 FIFO/PnL 引擎。

当前证据等级：
- PR #23 源码：CODE_OBSERVED / 当前未合并 Draft。
- R-75 两项测试修正：COMMITTED。
- 48965896750：REAL_GITHUB_CI，但它 checkout 36f798cc，不能作为 R-74/R-75 HEAD 的通过证据。
- R-75 后新 HEAD CI：PENDING/UNKNOWN；尚未取得 workflow run。
- Mint-first sender candidates：CODE_OBSERVED + offline contract tests；不等于 controller identity。
- recipient later sell：captured RPC + wallet summary 下仍为 candidate/observation，不等于 transferred-inventory provenance。
- inventory/PnL：UNKNOWN；cost basis、realized/unrealized PnL 均未推导。
- cross-Mint：candidate-only；SOL provenance/common control UNKNOWN。
- 真实 archived/mainnet replay：UNKNOWN；未启动原 Blix server、未使用 live RPC、未交易/签名/广播。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

错误与反例：不把 slot=19 的“卖出”因为测试名称写着 later sell 就升级为 later sell；不把 B 的 400M 卖出因为数量刚好相等就升级为 transferred-inventory provenance；不把旧 CI 的 606/614 等统计复制到 R-75 新 HEAD。

下一项最高价值工作：核验 43b81fff 后的 Node24/evidence/security/web/audit CI。如果这两项失败消失，再单独处理 AI economic workflow 的 follow-up reader failure 与 holder seed fixture；若 AI workflow 仍失败，则直接提取 follow-up tool error，而不是修改模型状态语义。CI 稳定后，最高价值转向一个许可的 archived mainnet transaction set：A→B transfer、B 的 prior inventory、B later sell、B→C SOL、C→Mint N，验证现有 UNKNOWN/PROVENANCE_UNPROVEN 分类是否与真实 RPC/CPI/Token Account 数据一致。

## 2026-12-15｜R-76：inventory prior-inbound 判断错误地以 blockTime 代替 canonical chain order

本轮先核实 PR #23 当前 HEAD 5e4c9b8、PR #24 仍为独立 Draft，以及当前建设台账。最新分支自 2026-12-14 R-75 后没有新 CI 结果，因此不把旧 run 当作当前 HEAD 通过证据。本轮选择的高价值缺口是库存归因中的一个真实顺序错误：server/economic-events.mjs::recipientOutcomes() 在判断“接收钱包此前是否已有同 Mint captured inbound”时，原实现只查询 block_time < transferAt。但 Solana 的 blockTime 是 estimated production time，而 canonical ordering 应优先使用 slot，并在同 slot 且有数据时使用 transactionIndex/block_tx_index。官方 getTransaction 文档同时定义 slot、estimated blockTime、pre/postTokenBalances、innerInstructions 与 transactionIndex；Token Account 的 owner/mint/amount 也分别是明确的链上字段。citeturn143775search1turn143775search0

可复现反例：构造一个 recipient D 的历史 inbound，给它较晚 slot=2000，但较早 estimated blockTime；随后 C→D 的当前 transfer 使用 slot=1500、较晚 blockTime，再让 D 后续卖出。旧实现会因为 prior blockTime < transfer blockTime 错把“链上更晚”的 inbound 当成 prior inventory，从而把 AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN 升级成 PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS。这会污染库存来源解释，进而影响 AI、跨 Mint 和 PnL 上游判断。

原位最小修正：recipientOutcomes() 的 priorInbound 查询现在按 (slot, block_tx_index) 判断先后；只有 slot 更早才算 prior；同 slot 时若双方都有 block_tx_index，则要求 prior index 更早；只有同 slot 且双方都没有 index 时才退回 blockTime 作为弱时间证据。没有改变“prior inbound 只是弱上下文、不能证明 sold inventory provenance”的语义，也没有新增状态机/表/RPC。

提交：497e16ad（生产排序修正）、180b8fbd（离线反例回归）。

证据等级：生产缺陷 = CODE_OBSERVED / FIX_COMMITTED；反例 = OFFLINE_REGRESSION_COMMITTED；R-76 后最新 HEAD CI = UNKNOWN/PENDING；真实 archived replay = UNKNOWN；真实主网库存 provenance = UNKNOWN；cost basis/PnL = UNKNOWN；AI interpretation = UNVERIFIED_MODEL_INTERPRETATION。

错误与边界：这次修正只解决“prior inbound 的链上顺序判断”错误，不把任何 inbound + later sell 升级为 transferred-inventory provenance。Solana 官方也明确一个钱包可以为同一 mint 持有多个 token accounts，因此仅靠单次 balance delta 不能证明 lot 来源。citeturn143775search0turn143775search3 仍需保持 AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN / INTRA_TRANSACTION_NET_DELTA_AMBIGUOUS / Token-2022 fee 等保守分类。

下一件最高价值工作 / 可证伪条件：先取得 497e16ad→180b8fbd 最新 HEAD 的 Node24 tests、evidence/security、web、audit CI。若新增反例通过，再继续检查同一函数是否还有其他“用 blockTime 代替 canonical order”的路径；若没有，则停止 synthetic inventory 扩张，进入一个许可的 archived mainnet transaction replay，验证多 token-account、CPI、Token-2022、prior inbound 与 later sell 的真实组合。没有真实归档就保持 UNKNOWN。

## 2026-12-16｜R-77：最新 blix 基线漂移 + 当前 PR #23 历史链完整性成为下一阻断；真实主网 replay 不应再用 synthetic fixture 代替

本轮重新核实当前 GitHub 状态而不是沿用上一轮提交编号。PR #23 仍为 Draft/Open/未合并，head 是 integration/blix-evidence-readonly-20261108，当前 GitHub API 报告 head SHA=8004fc5db50cbeefaf0df8f11cb317f3f4c2b57d；PR #24 仍为独立 Draft，head=f452b6f601ecf81e38a7dc6112a71d8ea821ce1a。当前 blix 分支 head=303365a7fe72de1c617b4cff9356863a0b863f48。compare 显示 PR #23 相对当前 blix 为 diverged、ahead_by=589、behind_by=6，说明“最新 blix”已经不是 R-76 时的同一基线；在未做冲突审查前，不应继续把旧 CI/旧 HEAD 当作当前基线，更不应自动 rebase/merge。

进一步发现：PR #23 当前 head 8004fc5 的父提交是 180b8fb；180b8fb 的父提交字段指向 497e16ad，但 GitHub commit API 对 497e16ad 返回 No commit found。8004fc5 本身存在且其 tree 包含当前 server/economic-events.mjs 的 canonical slot/block_tx_index prior-inbound 修正；180b8fb 也存在并包含对应 counterexample test，但其父链存在一个当前 API 无法解析的 commit object。该历史完整性问题尚未修复，不应通过强制移动分支或重写历史“为了 CI 变绿”。

本轮还做了跨项目反证。shaurya35/solana-realtime-indexer 的公开工程把 live Yellowstone、recorded JSONL replay、slot-range backfill 都送进同一个 run_pipeline，并提供 500 个真实 mainnet transaction fixture、gap recovery 与 verify-range；其 README 记录 12 小时 mainnet soak、938 slots gap 被恢复、105,481/105,481 parity、0 duplicates。该项目的关键启示不是复制它的架构，而是：Blix 已经有 persistEvidence()/replay-economic-evidence.mjs 能接受离线 RPC JSON，因此当前真正缺口是“可许可、可固定、可审计的真实 jsonParsed mainnet corpus”，不是再造一套 replay 状态机。urlsolana-realtime-indexer READMEhttps://github.com/shaurya35/solana-realtime-indexer/blob/main/README.md

zachsplat/solana-conformance 进一步提供了另一种可复用的评测思想：真实 mainnet legacy/v0/v1 corpus + hostile cases + reference runner；其 corpus 记录 slot、block index、version、err、block_time，并把真实 wire transaction 与 hostile parser cases 分开。当前 Blix 不需要复制其 runner，但应借鉴“真实 corpus + hostile counterexample”边界；这能直接服务当前 Token Account/Owner、lookup table、CPI、same-slot ordering 与 history-gap 验证。urlsolana-conformance READMEhttps://github.com/zachsplat/solana-conformance/blob/main/README.md

本轮没有修改生产代码，没有重写 PR #23 历史，没有启动原 Blix server、live RPC、模型供应商、交易/签名/广播。没有取得新的 GitHub CI run：对当前 head 8004fc5 的 fetch_commit_workflow_runs 返回空列表，因此 R-76 的 production fix 与 regression test 当前仍只能标为 CODE_OBSERVED/COMMITTED，CI=UNKNOWN；真实 mainnet inventory provenance、PnL、common control、AI interpretation 仍 UNKNOWN。

下一阻断：先解决“基线漂移 + 提交历史可恢复性”问题，再做真实 archived replay。可证伪条件：在不改变生产证据门槛的情况下，把 PR #23 的完整 tree 与当前 blix 303365a7 做一次受控 compare/rebase 审查；确认 6 个 base-side commits 是否会改变 economic-events、intelligence、preservation 或 CI contracts；同时恢复/确认 497e16ad 对象可解析。之后才有资格对新基线跑完整 Node24/evidence/security/web/audit CI。真实 replay 的最小样本应优先覆盖 A→B Token transfer、B prior inventory、B later sell、B→C SOL、C→Mint N，并保留 raw/jsonParsed RPC、slot、block index（若可取得）、Token Account Owner/Mint、CPI、Token-2022、SOL/WSOL 与历史缺口；否则继续保持 UNKNOWN。


## 2026-12-17 R-78 — current-head CI failures separated into test-contract drift vs unresolved production behavior

- Re-ran the current PR #23 head against the repository's real Actions result for `f23bf089` (Node 24.22.3). The audit job passed; the full test job and evidence job failed. Web build completed successfully and security tests were 20/20.
- The failing assertions showed several **order-dependent Mint-first tests** were assuming `recipients[0]` represented a particular sender/owner. The underlying reader intentionally ranks locally observed/captured senders and does not make array position a semantic claim. Three tests were corrected to locate the intended owner/edge explicitly rather than weakening production evidence semantics:
  - `test/ai-economic-workflow.test.mjs`
  - `test/intelligence-inspect-sqlite-http.test.mjs`
  - `test/offline-mint-report.test.mjs`
- The holder-ledger failure was traced to a stale RPC fixture: current `server/holders.js` `seedBook()` requires a valid `getTokenSupply` response (amount, decimals, slot), while the test mock returned the account list for every non-`getAccountInfo` method. The fixture now supplies a deterministic 1B-token, 6-decimal, slot-900 response. This is test-only and preserves the production supply validation.
- Current head after these reversible test-only changes: `365ced7ec6b08526fefd2f54b4fdfda76243044e`. **CI for this new head is still pending/unknown**; no pass is claimed yet.
- Two evidence failures remain unresolved and are deliberately **not papered over**:
  1. `test/wallet-evidence-chain.test.mjs` time-conflict case currently returns no recipient row instead of the intended `CHAIN_ORDER_TIME_CONFLICT` observation.
  2. The post-capture chain test cannot find the expected `D-sells-N` observation.
  These may indicate integration-fixture/reader behavior rather than a production economic-rule bug; next work must isolate the captured SQLite state before changing production code.
- No mainnet, live server, signing, trading, payment, or provider spend was used.


## 2026-12-18｜R-79：两个剩余 evidence failures 均被证明是测试夹具问题，生产经济规则未放宽

**本轮最高价值缺口**：隔离 R-78 留下的两个真实 CI/evidence 失败，避免在没有定位根因前修改 `recipientOutcomes()` 的生产证据门槛。

**源码级反证**：
- `recipientOutcomes()` 已按 `slot` 先筛选后续出售；estimated `blockTime` 只负责把候选分类为 `WITHIN_ESTIMATED_TIME_WINDOW` / `CHAIN_ORDER_TIME_CONFLICT` / `TIME_WINDOW_UNKNOWN`，没有回退成 wall-clock 主排序。
- R-78 的 time-conflict regression 断言字符串存在一个拼写错误：`CHAIN_ORDER_TIconflictMintE_CONFLICT`，与生产代码实际返回的 `CHAIN_ORDER_TIME_CONFLICT` 不一致。该失败不是生产逻辑失败。
- R-78 的 D→sell 反例 fixture 也没有提供一个可被现有 `wallets.readTx()` / `sol.parseSwaps()` 识别为 sell 的 SOL leg：D 的 native balance 从 1.2 SOL 降到 1.0 SOL，而 Token 从 D 转给 pool，等价于“付出 SOL”，不是 sell 收款。已有 B-sell fixture 则明确表现为钱包 SOL 增加。因此 `wallet_trades` 中没有 `D-sells-N` 是测试数据与现有 swap 解析契约不一致，不足以证明 recipient follow-up 生产代码丢失出售。

**原位修正**：
1. 仅修改 `test/wallet-evidence-chain.test.mjs`：纠正 `CHAIN_ORDER_TIME_CONFLICT` 断言。
2. 将 D-sell fixture 的 native balance 改为 D 收到 SOL，同时保留 D 的 Token balance 归零和 pool Token 增加；不改生产解析器。
3. 不新增表、采集器、状态机、AI 工具、RPC、主网调用或交易功能。

**提交**：
- `6efc8c3` — test: fix economic evidence regression fixtures

**证据等级**：
- 当前生产代码：**CODE_OBSERVED**。
- 两个失败的根因：**SOURCE/TEST FIXTURE CONFIRMED**。
- 修正后的新 HEAD CI：**PENDING / UNKNOWN**，尚未把提交写成 CI PASS。
- 真实主网 replay：**UNKNOWN**。
- inventory provenance / cost basis / PnL：**UNKNOWN**。
- AI interpretation：**UNVERIFIED_MODEL_INTERPRETATION**。

**下一阻断 / 可证伪条件**：等待 `6efc8c3` 及其后续 HEAD 的完整 Node24/evidence/security/web/audit CI。若 evidence 仍失败，下一步必须从实际 SQLite 行级状态继续隔离；不能直接修改生产经济语义。CI 全绿后，再进入真实 archived `getTransaction/getBlock` replay，而不是继续堆 synthetic fixtures。

## 2026-12-19｜R-80：当前 HEAD 的真实 CI 失败重新定位——测试语义/夹具仍落后于现行证据规则，未降低生产门槛

本轮先重新核实当前 PR #23 head=df043fecbf2af593e67e98db21b0145977f8817e、PR #24 仍为独立 Draft、当前 blix=303365a7fe72de1c617b4cff9356863a0b863f48。PR #23 相对 blix 仍 diverged（ahead 597 / behind 6），未自动 rebase/merge。

最新真实 CI（前一 HEAD 765127f5）：GitHub Actions push run 50277109546 的 Node24 test job 失败；security 20/20、web build PASS，audit PASS。test:evidence 99 tests 中 95 PASS、4 FAIL。失败日志确认：
1. intelligence-inspect-sqlite-http.test.mjs 与 offline-mint-report.test.mjs 都得到 NOT_OBSERVED_IN_CAPTURED_WINDOW 而测试期待 LOCAL_SELL_SUMMARY_OBSERVED；
2. wallet-evidence-chain.test.mjs 的 time-conflict fixture 没有真正的 SOL-in leg，因此现有 sol.parseSwaps() 合约不会生成 sell summary；
3. post-capture D case 的 200M sell 对应此前 transfer 只有 100M，且另一个 100M inbound 的 slot=2000 晚于 transfer slot=1500、早于 sell，因此“单次 transfer 可完整解释”不成立，当前生产分类 CANNOT_BE_FULLY_SOURCED_FROM_THIS_SINGLE_TRANSFER 比测试期待的 AMOUNT_COMPATIBLE_BUT_PROVENANCE_UNPROVEN 更保守且正确；该后续 inbound 不应成为 prior inventory。

已做的最小可逆修正：
- 在 time-conflict fixture 中把 sell 改成真实 Token-out + SOL-in，仍保持 sell slot=5001、blockTime=1999 < transfer blockTime=2000，以便测试真正验证 CHAIN_ORDER_TIME_CONFLICT。
- 将 D counterexample 期望改为 CANNOT_BE_FULLY_SOURCED_FROM_THIS_SINGLE_TRANSFER，并显式断言不得升级为 PRIOR_CAPTURED_INBOUND_ACTIVITY_EXISTS。
- 在 HTTP Mint inspection 测试中增加一层直接 offline-reader + SQLite 行级诊断：确认本地 sell summary 与 captured transaction 在 HTTP 包装之前是否已经存在；这不是生产逻辑变更。该诊断保持 SQLite 只读/不变更。
- 没有修改 recipientOutcomes() 的经济证据门槛，没有新增采集器/状态机/RPC/AI工具。

重要未决项：HTTP/offline Mint 两个 LOCAL_SELL_SUMMARY_OBSERVED 失败尚未被生产代码级别证明为 bug。当前新增诊断的目的就是把问题隔离到 offline CLI/reader 还是 HTTP wrapper/test fixture。由于 GitHub 对后续 API-commit 尚未返回新的 workflow run，本轮不能宣称这些修正已 CI 通过。

协议反证：Solana 官方 getTransaction 当前返回 slot、estimated blockTime、transactionIndex（Agave <4.0 可能缺失）以及 pre/postTokenBalances；transactionIndex 是 block 内位置，不能把 estimated blockTime 当 canonical order。

证据等级：
- 当前生产经济代码：CODE_OBSERVED；
- 前一 HEAD security/web/audit：REAL_GITHUB_CI PASS；
- 前一 HEAD full/evidence：REAL_GITHUB_CI FAIL；
- 新 R-80 commits：COMMITTED，CI PENDING/UNKNOWN；
- archived/mainnet replay：UNKNOWN；
- inventory/cost basis/PnL/common control：UNKNOWN；
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

下一件最高价值工作 / 可证伪条件：先取得 df043fec 后续真实 GitHub Actions；若两个 Mint inspection failures 的直接 offline-reader 也失败，继续定位 CLI/reader 的实际 SQLite 行查询；若直接 reader 通过而 HTTP 失败，则只修 HTTP 数据包装/fixture，不碰经济规则。只有 evidence + full tests 稳定后，才进入固定真实 archived mainnet corpus replay。

## 2026-12-20｜R-81：把同-slot canonical order 从“已支持但无法回放”变成现有离线 replay 的可验证路径

本轮先核实当前基线：PR #23 head=2a7783b10d00fb483c10a68741b8c0d71e40c9bc，仍 Draft/Open/未合并；PR #24 仍独立 Draft；当前 blix=303365a7fe72de1c617b4cff9356863a0b863f48。当前 head 没有 GitHub Actions workflow run/status，因此不把旧 CI 结果继承为新 HEAD PASS。

高价值缺口不是再增加 Mint/wallet synthetic rules，而是：economic-events.mjs 已有 recordBlockTransactionOrder()，但现有 scripts/replay-economic-evidence.mjs 只回放 getTransaction(jsonParsed)；没有把真实 archived getBlock transaction array 的 canonical block index 写入已有 econ_transactions。因此 same-slot transfer→sell 即使真实 archived 数据存在，也只能保持 UNKNOWN。该缺口会直接影响 recipient later-sell、cross-Mint temporal ordering 和真实 replay acceptance。

原位最小修正：
- scripts/replay-economic-evidence.mjs 新增可选 --block ARCHIVED_BLOCK_JSON_FILE；仍只读取已有 SQLite、已有 JSON、无 RPC/服务/签名/交易。回放 transaction 后调用现有 recordBlockTransactionOrder()，不新增表/状态机。
- test/economic-events.test.mjs 增加 same-slot transfer/sell 回归：两个交易同 slot，archived block order 写入 block_tx_index 后，recipientOutcomes() 能把后一个交易识别为 later sell。测试同时保持 blockTime 正序，避免把 canonical-order 与 estimated-time conflict 混为一个 case。

这不是证明真实主网行为；它只证明已有 canonical ordering 逻辑现在可以由现有离线 replay 载入 block 内顺序。真实 archived/mainnet corpus 仍 UNKNOWN。

证据等级：
- economic-events.mjs recordBlockTransactionOrder：CODE_OBSERVED；本轮未改变其生产语义。
- replay CLI --block：FIX_COMMITTED，待 CI。
- same-slot regression：TEST_ADDED，待 CI。
- 当前新 HEAD CI：UNKNOWN/PENDING。
- 真实 archived getBlock replay：UNKNOWN，尚无许可 corpus。
- inventory provenance / cost basis / PnL / common control：UNKNOWN。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

错误与边界：block_tx_index 只能证明同一 block 内的 canonical transaction position；它不能证明 Token inventory provenance、SOL capital provenance 或 common control。缺失 block index 时仍保持 UNKNOWN；不得用 blockTime 反向制造 canonical order。

下一件最高价值工作 / 可证伪条件：先核验 e22c62e 后续 Node24/evidence/security/web/audit CI。若 same-slot regression 通过，停止继续扩张 synthetic ordering cases，转入一个许可的真实 archived transaction + block corpus：至少包含同-slot transfer/sell、CPI、Token Account Owner/Mint、Token-2022 fee、SOL/WSOL 和 history-gap case。


## 2026-12-21｜R-82：当前 e7ee7595 的两项 Mint-first CI 失败继续证明是测试把 bounded recipient 数组位置当成语义；生产排序/证据规则不应为测试位置稳定化

本轮先核实真实 GitHub 状态：PR #23 当前 head 为 e7ee7595d5df5b205927965458c9cf23124ab126，仍 Draft/Open/未合并；PR #24 仍为独立 Draft。该 HEAD 的真实 GitHub Actions：Node tests run 50611676721 FAIL；其中 security 20/20 PASS、web build PASS、audit run 50611676731 PASS；没有把这些 PASS 继承为新 HEAD 全绿。

对当前失败进行源码级定位后，发现 R-80 已修掉了 HTTP/offline 两层的第一处直接 owner 查找，但测试中仍残留两个数组位置断言：test/intelligence-inspect-sqlite-http.test.mjs 直接要求 recipients[0] 是 synthetic-transfer；test/offline-mint-report.test.mjs 直接要求 mintReport.recipients[0] 的 sellObservation。当前 inspect-economic-mint.mjs 明确按 locallyObservedTrades DESC, capturedSignatures DESC, sender ASC 选取 bounded sender set；因此 recipient 数组位置不是业务语义。当前生产排序也没有承诺“某 owner 必须在第 0 行”。

原位最小修正：
1. test/offline-mint-report.test.mjs 改为使用已存在的 mintRecipient = recipients.find(x => x.fromOwner===A && x.toOwner===B) 后断言 sellObservation。
2. test/intelligence-inspect-sqlite-http.test.mjs 改为按 toOwner===toOwner 找到 synthetic-transfer，再验证 signature/fromOwner/toOwner/sellObservation。
3. 没有修改 production inspect-economic-mint.mjs、recipientCandidates()、recipientOutcomes() 或任何 evidence threshold。

提交：73073abc0f2d6885fa86559e92e7cc5d8e657b40、ce3a15da61c99566b82bb89f6ece3766317bd369。

协议/跨项目反证：Solana 官方当前 getTransaction 定义 transactionIndex 为 block 内交易位置；getBlock 返回完整 block transaction 数据；blockTime 仍只是 estimated production time。官方 Transaction Introspection 还明确 versioned transaction 的静态 account keys、lookup-table 地址和 CPI instruction 是不同层次，不能把解析数组位置当经济语义。zachsplat/solana-conformance 的真实 mainnet corpus 也采用“真实 corpus + hostile cases + reference verdict”而非依赖数组位置，当前 corpus 已覆盖 legacy/v0/v1；这进一步支持 Blix 应以字段/关系断言而非列表位置做 acceptance。

新增重要协议发现：Solana Foundation 当前开发资料明确提示 v1 transaction 已在 mainnet live；getTransaction / getBlock 的 maxSupportedTransactionVersion 应支持 1，否则包含 v1 transaction 的请求可能失败。当前 Blix server/solana.js 的 transaction() 与 heliusTx() 已使用 maxSupportedTransactionVersion: 1，所以这是 CODE_OBSERVED / 已有正确实现，不是本轮新代码；真实 v1 mainnet replay 仍 UNKNOWN。

证据等级：测试修正 COMMITTED；最新 HEAD CI 在本轮提交后仍 PENDING/UNKNOWN；security/web/audit 仅对 e7ee7595 为真实 PASS；真实 archived mainnet replay UNKNOWN；inventory provenance/cost basis/PnL/common control UNKNOWN；AI interpretation UNVERIFIED_MODEL_INTERPRETATION。

错误与反例：不能把 recipients[0] 的变化当成生产回归；bounded sender selection 本来允许顺序变化。也不能因为 v1 已在 mainnet live 就宣称 Blix 已经真实解析过 v1；当前只证明代码请求参数支持 v1。

下一阻断 / 可证伪条件：等待 73073abc、ce3a15da 后的真实 Node24/evidence/security/web/audit CI。若这两个失败消失，停止继续增加 synthetic recipient-order cases，进入真实 archived corpus acceptance；优先用公开/可许可 corpus 验证 legacy/v0/v1 + lookup tables + CPI + same-slot block order + Token-2022 fee。若 CI 仍失败，继续按具体 assertion 从 SQLite/reader 层定位，不改生产证据门槛。


## 2026-12-22｜R-83：离线 replay 接受原始 JSON-RPC 响应，解除真实 archived block 输入的格式阻断

本轮选择的真实缺口：不是再增加 Mint / wallet / PnL 规则，而是检查 R-81 的 --block replay 是否真的能消费公开 archived Solana RPC 文件。交叉核对 zachsplat/solana-conformance 的实际 corpus puller 后确认：其 corpus/blocks/<slot>.json.gz 保存的是完整 getBlock RPC response 原样数据，而 Blix 原来的 replay-economic-evidence.mjs 只接受已经剥掉 JSON-RPC envelope 的 result object。官方 Solana RPC 示例也明确返回 jsonrpc/result/id 形式。citeturn949634search0turn980045search0

关键源码反证：
- zachsplat/solana-conformance/tools/pull_corpus.py 的 get_block(..., raw=True) 原样保存 HTTP JSON bytes；build() 随后显式读取 d["result"]。
- Blix 原 replay-economic-evidence.mjs 直接把整个文件作为 block/result 使用，因此对这种原样 archived RPC response 会拿不到顶层 transactions / slot。
- R-81 虽已加入 --block，但若输入格式不兼容真实 archive，R-81 只能算“有接口”，不能算“可用于真实 corpus”。

原位最小修正：
1. replay-economic-evidence.mjs 增加单一 rpcResult() 解包函数：只处理顶层 JSON-RPC result envelope，同时继续兼容已有 raw result/object/array 输入。
2. transaction archive 与 block archive 都走同一解包边界；没有新增 RPC client、采集器、状态机或数据库。
3. 新增 test/replay-economic-evidence.test.mjs：使用完整 JSON-RPC transaction response + 完整 JSON-RPC block response，验证现有 SQLite 中 transaction 能被写入、block order 能匹配已捕获 signature 并写入 block_tx_index。
4. 将该测试加入现有 test 与 test:evidence，没有改变生产证据阈值。

提交：
- fdcc68a21db749b4c46f09cd28efd62fd6ed4f7b — replay 接受 JSON-RPC envelope。
- 12f910dcce700291f33ff12322c9da693f684a4a — replay envelope regression。
- 938e82275d90b676dbaf1f2c62578d4e23ae4160 — 纳入现有 test/evidence 命令。

跨项目反证：zachsplat/solana-conformance 当前公开 corpus 已覆盖 legacy/v0/v1，保存 412 个 mainnet blocks、319,746 transactions；其 block 文件是 RPC response 原样归档，且每笔 transaction 另记录 slot/index/version。它说明真实 v1/lookup-table wire corpus 已存在，但不证明 Blix 的经济 decoder 已通过这些数据。citeturn980045search1

协议边界：Solana 当前 getBlock 支持 maxSupportedTransactionVersion 0/1；如果省略则 versioned transaction 可能导致整个 block 请求失败。getTransaction 同样要求显式支持最高版本；官方当前文档将 transactionIndex 定义为 block 内位置，且旧 Agave 版本可能不返回该字段。Blix 当前请求参数支持 v1；本轮只修 archived envelope 兼容，没有把“支持 v1 请求”写成“真实 v1 经济解析已验证”。citeturn980045search0turn980045search7

证据等级：
- replay envelope compatibility：CODE_COMMITTED。
- offline regression：TEST_COMMITTED。
- GitHub Actions for 938e82275d90b676dbaf1f2c62578d4e23ae4160：PENDING / UNKNOWN；当前工具未取得该新 HEAD 的 workflow run，因此不宣称 CI PASS。
- 公开真实 mainnet corpus 存在：EXTERNAL_SOURCE_OBSERVED。
- Blix 对真实 v1/CPI/Token-2022/lookup-table corpus 的经济 replay：UNKNOWN。
- inventory provenance / cost basis / PnL / common control：UNKNOWN。
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

错误与反例：此前把“R-81 已有 --block”当成接近真实 archived replay 的充分条件是不完整的；输入格式本身就是集成边界。现在修正为：R-83 解决的是 archive transport/shape compatibility，不是 chain semantic validation。

下一阻断 / 可证伪条件：下一轮不再扩 synthetic ordering。优先选取一个许可、固定、可复核的真实 mainnet getBlock JSON archive，从其中抽取同一个 slot 的真实 transaction + block order，经过当前 replay 写入 SQLite，再验证 recipientOutcomes() 的 slot / block_tx_index 资格。随后才进入 v0/v1 + lookup table + CPI + Token-2022 + SOL/WSOL 的经济语义 acceptance。若真实 archive 在 decodeEvidence() 层出现错误，按具体字段/程序逐项否证，不放宽 UNKNOWN 门槛。

## 2026-12-23｜R-84：为真实 v1 主网进入 Blix 前增加最小经济证据回归，不把“支持 v1 RPC”误写成“v1 经济解析已验证”

本轮先重新核实 PR #23/#24 与现有台账。PR #23 仍 Draft/Open/未合并，台账最新已到 R-83；R-83 已解决完整 JSON-RPC archive envelope 到现有 replay 的输入兼容，但真实 archived economic replay 仍 UNKNOWN。PR #24 仍是独立 Draft，其 AI workflow 相关代码已被选择性纳入 PR #23，未重复实现。

本轮高价值缺口来自最新 Solana 官方 RPC 资料：当前 jsonParsed versioned transaction 的 accountKeys 会包含 lookup-table accounts；v1 transaction 则不使用 address lookup tables，并把 compute/fee limits 放在 message.transactionConfig 中。官方 getTransaction 文档同时明确 transactionIndex 是 block 内位置，Agave v4.0 以前节点可能省略；v1 请求必须设置 maxSupportedTransactionVersion: 1。当前 Blix server/solana.js 已使用 maxSupportedTransactionVersion: 1，economic-events.mjs 也已按 jsonParsed 的 source=lookupTable 规则处理 v0/lookup-table keys，因此生产代码本轮不改。

原位最小增量：
- 在 test/economic-events.test.mjs 增加 v1 jsonParsed transaction fixture：version=1、inline transactionConfig（computeUnitLimit/heapSize/loadedAccountsDataSizeLimit/priorityFee），无 addressTableLookups；验证原始 RPC 完整保留、Token Account Owner/Mint 关系仍能解析、A→B recipient edge 仍可被现有 recipientCandidates() 观察。
- 没有把 transactionConfig 当成新的交易/资金证据，也没有修改 fee/PnL 计算；该测试只防止未来把 v1 message shape 当作 v0/legacy 或在归档保存时丢字段。

证据等级：
- v1 RPC request support：CODE_OBSERVED；
- v1 jsonParsed shape regression：TEST_COMMITTED；
- 真实 v1 mainnet economic replay：UNKNOWN；
- 真实 v1 Token-2022/CPI/Owner/WSOL 组合：UNKNOWN；
- inventory provenance/cost basis/PnL/common control：UNKNOWN；
- AI interpretation：UNVERIFIED_MODEL_INTERPRETATION。

错误与反例：公开 solana-conformance 的 319,746 mainnet transactions 已证明 v1 wire corpus 存在，但其主 corpus 以 wire bytes/base64 为主，不能直接证明 Blix 的 jsonParsed economic decoder。反过来，本轮新增的 v1 synthetic regression 也不能冒充主网验证。两者证据等级保持分离。

下一阻断 / 可证伪条件：取得一个许可、固定、可复核的真实 mainnet jsonParsed v1 transaction（最好同时有其 getBlock slot/order）后，使用现有 replay-economic-evidence.mjs，不启动 Blix server，验证 version=1、transactionConfig、accountKeys、Token transfer、CPI/innerInstructions 和 later-sell ordering 是否完整进入 SQLite。若任何字段缺失，按实际字段修现有 decoder；不放宽 UNKNOWN 门槛。


## R-85｜2026-12-24｜Token-2022 transfer-fee parsed-shape counterexample fixed

**业务缺口：** 现有 recipientOutcomes() 已区分 transferCheckedWithFee 的 gross amount 与 withheld fee，但原实现只接受 feeAmount 为数字/字符串；当前 Solana Token-2022 资料与既有 fixture 使用的对象形态（例如 { amount: "50", decimals: 6 }）会被当成 UNKNOWN，导致真实 fee-aware inventory 检查退化为普通数量兼容判断。

**原始依据：** server/economic-events.mjs 的 recipientOutcomes() 从保存的原始 parsed instruction 读取 feeAmount；本轮改为同时接受标量和对象的 .amount / .value，不改变 gross transfer amount。Solana 官方 Token-2022 Transfer Fee 文档确认 transfer fee 会从 destination token account 的到账数量中 withheld；因此 gross 200、fee 3、destination 197 不能当成普通 200-token 到账。官方 RPC 文档也明确 jsonParsed 的嵌套 parsed.info 是 program-specific，不能假设所有字段都是同一种 JSON 标量形态。

**可复现反例：** 现有 economic-events.test.mjs 的 Token-2022 transferCheckedWithFee fixture：gross 1000、fee object {amount:"50", decimals:6}、recipient post balance 950。旧代码得到 transferFeeRaw=null；新代码得到 transferFeeRaw="50"、transferNetAmountRaw="950"，并保持 inventoryLink=TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN。这只修正 fee extraction，不证明库存来源。

**提交：** c0d19fcaa0d3056c7c7a339c7df9378138eb6047（生产代码）；d4a0807d601b26ac94e0a9df1b159d6f771c2ae8（回归测试）。

**证据等级：**
- CODE_COMMITTED: yes
- OFFLINE_TEST_COMMITTED: yes
- CI_LATEST_HEAD: UNKNOWN（本轮 GitHub 尚未返回该新提交 workflow run）
- REAL_MAINNET_REPLAY: UNKNOWN
- INVENTORY_PROVENANCE: UNKNOWN
- PNL/COST_BASIS: UNKNOWN
- MODEL_INTERPRETATION: not used

**边界：** 该修复不重新计算真实 swap gross amount，不把 Token-2022 fee 当成 PnL，不证明 transferred inventory 就是 later sell 的 inventory；只避免把已保存的 fee object 丢成 UNKNOWN。

**下一阻断：** 获取固定、可复核、许可使用的真实 mainnet jsonParsed Token-2022 transferCheckedWithFee archive + 所在 block，运行现有 replay，确认真实 RPC shape 与本地 fixture 一致；然后再决定是否需要进一步修 decoder。
## 2026-12-25｜R-86：防止 archived block order 与 transactionIndex 冲突时污染 same-slot 证据

本轮先核实最新 GitHub 状态：PR #23 当前 head=0139dc3e6c9b88dd02f035716bcf0d04bdc4e5b3，仍 Draft/Open/未合并；PR #24 当前仍为独立 Draft，未重复实现其 AI workflow。最新 head 当前没有 GitHub Actions run/status，因此不能把历史 CI 继承为 PASS。建设台账最新已有 R-85。

本轮选择的高价值缺口是 archive ordering integrity：R-81/R-83 已允许从 getBlock archive 写入 block_tx_index，但现有 recordBlockTransactionOrder() 只信 block.transactions 数组位置。Solana 官方 getTransaction 文档同时提供 transactionIndex，并定义它为该交易在 block 中的位置；Agave v4.0 以前节点可能省略该字段。getBlock 则返回该 slot 的 transactions。citeturn154863search0turn154863search7 因此当一个 archive 同时带有 block array 与 per-transaction transactionIndex 时，两者冲突不能被静默写入 SQLite，否则会把错误的 same-slot order 变成后续 sell/cross-Mint 的事实基础。

原位最小修正：
- server/economic-events.mjs 的 recordBlockTransactionOrder() 现在读取可用的 transaction.transactionIndex；若它与 block array index 冲突，则不写入该交易的 block_tx_index，返回 conflicts 与 ordering='PARTIAL_CONFLICT'。
- 若 transactionIndex 缺失，仍沿用 block array index；不会因为旧节点缺字段而阻断整个 archive。
- 若两者一致，正常写入；返回 ordering='VERIFIED_OR_INDEX_UNAVAILABLE'。
- 新增 test/economic-events.test.mjs 反例：两个同-slot transactions 的 archive array 为 [transfer,sell]，但 transactionIndex 被反置；断言 matched=0、两个 block_tx_index 都保持 NULL。没有新增表、采集器、状态机或 RPC。

为什么这是业务级缺口：same-slot order 目前直接参与 recipientOutcomes() 的 later-sell eligibility，以及 crossMintCandidates() 的 funding→buy 顺序。若 archive 自身存在 index conflict，继续使用数组位置会把未知错误升级成 later sell observed。官方 Transaction Introspection 也明确 versioned transaction 的 account index、lookup-table addresses 与 CPI 是需要逐层解析的独立证据；不能把一个不一致的顺序字段当作自动真相。citeturn154863search2

错误/反例：不能把 transactionIndex 缺失当成 conflict；官方说明旧 Agave 可能省略它。因此本轮只对字段存在且冲突降级为 UNKNOWN，对字段不存在继续使用 block array order。citeturn154863search7

证据等级：production change COMMITTED；regression TEST_COMMITTED；latest HEAD CI UNKNOWN；真实 mainnet archived replay UNKNOWN；inventory provenance/cost basis/PnL/common control UNKNOWN；AI interpretation UNVERIFIED_MODEL_INTERPRETATION。

下一阻断 / 可证伪条件：用一个固定、许可、可复核的真实 getTransaction(jsonParsed) + getBlock(jsonParsed) archive，同时比较 transactionIndex、block array position、slot，并进入现有 replay。若真实 archive 出现冲突，必须保持 UNKNOWN；若一致，才能把该 same-slot order 升级为 REAL_ARCHIVED_REPLAY。之后再进入 Token-2022/CPI/Owner/SOL/WSOL 的完整经济链 acceptance。

## 2026-12-30｜R-87：当前 HEAD 的真实 CI 失败否证，修复三项测试/fixture 回归，保留两项待定位

本轮先核实当前 GitHub 状态：PR #23 仍 Draft/Open/未合并，base=blix，head=integration/blix-evidence-readonly-20261108；PR #24 仍独立 Draft，未重复其 AI workflow。

Solana 官方 RPC 2.0 公告（2026-12）仍显示：Agave v5.0 计划于 2027-01 左右开始主网激活，尚无 release candidate；开发者侧现在应请求 confirmed 而非 processed，并为 getProgramAccounts 等 moved reads 准备 -32601/-32602/-32010 与 partial-index 的 UNKNOWN 语义。

本轮重新读取最新 HEAD 的真实 CI #651：audit PASS；web build PASS；Node tests FAIL，实际为 99 tests / 94 pass / 5 fail。失败并非本轮 RPC 2.0 文档提交本身造成；head commit 是 docs-only 的 RPC compatibility record。源码定位得到三项可直接修复的回归：
- test/wallet-evidence-chain.test.mjs 的新增 block-order regression 含字面反斜杠+反引号，导致 Node 24 SyntaxError，整文件无法加载；已原位改回正常 template literal。
- test/replay-economic-evidence.test.mjs 对 node:sqlite DatabaseSync 返回的 null-prototype row 使用 deepEqual 普通对象，字段值实际一致但原型不同；已改为比较 Object.fromEntries(row)。
- test/economic-events.test.mjs 的 Token-2022 fixture 当前 observed sell 没有可计算的 sell delta，因此生产代码正确保持 PROVENANCE_UNKNOWN；旧测试仍要求 TOKEN_2022_TRANSFER_FEE_PRESENT_PROVENANCE_UNPROVEN。已把测试期望纠正为当前更保守语义，不放宽证据门槛。

提交：
- fe4f2d11f5fc56f2827887ead93764d91a62ff5c — sqlite row assertion correction
- c450bc7a6aecc42679a995df4a760619142f65e0 — Token-2022 inventory-link assertion correction
- 6db5f77044ecdfcc18d8ded9982f30bf8f755dc3 — wallet evidence chain template-literal syntax correction

已对原失败 workflow 的 failed jobs 执行一次可逆 rerun；最新三个修复提交尚未返回新的 push workflow run，因此当前新 HEAD CI = PENDING/UNKNOWN，不能宣称全绿。

仍有两个原失败尚未在本轮强行修改：test/intelligence-inspect-sqlite-http.test.mjs 与 test/offline-mint-report.test.mjs 的 synthetic recipient-later-sale 都实际得到 NOT_OBSERVED_IN_CAPTURED_WINDOW。两者需要继续从 recipientCandidates()/recipientOutcomes() 的 SQLite join/fixture 状态定位；在没有确认责任边界前不修改生产证据门槛，也不把测试改成通过。

关键边界：真实主网 replay、真实 v1/Token-2022/CPI/Owner/SOL/WSOL 组合、inventory provenance、cost basis/PnL、common control、AI interpretation 仍 UNKNOWN。RPC 2.0 公告是外部协议证据，不是 Blix 主网兼容验收。

下一最高价值工作：先等待/核验 6db5f770 后 CI；若 Node tests 仍只剩上述两个 recipient failures，则在现有 economic reader/outcome 路径内构造最小 SQL reproducer，确认是 fixture、status、slot/order 还是 bounded query 问题。只有责任明确后才改现有模块。真实 archived mainnet corpus 仍排在其后。
## 2026-12-31｜R-66：把最新 CI 的五个失败拆成测试夹具/证据语义问题，不降低生产证据门槛

**本轮最高价值缺口**：重新读取 PR #23 最新 HEAD `be399815f547b575dfd1dd70e90b6bbf706ef24d` 的真实 GitHub Actions，而不是沿用上一轮“CI pending”的状态。2026-12-30 的 Node24 run #655 实际为 **failure**：完整 Node test 与 evidence test 均失败，但 security 与 web build 通过；Audit #652 PASS。失败的 5 项中，部分是测试夹具已落后于当前经济证据语义，不能用改生产逻辑的方式“修绿”。

**原始 CI 依据**：Node24 run #655 在 `npm test` 与 `npm run test:evidence` 均失败；失败项为 `intelligence-inspect-sqlite-http.test.mjs`、`offline-mint-report.test.mjs`、`wallet-evidence-chain.test.mjs` 两个 order/time/cross-Mint 回归。GitHub 日志明确给出：离线 Mint inspection 原来只插入 `wallet_trades` 的 sell summary，却期待 `LOCAL_SELL_SUMMARY_OBSERVED`；当前 `recipientOutcomes()` 要求 sell 同时存在于 `econ_transactions` 且状态为 `RPC_OBSERVED`，因此该测试预期已落后。RPC 证据缺失时也不应把本地 trade summary 当成 captured sell。

**已修正的测试反例**：
1. `test/offline-mint-report.test.mjs`：为 synthetic later sell 增加对应 `persistEvidence()`，使 `LOCAL_SELL_SUMMARY_OBSERVED` 的断言同时有 wallet summary + captured RPC evidence。
2. `test/intelligence-inspect-sqlite-http.test.mjs`：同样增加 captured sell evidence，保持“本地交易摘要不是 RPC 事实”的边界。
3. `test/wallet-evidence-chain.test.mjs`：修正 block-order fixture。原 fixture 的 `order-c` 使用 `transactionIndex=2` 与其 array index=2 一致，因此生产函数正确把它计为 matched；测试却期望 matched=1。现改成明确冲突的 index=3，使预期的 1 matched + 2 conflicts 与生产规则一致。
4. 同一文件的 time-conflict case 增加明确的 `wallet_trades` sell summary；生产层本来就要求 recipient follow-up 的 sell 具备 captured `econ_transactions` 与本地 sell summary，两者职责不再混用。

**提交**：
- `046edfb3c5987d89e52ff53cc3b0658d2f2ee4d1` — block-order/time-conflict fixture correction。
- `7bb7e3bbc37551486feec0feac0992debb05da3c` — offline Mint report captured-sell fixture。
- `d60efa8dbc8dbf22caf1cccd6262c5afa8e8965d` — HTTP inspection captured-sell fixture；当前 PR #23 HEAD。

**未改变生产证据规则**：recipientOutcomes() 仍要求 econ_transactions.status='RPC_OBSERVED' 的 sell，并以 slot / same-slot block order 判断链上先后；wallet_trades 只是本地 sell summary，不单独升级为链上出售事实。Solana 官方 getTransaction 当前把 transactionIndex 定义为 block 内位置，并说明 Agave v4.0 前节点可能省略该字段；getBlock 返回指定 slot 的完整交易数据，因此缺可靠顺序时继续 UNKNOWN/PARTIAL。 citeturn806411search1turn806411search6

**CI 状态**：旧 HEAD `be399815` 的 Node24 run #655 = FAIL；security = PASS；web build = PASS；Audit #652 = PASS。修正后的 `d60efa8` 尚未出现新的 push workflow run，故当前新 HEAD CI = **PENDING/UNKNOWN**，不能宣称通过。PR #23 仍 Draft/Open/Unmerged。

**真实运行等级**：源码 = CODE_COMMITTED；测试修正 = TEST_COMMITTED；真实主网经济回放 = UNKNOWN；真实 RPC 2.0/Cloudbreak = UNKNOWN；AI 解释 = UNVERIFIED_MODEL_INTERPRETATION。

**关键反例**：wallet_trades 有 sell 行但没有 captured econ_transactions 时，不能输出 LOCAL_SELL_SUMMARY_OBSERVED；否则会把旧 WTrack/本地摘要提升为链上证据。反过来，只有 captured RPC transfer 也不能自动声称“用户卖出”，仍需本地 sell summary 与经济条件共同成立。

**下一阻断/可证伪条件**：取得 `d60efa8` 的新 Node24 + evidence CI。若仍失败，优先读取实际 assertion 而不是继续扩大 fixture；若全绿，再继续真实 archived getTransaction + getBlock replay。不要为了 CI 修改 recipientOutcomes() 的证据门槛，也不要新增第二套交易/库存状态机。