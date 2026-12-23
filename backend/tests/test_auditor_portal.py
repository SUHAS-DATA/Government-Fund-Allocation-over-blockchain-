import sys
import os
from unittest.mock import patch, MagicMock
from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

import routes.auditor_routes as auditor_routes
from auth_middleware import generate_token


def _make_client():
    app = FastAPI()
    app.include_router(auditor_routes.auditor_bp, prefix="/api/auditor")
    return TestClient(app)


def _auth_header(role="AUDITOR", email="auditor@govtfund.gov.in", name="National Forensic Auditor"):
    token = generate_token("auditor_test_id", email, role, name)
    return {"Authorization": f"Bearer {token}"}


def test_auditor_routes_reject_unauthenticated():
    client = _make_client()
    res = client.get("/api/auditor/overview")
    assert res.status_code in (401, 403)


def test_auditor_routes_reject_contractor():
    client = _make_client()
    res = client.get("/api/auditor/overview", headers=_auth_header(role="CONTRACTOR", email="c@test.in"))
    assert res.status_code == 403


def test_submit_audit_report_validates_score():
    client = _make_client()
    res = client.post(
        "/api/auditor/audit-reports",
        json={"project_id": "PRJ-1", "compliance_score": 150, "verdict": "COMPLIANT"},
        headers=_auth_header(),
    )
    assert res.status_code == 400
    assert "between 0 and 100" in res.json()["message"]


def test_submit_audit_report_validates_verdict():
    client = _make_client()
    res = client.post(
        "/api/auditor/audit-reports",
        json={"project_id": "PRJ-1", "compliance_score": 90, "verdict": "INVALID_VERDICT"},
        headers=_auth_header(),
    )
    assert res.status_code == 400
    assert "Invalid verdict" in res.json()["message"]


def test_submit_audit_report_success():
    client = _make_client()
    fake_db = MagicMock()
    fake_db.projects.find_one.return_value = {"project_id": "PRJ-101", "name": "Highway Repair"}
    fake_db.audit_reports.find_one.return_value = None

    with patch.object(auditor_routes, "db", fake_db), patch.object(
        auditor_routes.bcs,
        "submit_audit_report_onchain",
        return_value={"tx_hash": "0xabc123def456", "status": "CONFIRMED", "block_number": 42},
    ) as mock_onchain:
        res = client.post(
            "/api/auditor/audit-reports",
            json={
                "project_id": "PRJ-101",
                "compliance_score": 88,
                "verdict": "COMPLIANT",
                "findings": "All milestone proofs verified.",
            },
            headers=_auth_header(),
        )

    assert res.status_code == 201
    body = res.json()
    assert body["success"] is True
    assert body["report"]["project_id"] == "PRJ-101"
    assert body["report"]["compliance_score"] == 88
    assert body["report"]["tx_hash"] == "0xabc123def456"
    assert mock_onchain.called
    assert fake_db.audit_reports.insert_one.called
    assert fake_db.audit_logs.insert_one.called
    assert fake_db.blockchain_transactions.insert_one.called
