# VeriUBO

VeriUBO 是一个企业开户尽调（KYB）Agent 演示项目。它把客户补件、股权穿透、名单复核和审批放进同一份案件卷宗。Agent 收集证据、发起补件并生成待办，审核员负责确认身份、处置命中和签署结论。

## 体验一个案件

启动前后端后，进入工作队列，打开 **Meridian Global Logistics Holdings LLC**（`KYB-MERIDIAN-CDD`）。这是采用虚构材料、固定审核日在 2024-10-15 的样例。

1. 在客户补件门户提交“仅限采购”的示例授权书，查看开户授权范围的预检反馈，再提交有效授权书。
2. 切回经办分析员，打开案件调查记录，查看 Agent 重跑后交给人工的事项。核对同名股东的原件，观察身份判断如何影响持股比例。
3. 在卷宗中查看审批阻断原因。完成所需复核后，可导出带证据引用与审核记录的 JSON。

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
