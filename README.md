# VeriUBO

VeriUBO 是一个企业开户尽调（KYB）Agent 演示项目。它把客户补件、股权穿透、名单复核和审批放进同一份案件卷宗。Agent 收集证据、发起补件并生成待办，审核员负责确认身份、处置命中和签署结论。

## 体验一个案件（3 分钟产品 Demo 黄金动线）

启动前后端后，进入工作队列，打开 **Meridian Global Logistics Holdings LLC**（`KYB-MERIDIAN-CDD`）。这是采用虚构材料、固定审核日在 2024-10-15 的样例。

1. **Agent 1 · 客户进件预检与安全围栏**：切至右上角「企业客户门户」，先测试向进件引导助手追问“是否命中制裁名单”（验证上下文隔离围栏零泄露），再切「中英文自然语言预检」体验中文“仅限采购”拦截与中文有效授权书一键预检提交。
2. **Agent 2 · 风险简报、同名消歧分桶与判例飞轮**：切回「经办分析员」打开案件卷宗，查看顶部结构化风险简报（含同名股东 26.5% 跨线推演与历史判例召回）；在「制裁名单筛查」中查看 3 桶预消歧并一键批量排除低风险同名误报；点击「👍 准确采纳 / 👎 纠偏打标」沉淀判例。
3. **确定性股权穿透与审计包**：打开股权穿透图核对同名股东原件，观察合并如何影响 Leontief 持股比例与 OFAC 50% 聚合规则；完成复核后可导出带证据引用与 HMAC 签名的审计包。
4. **产品价值与迭代看板**：切至顶栏「产品价值与迭代看板」，查看实时刷新的显式满意度/隐式行为双指标、跨案件判例记忆库、`eval_harness` 实测回归门禁，并拖动「政策阈值与 ROI 仿真」滑块观察误合并红线 α 对月净收益与罚款风险的影响。

运行产品级自动化回归评测门禁：

```powershell
.\.venv\Scripts\python.exe eval_harness\run_eval.py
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
