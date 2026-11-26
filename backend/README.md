# Milestone 1 · CPU verification service

Run these commands from the VeriUBO project root on Windows with Python 3.12.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend/requirements.txt
.\.venv\Scripts\python.exe -m pytest backend/tests -q
.\.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

In another terminal, start the existing frontend with `npm run dev` from `frontend`. Open <http://127.0.0.1:5173>. Local API documentation is at <http://127.0.0.1:8000/docs>. The health response distinguishes the installed GPU from the active CPU verifier.

### Data and model provenance

On first start the service generates multi-page synthetic filing PDFs, preview PNGs, and normalized evidence coordinates for the three bundled cases. The original seeded text, OCR confidences, digit alternatives and model traces are replay annotations. Live crops render from the source document. Python computes the ownership graph, temporal snapshot, invariant checks, risk gate and review outcome. The risk threshold uses simulated calibration data. The evaluation dashboard labels its fixture until a measured `eval_harness/outputs/eval_summary.json` exists.

CPU intake accepts PDF, PNG and JPEG packets, renders the submitted pages, stores their source hashes, and routes unlabelled ownership to analyst review. GPU inference and post-training are separate milestones.

### Persistence and audit

The local single-worker service keeps immutable filing artifacts, a SQLite case store and its HMAC key under `backend/runtime`. Set `VERIUBO_DATA_DIR` to choose a separate data directory, including for testing. Audit exports carry the case, evidence hashes, analyst history, a SHA-256 digest of the canonical payload and a local HMAC-SHA256. The HMAC requires this installation’s key for authentication.
