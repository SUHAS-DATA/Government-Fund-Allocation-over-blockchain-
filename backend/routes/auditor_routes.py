import random
import string
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Request, Depends, Query, status
from fastapi.responses import JSONResponse
from database import db, serialize_doc
from auth_middleware import require_roles
import blockchain_service as bcs

router = APIRouter()
auditor_bp = router

ALLOWED_VERDICTS = [
    "COMPLIANT",
    "MINOR_IRREGULARITY",
    "MAJOR_IRREGULARITY",
    "FRAUD_DETECTED",
    "UNDER_REVIEW",
]


def _generate_audit_id() -> str:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    suffix = "".join(random.choices(string.ascii_uppercase + string.digits, k=6))
    return f"AUD-{stamp}-{suffix}"


@router.get("/overview")
async def auditor_overview(
    fy: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    alloc_match = {"financial_year": fy} if fy else {}
    proj_match = {"financial_year": fy} if fy else {}

    alloc_agg = list(
        db.budget_allocations.aggregate([
            {"$match": alloc_match},
            {
                "$group": {
                    "_id": None,
                    "total_budget": {"$sum": "$amount"},
                    "total_disbursed": {"$sum": "$disbursed_amount"},
                    "count": {"$sum": 1},
                }
            },
        ])
    )
    alloc_stats = alloc_agg[0] if alloc_agg else {"total_budget": 0.0, "total_disbursed": 0.0, "count": 0}

    proj_agg = list(
        db.projects.aggregate([
            {"$match": proj_match},
            {
                "$group": {
                    "_id": None,
                    "count": {"$sum": 1},
                    "sanctioned": {"$sum": {"$ifNull": ["$budget", {"$ifNull": ["$total_budget", 0]}]}},
                    "spent": {"$sum": {"$ifNull": ["$spent_amount", {"$ifNull": ["$released_amount", 0]}]}},
                }
            },
        ])
    )
    proj_stats = proj_agg[0] if proj_agg else {"count": 0, "sanctioned": 0.0, "spent": 0.0}

    total_budget = float(alloc_stats.get("total_budget") or 0.0)
    total_disbursed = float(alloc_stats.get("total_disbursed") or 0.0)
    total_spent = float(proj_stats.get("spent") or 0.0)

    open_fraud_alerts = db.fraud_reports.count_documents({"status": "OPEN"})
    audit_reports_count = db.audit_reports.count_documents({})
    transactions_count = db.blockchain_transactions.count_documents({})
    recent_reports = list(db.audit_reports.find().sort("created_at", -1).limit(5))

    return {
        "success": True,
        "metrics": {
            "total_budget": total_budget,
            "total_disbursed": total_disbursed,
            "total_utilized": total_spent,
            "projects_count": int(proj_stats.get("count") or 0),
            "allocations_count": int(alloc_stats.get("count") or 0),
            "transactions_count": transactions_count,
            "open_fraud_alerts": open_fraud_alerts,
            "audit_reports_count": audit_reports_count,
        },
        "recent_reports": serialize_doc(recent_reports),
    }


@router.get("/projects")
async def auditor_projects(
    state_code: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    search: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    query = {}
    if state_code:
        query["state_code"] = state_code.strip().upper()
    if status_filter:
        query["status"] = status_filter.strip().upper()
    if search:
        s = search.strip()
        query["$or"] = [
            {"project_id": {"$regex": s, "$options": "i"}},
            {"name": {"$regex": s, "$options": "i"}},
            {"title": {"$regex": s, "$options": "i"}},
            {"district_name": {"$regex": s, "$options": "i"}},
            {"state_name": {"$regex": s, "$options": "i"}},
        ]

    projects = list(db.projects.find(query).sort("created_at", -1).limit(200))
    return {"success": True, "projects": serialize_doc(projects)}


@router.get("/transactions")
async def auditor_transactions(
    limit: int = Query(100, ge=1, le=500),
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    txs = list(db.blockchain_transactions.find().sort("timestamp", -1).limit(limit))
    return {"success": True, "transactions": serialize_doc(txs)}


@router.get("/audit-logs")
async def auditor_logs(
    limit: int = Query(100, ge=1, le=500),
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    logs = list(db.audit_logs.find().sort("timestamp", -1).limit(limit))
    return {"success": True, "logs": serialize_doc(logs)}


@router.get("/audit-reports")
async def list_audit_reports(
    project_id: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    query = {"project_id": project_id.strip()} if project_id else {}
    reports = list(db.audit_reports.find(query).sort("created_at", -1).limit(limit))
    return {"success": True, "reports": serialize_doc(reports)}


@router.post("/audit-reports", status_code=status.HTTP_201_CREATED)
async def submit_audit_report(
    request: Request,
    current_user: dict = Depends(require_roles(["AUDITOR", "SUPER_ADMIN"])),
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    project_id = str(data.get("project_id") or "").strip()
    verdict = str(data.get("verdict") or "COMPLIANT").strip().upper()
    findings = str(data.get("findings") or "").strip()
    auditor_name = str(
        data.get("auditor_name") or current_user.get("name") or current_user.get("email") or "Authorized Auditor"
    ).strip()

    if not project_id:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "project_id is required."},
        )

    try:
        compliance_score = int(data.get("compliance_score"))
    except (TypeError, ValueError):
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "compliance_score must be an integer between 0 and 100."},
        )

    if compliance_score < 0 or compliance_score > 100:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "compliance_score must be between 0 and 100."},
        )

    if verdict not in ALLOWED_VERDICTS:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "success": False,
                "message": f"Invalid verdict. Must be one of: {', '.join(ALLOWED_VERDICTS)}.",
            },
        )

    project = db.projects.find_one({"project_id": project_id})
    if not project:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"success": False, "message": f"Project '{project_id}' not found."},
        )

    audit_id = str(data.get("audit_id") or "").strip() or _generate_audit_id()
    if db.audit_reports.find_one({"audit_id": audit_id}):
        return JSONResponse(
            status_code=status.HTTP_409_CONFLICT,
            content={"success": False, "message": f"Audit report '{audit_id}' already exists."},
        )

    tx_receipt = bcs.submit_audit_report_onchain(
        audit_id=audit_id,
        project_id=project_id,
        auditor_name=auditor_name,
        compliance_score=compliance_score,
        verdict=verdict,
        role=current_user.get("role", "AUDITOR"),
    )

    tx_hash = None
    block_number = None
    onchain_status = "RECORDED_LOCAL"
    if isinstance(tx_receipt, dict):
        tx_hash = tx_receipt.get("tx_hash") or tx_receipt.get("transactionHash")
        block_number = tx_receipt.get("block_number") or tx_receipt.get("blockNumber")
        if tx_receipt.get("status") in (1, "success", "CONFIRMED", True):
            onchain_status = "CONFIRMED_ONCHAIN" if not tx_receipt.get("simulated") else "LEDGER_RECEIPT"
        elif tx_receipt.get("simulated"):
            onchain_status = "LEDGER_RECEIPT"

    now = datetime.now(timezone.utc)
    report_doc = {
        "audit_id": audit_id,
        "project_id": project_id,
        "project_name": project.get("name") or project.get("title") or project_id,
        "auditor_name": auditor_name,
        "auditor_email": current_user.get("email"),
        "auditor_user_id": current_user.get("user_id"),
        "compliance_score": compliance_score,
        "verdict": verdict,
        "findings": findings,
        "tx_hash": tx_hash,
        "block_number": block_number,
        "onchain_status": onchain_status,
        "created_at": now,
    }
    db.audit_reports.insert_one(report_doc)

    # Notify Central Department (SUPER_ADMIN) about the submitted audit report
    verdict_label = verdict.replace("_", " ").title()
    findings_suffix = f" Findings: {findings}" if findings else ""
    db.notifications.insert_one({
        "recipient_role": "SUPER_ADMIN",
        "title": f"Auditor Report Submitted: {verdict_label} ({project_id})",
        "message": (
            f"Auditor {auditor_name} submitted report {audit_id} for project "
            f"'{report_doc['project_name']}' ({project_id}) with compliance score "
            f"{compliance_score}/100 and verdict {verdict_label}.{findings_suffix}"
        ),
        "link": "/admin?tab=notifications",
        "read": False,
        "created_at": now,
    })

    # Record an immutable entry in audit_logs and blockchain_transactions
    db.audit_logs.insert_one({
        "action": "SUBMIT_AUDIT_REPORT",
        "actor_email": current_user.get("email"),
        "actor_role": current_user.get("role"),
        "entity_type": "PROJECT",
        "entity_id": project_id,
        "details": f"Audit {audit_id}: score {compliance_score}/100, verdict {verdict}",
        "tx_hash": tx_hash,
        "timestamp": now,
    })

    if tx_hash:
        db.blockchain_transactions.insert_one({
            "tx_hash": tx_hash,
            "action": "submitAuditReport",
            "entity_type": "AUDIT_REPORT",
            "entity_id": project_id,
            "reference_id": audit_id,
            "actor_role": current_user.get("role", "AUDITOR"),
            "status": onchain_status,
            "block_number": block_number,
            "timestamp": now,
        })

    return {
        "success": True,
        "message": f"Audit report {audit_id} submitted successfully.",
        "report": serialize_doc(report_doc),
    }
