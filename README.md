# VeriUBO

VeriUBO 是一个面向企业开户尽调（KYB / UBO / AML）的**神经-符号（Neuro-Symbolic）合规工作台**。它将客户补件、确定性循环股权穿透、制裁名单预消歧与审批留痕收敛在同一份案件卷宗内：**真实 LLM 负责非标多语种语义抽取、隐蔽探针识别与风险简报综合，确定性规则与数学引擎兜底所有 P0 合规底线**。

## 核心架构与实时 LLM 接入

- **Agent 1（进件预检与上下文隔离引导）**：[`intake_concierge.py`](backend/app/onboarding/intake_concierge.py) —— 仅读取脱敏公开门户视图，三层防泄露围栏（硬规则 + LLM 语义意图识别 + 输出泄露扫描）+ 中英文自然语言授权书 LLM 抽取与确定性 7 要素校验。
- **Agent 2（制裁预消歧与深度风险简报）**：[`disambiguation_agent.py`](backend/app/onboarding/disambiguation_agent.py) —— 先由确定性 P0 底线分桶（无 DOB 锚点严禁自动排除），再由实时 LLM 做合规语义分析与风险综合（**仅允许上调风险，严禁降级突破 P0 红线**）。
- **确定性符号引擎**：[`leontief.py`](ubo_verifier/leontief.py) 求解循环交叉持股 $E = D(I-M)^{-1}$，[`ofac_ownership.py`](backend/app/onboarding/ofac_ownership.py) 计算 OFAC 50% 聚合规则。
- **即插即用 LLM 引擎**：[`llm_client.py`](backend/app/onboarding/llm_client.py) 支持 **OpenAI / DeepSeek / 通义千问 (DashScope) / Google Gemini / 本地 Ollama & vLLM**。可通过根目录 `.env`（参考 [`.env.example`](.env.example)）或前端顶栏 **「配置 LLM」** 按钮实时接入并测试连通；未配置 Key 时透明降级至确定性硬护栏模式并在每条输出卡片上明确标注执行引擎。

## 体验一个案件（5 步全链路演示 + Before & After 对照）

启动前后端后，点击顶栏 **「全链路演示」** 即可自动跑通核心闭环（以 `KYB-MERIDIAN-CDD` 为旗舰样例，并在收尾呈现 Before & After 业务价值对照）：

1. **Agent 1 进件隔离与脏件拦截**：切至「企业客户门户」，实测拦截内部风控探问（0 泄露），并完成中英文非标授权书秒级预检。
2. **Leontief 股权穿透与 Agent 2 风险简报**：查看结构化风险简报、同名股东 26.5% 跨线推演与跨案件历史判例召回。
3. **制裁三桶消歧与 P0 零漏排护栏**：基于出生年（1986 vs 1971）+ 法域双强冲突折叠低风险误报，支持一键挂载凭证批量排除。
4. **双指标反馈与判例数据飞轮**：提交 👍 采纳/👎 纠偏归因并沉淀待回归门禁判例，实时刷新迭代看板与 28/28 离线回归门禁。
5. **风险调整后 ROI 仿真与 Before & After**：拖动误合并红线 α 观察直通率与监管罚款的敏感性拐点，直观对比传统人工（45 min/单）与 VeriUBO 辅助目标（~8 min/单）。

运行产品级自动化回归评测门禁（28 条用例）：

```bash
python eval_harness/run_eval.py
```

## 本地启动

需要 Python 3.12、Node.js 和 npm。以下 PowerShell 命令从仓库根目录执行。默认规则调查可在 CPU 上运行。

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

在第二个终端启动前端。

```powershell
cd frontend
npm ci
npm run dev
```

打开 [工作台](http://127.0.0.1:5173) 或 [API 交互文档](http://127.0.0.1:8000/docs)。运行后端测试时，在仓库根目录执行 `.\.venv\Scripts\python.exe -m pytest -q`。

## 演示范围

股权计算、补件状态流转、审批门禁和卷宗导出在本地执行。内置样例的 OCR 注释和评测图表使用演示数据。角色切换用于体验不同岗位，请使用虚构材料运行本项目。首次启动后，本地案件、文件及签名密钥保存在 `backend/runtime/`。

更多实现细节见[后端运行说明](backend/README.md)、[企业开户接口契约](contracts/onboarding.openapi.json)与[股权核验接口契约](contracts/openapi.yaml)。

## AIPM 产品文档（作品集配套）

- [Badcase 与 Goodcase 评测标准及回归门禁](docs/01_Badcase与Goodcase评测标准.md)
- [VeriUBO AI 产品方案文档（AI-PRD）](docs/02_AI产品方案文档_AIPRD.md)
- [上线后埋点与数据飞轮迭代规范](docs/03_上线后埋点与数据飞轮规范.md)
