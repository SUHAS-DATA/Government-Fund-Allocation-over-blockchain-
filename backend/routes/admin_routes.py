import random
import string
import re
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Request, Depends, status, Query
from fastapi.responses import JSONResponse
from bson import ObjectId
from concurrent.futures import ThreadPoolExecutor
from database import db, serialize_doc, invalidate_active_financial_year_cache
from auth_middleware import require_roles
import blockchain_service as bcs
from realtime_manager import realtime_manager

router = APIRouter()
admin_bp = router

def generate_allocation_id(fy):
    rand_suffix = ''.join(random.choices(string.ascii_uppercase + string.digits, k=6))
    return f"ALLOC-{fy}-{rand_suffix}"

def format_denomination(amount):
    try:
        amt = float(amount)
    except (TypeError, ValueError):
        return str(amount)
    
    if amt >= 10000000:
        cr_val = amt / 10000000
        val_str = f"{cr_val:.2f}".rstrip('0').rstrip('.') if not cr_val.is_integer() else f"{int(cr_val)}"
        return f"{val_str} (Cr)"
    elif amt >= 100000:
        lakh_val = amt / 100000
        val_str = f"{lakh_val:.2f}".rstrip('0').rstrip('.') if not lakh_val.is_integer() else f"{int(lakh_val)}"
        return f"{val_str} (Lakh)"
    elif amt >= 1000:
        k_val = amt / 1000
        val_str = f"{k_val:.2f}".rstrip('0').rstrip('.') if not k_val.is_integer() else f"{int(k_val)}"
        return f"{val_str} (k)"
    else:
        return f"₹{amt:,.2f}"

@router.get("/dashboard")
async def dashboard(
    fy: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    selected_fy = fy
    
    # 1. Fetch active and all financial years (eliminate redundant find_one round trips)
    all_fys = list(db.financial_years.find().sort("year", -1))
    active_fy_doc = next((f for f in all_fys if f.get("status") == "ACTIVE"), None) or (all_fys[0] if all_fys else None)
    
    target_fy_year = selected_fy if selected_fy else (active_fy_doc.get("year") if active_fy_doc else None)
    target_fy_doc = (next((f for f in all_fys if f.get("year") == target_fy_year), None) or active_fy_doc) if target_fy_year else None

    # 2. Execute independent metrics queries concurrently via bounded ThreadPoolExecutor
    def _get_fy_stats():
        fy_pipeline = [
            {"$match": {"financial_year": target_fy_year}},
            {"$group": {"_id": None, "total": {"$sum": "$amount"}, "disbursed": {"$sum": "$disbursed_amount"}, "count": {"$sum": 1}}}
        ]
        res = list(db.budget_allocations.aggregate(fy_pipeline))
        return res[0] if res else {"total": 0.0, "disbursed": 0.0, "count": 0}

    def _get_lifetime_stats():
        total_budget_pipeline = [
            {"$group": {"_id": None, "total": {"$sum": "$amount"}, "disbursed": {"$sum": "$disbursed_amount"}}}
        ]
        res = list(db.budget_allocations.aggregate(total_budget_pipeline))
        return res[0] if res else {"total": 0.0, "disbursed": 0.0}

    def _get_schemes_count():
        try:
            return db.schemes.estimated_document_count()
        except Exception:
            return db.schemes.count_documents({})

    def _get_states_count():
        try:
            return db.states.estimated_document_count()
        except Exception:
            return db.states.count_documents({})

    def _get_districts_count():
        try:
            return db.districts.estimated_document_count()
        except Exception:
            return db.districts.count_documents({})

    def _get_projects_count():
        try:
            return db.projects.estimated_document_count()
        except Exception:
            return db.projects.count_documents({})

    def _get_fraud_count():
        return db.fraud_reports.count_documents({"status": "OPEN"})

    def _get_recent_transfers():
        return list(db.state_transfers.find({"financial_year": target_fy_year}).sort("created_at", -1).limit(5))

    def _get_recent_allocations():
        return list(db.budget_allocations.find({"financial_year": target_fy_year}).sort("created_at", -1).limit(5))

    with ThreadPoolExecutor(max_workers=6) as executor:
        f_fy = executor.submit(_get_fy_stats)
        f_life = executor.submit(_get_lifetime_stats)
        f_schemes = executor.submit(_get_schemes_count)
        f_states = executor.submit(_get_states_count)
        f_districts = executor.submit(_get_districts_count)
        f_projects = executor.submit(_get_projects_count)
        f_fraud = executor.submit(_get_fraud_count)
        f_trfs = executor.submit(_get_recent_transfers)
        f_allocs = executor.submit(_get_recent_allocations)

        fy_stat = f_fy.result()
        life_stat = f_life.result()
        schemes_count = f_schemes.result()
        states_count = f_states.result()
        districts_count = f_districts.result()
        projects_count = f_projects.result()
        open_fraud_alerts = f_fraud.result()
        recent_transfers = f_trfs.result()
        recent_allocations = f_allocs.result()

    fy_allocated = fy_stat.get("total", 0.0)
    fy_disbursed = fy_stat.get("disbursed", 0.0)
    fy_allocations_count = fy_stat.get("count", 0)

    sanctioned_ceiling = float(target_fy_doc.get("total_budget", 0.0)) if target_fy_doc else 0.0
    remaining_unallocated = max(0.0, sanctioned_ceiling - fy_allocated)

    lifetime_allocated = life_stat.get("total", 0.0)
    lifetime_disbursed = life_stat.get("disbursed", 0.0)

    return {
        "success": True,
        "metrics": {
            "selected_financial_year": target_fy_year,
            "active_financial_year": active_fy_doc.get("year") if active_fy_doc else None,
            "sanctioned_union_ceiling": sanctioned_ceiling,
            "allocated_to_schemes": fy_allocated,
            "disbursed_to_states": fy_disbursed,
            "remaining_unallocated_ceiling": remaining_unallocated,
            "fy_allocations_count": fy_allocations_count,
            "total_sanctioned_budget": lifetime_allocated,
            "total_disbursed_to_states": lifetime_disbursed,
            "schemes_count": schemes_count,
            "states_count": states_count,
            "districts_count": districts_count,
            "active_projects_count": projects_count,
            "open_fraud_alerts": open_fraud_alerts
        },
        "financial_years": serialize_doc(all_fys),
        "recent_transfers": serialize_doc(recent_transfers),
        "recent_allocations": serialize_doc(recent_allocations)
    }

# --- Financial Years ---
@router.get("/financial-years")
async def get_financial_years(
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT", "CONTRACTOR"]))
):
    fys = list(db.financial_years.find().sort("year", -1))
    
    enriched_fys = []
    for fy in fys:
        y = fy.get("year")
        alloc_stats = list(db.budget_allocations.aggregate([
            {"$match": {"financial_year": y}},
            {"$group": {"_id": None, "total": {"$sum": "$amount"}, "disbursed": {"$sum": "$disbursed_amount"}, "count": {"$sum": 1}}}
        ]))
        allocated = alloc_stats[0]["total"] if alloc_stats else 0.0
        disbursed = alloc_stats[0]["disbursed"] if alloc_stats else 0.0
        count = alloc_stats[0]["count"] if alloc_stats else 0
        total_b = float(fy.get("total_budget", 0.0))

        fy_dict = serialize_doc(fy)
        fy_dict["allocated_amount"] = allocated
        fy_dict["disbursed_amount"] = disbursed
        fy_dict["remaining_budget"] = max(0.0, total_b - allocated)
        fy_dict["allocations_count"] = count
        enriched_fys.append(fy_dict)

    return {"success": True, "financial_years": enriched_fys}

@router.post("/financial-years", status_code=status.HTTP_201_CREATED)
async def create_financial_year(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    year = data.get("year", "").strip()
    if not year:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Financial year (e.g. 2026-27) is required"}
        )

    status_val = data.get("status", "ACTIVE")
    if status_val == "ACTIVE":
        db.financial_years.update_many({"year": {"$ne": year}}, {"$set": {"status": "CLOSED"}})
        invalidate_active_financial_year_cache()

    parts = year.split('-')
    start_year = parts[0]
    end_suffix = parts[1] if len(parts) > 1 else str(int(start_year) + 1)[-2:]
    end_year = f"20{end_suffix}" if len(end_suffix) == 2 else end_suffix

    doc = {
        "year": year,
        "title": data.get("title", f"Union Budget FY {year}"),
        "total_budget": float(data.get("total_budget", 5000000000.0)),
        "status": status_val,
        "start_date": data.get("start_date", f"{start_year}-04-01"),
        "end_date": data.get("end_date", f"{end_year}-03-31"),
        "created_at": datetime.now(timezone.utc)
    }
    db.financial_years.update_one({"year": year}, {"$set": doc}, upsert=True)
    if status_val == "ACTIVE":
        invalidate_active_financial_year_cache()

    realtime_manager.trigger_broadcast("FINANCIAL_YEAR_UPDATED", {
        "year": year,
        "status": status_val,
        "action": "CREATE"
    })
    realtime_manager.trigger_broadcast("DATA_MUTATED", {
        "entity": "financial_years",
        "action": "CREATE",
        "year": year
    })

    return {"success": True, "message": f"Financial year {year} saved successfully", "financial_year": serialize_doc(doc)}

@router.put("/financial-years/{year}/activate")
async def activate_financial_year(
    year: str,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    fy = db.financial_years.find_one({"year": year})
    if not fy:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"success": False, "message": "Financial year not found"}
        )

    db.financial_years.update_many({"year": {"$ne": year}}, {"$set": {"status": "CLOSED"}})
    db.financial_years.update_one({"year": year}, {"$set": {"status": "ACTIVE", "updated_at": datetime.now(timezone.utc)}})
    invalidate_active_financial_year_cache()
    
    realtime_manager.trigger_broadcast("FINANCIAL_YEAR_UPDATED", {
        "year": year,
        "status": "ACTIVE",
        "action": "ACTIVATE"
    })
    realtime_manager.trigger_broadcast("DATA_MUTATED", {
        "entity": "financial_years",
        "action": "ACTIVATE",
        "year": year
    })

    return {"success": True, "message": f"Financial year {year} is now ACTIVE."}

# --- Departments ---
@router.get("/departments")
async def get_departments(
    fy: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT", "CONTRACTOR"]))
):
    dept_query = {}
    if fy and fy != "ALL":
        dept_query["financial_year"] = fy
    depts = list(db.departments.find(dept_query).sort("name", 1))
    return {"success": True, "departments": serialize_doc(depts)}

@router.post("/departments", status_code=status.HTTP_201_CREATED)
async def create_department(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    code = data.get("code", "").strip().upper()
    name = data.get("name", "").strip()
    fy = str(data.get("financial_year") or "").strip() or get_active_financial_year()
    if not code or not name:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Department code and name are required"}
        )

    doc = {
        "code": code,
        "name": name,
        "financial_year": fy,
        "budget_share": float(data.get("budget_share", 20.0)),
        "head": data.get("head", ""),
        "created_at": datetime.now(timezone.utc)
    }
    db.departments.update_one({"code": code}, {"$set": doc}, upsert=True)
    return {"success": True, "message": "Department registered successfully", "department": serialize_doc(doc)}

# --- States & Districts ---
@router.get("/states")
async def get_states(
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT", "CONTRACTOR"]))
):
    st_list = list(db.states.find().sort("name", 1))
    return {"success": True, "states": serialize_doc(st_list)}

@router.post("/states", status_code=status.HTTP_201_CREATED)
async def create_state(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    code = data.get("code", "").strip().upper()
    name = data.get("name", "").strip()
    if not code or not name:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "State code and name required"}
        )

    doc = {
        "code": code,
        "name": name,
        "treasury_address": data.get("treasury_address", "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"),
        "created_at": datetime.now(timezone.utc)
    }
    db.states.update_one({"code": code}, {"$set": doc}, upsert=True)
    return {"success": True, "message": "State configured successfully", "state": serialize_doc(doc)}

@router.get("/districts")
async def get_districts(
    state_code: Optional[str] = Query(None),
    state_name: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT", "CONTRACTOR"]))
):
    query = {}
    if state_code:
        query["state_code"] = state_code.strip().upper()
    elif state_name:
        s_name = state_name.strip()
        query["$or"] = [{"state_name": s_name}, {"state_code": s_name.upper()}]

    dist_list = list(db.districts.find(query).sort("name", 1))
    return {"success": True, "districts": serialize_doc(dist_list)}

@router.post("/districts", status_code=status.HTTP_201_CREATED)
async def create_district(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    name = data.get("name", "").strip()
    state_code = data.get("state_code", "").strip().upper()
    if not name or not state_code:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "District name and state code required"}
        )

    st = db.states.find_one({"code": state_code})
    doc = {
        "name": name,
        "state_code": state_code,
        "state_name": st.get("name") if st else state_code,
        "treasury_address": data.get("treasury_address", "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955"),
        "created_at": datetime.now(timezone.utc)
    }
    db.districts.update_one({"name": name}, {"$set": doc}, upsert=True)
    return {"success": True, "message": "District configured successfully", "district": serialize_doc(doc)}

# --- Schemes ---
@router.get("/schemes")
async def get_schemes(
    fy: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT", "CONTRACTOR"]))
):
    sc_query = {}
    if fy and fy != "ALL":
        sc_query["financial_year"] = fy
    sc_list = list(db.schemes.find(sc_query).sort("name", 1))
    # Batch fetch allocations to eliminate N+1 queries and regex scans
    alloc_query = {}
    if fy and fy != "ALL":
        alloc_query["financial_year"] = fy
    all_allocs = list(db.budget_allocations.find(
        alloc_query,
        {"scheme_name": 1, "amount": 1, "disbursed_amount": 1}
    ))
    alloc_map = {}
    for a in all_allocs:
        s_name = (a.get("scheme_name") or "").strip().lower()
        if not s_name:
            continue
        if s_name not in alloc_map:
            alloc_map[s_name] = {"allocated": 0.0, "disbursed": 0.0}
        alloc_map[s_name]["allocated"] += float(a.get("amount") or 0.0)
        alloc_map[s_name]["disbursed"] += float(a.get("disbursed_amount") or 0.0)

    for s in sc_list:
        scheme_name = s.get("name", "")
        target_budget = float(s.get("target_budget") or s.get("allocated_budget") or 0.0)
        s_key = scheme_name.strip().lower() if scheme_name else ""
        stats = alloc_map.get(s_key, {"allocated": 0.0, "disbursed": 0.0})
        total_allocated = stats["allocated"]
        total_disbursed = stats["disbursed"]
        
        s["allocated_amount"] = total_allocated
        s["disbursed_amount"] = total_disbursed
        s["remaining_budget"] = max(0.0, target_budget - total_allocated)
        s["target_budget"] = target_budget

    return {"success": True, "schemes": serialize_doc(sc_list)}

@router.post("/schemes", status_code=status.HTTP_201_CREATED)
async def create_scheme(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    code = data.get("code", "").strip().upper()
    name = data.get("name", "").strip()
    fy = str(data.get("financial_year", "")).strip()

    if not code or not name:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Scheme code and name required"}
        )

    if not fy:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Financial year association is required"}
        )

    fy_doc = db.financial_years.find_one({"year": fy})
    if not fy_doc:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": f"Invalid financial year '{fy}'. Year not recognized."}
        )

    doc = {
        "code": code,
        "name": name,
        "financial_year": fy,
        "department_code": data.get("department_code", "INFRA"),
        "department_name": data.get("department_name", "Road Transport & Infrastructure"),
        "description": data.get("description", ""),
        "target_budget": float(data.get("target_budget", 1000000000.0)),
        "created_at": datetime.now(timezone.utc)
    }
    db.schemes.update_one({"code": code, "financial_year": fy}, {"$set": doc}, upsert=True)

    realtime_manager.trigger_broadcast("SCHEME_CREATED", {
        "code": code,
        "name": name,
        "financial_year": fy,
        "target_budget": doc["target_budget"]
    })
    realtime_manager.trigger_broadcast("DATA_MUTATED", {
        "entity": "schemes",
        "action": "CREATE",
        "code": code
    })

    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="SCHEME_CREATED",
            actor=current_user,
            target_id=code,
            target_type="SCHEME",
            amount=doc["target_budget"],
            action="CREATE_SCHEME",
            status="SUCCESS",
            details=f"Created national scheme '{name}' (Code: {code}) with target ceiling {doc['target_budget']}",
            financial_year=fy,
            extra_data={"department_code": doc.get("department_code"), "department_name": doc.get("department_name")}
        )
    except Exception:
        pass

    return {"success": True, "message": "Scheme created successfully", "scheme": serialize_doc(doc)}

# --- Central Budget Allocation & Blockchain Dispatch ---
@router.post("/budget/allocate", status_code=status.HTTP_201_CREATED)
async def allocate_budget(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    fy = str(data.get("financial_year", "")).strip()
    department = str(data.get("department", "")).strip()
    scheme_name = str(data.get("scheme_name", "")).strip()
    amount = float(data.get("amount", 0))

    if not fy:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Financial year is required for budget allocation"}
        )

    fy_doc = db.financial_years.find_one({"year": fy})
    if not fy_doc:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": f"Invalid financial year '{fy}'. Cycle not recognized."}
        )

    if amount <= 0:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Allocation amount must be greater than zero"}
        )

    if not scheme_name:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Scheme name is required for budget allocation"}
        )

    # Idempotency Protection: Check header or request body
    idempotency_key = request.headers.get("X-Idempotency-Key") or data.get("idempotency_key")
    if idempotency_key:
        existing_alloc = db.budget_allocations.find_one({"idempotency_key": idempotency_key})
        if existing_alloc:
            return {
                "success": True,
                "message": f"Duplicate request acknowledged: budget allocation {existing_alloc.get('allocation_id')} already processed.",
                "allocation": serialize_doc(existing_alloc),
                "is_duplicate": True
            }

    # 1. Scheme lookup & validation
    clean_scheme = scheme_name.strip()
    scheme = db.schemes.find_one({
        "$or": [
            {"name": clean_scheme},
            {"name": {"$regex": f"^{re.escape(clean_scheme)}$", "$options": "i"}},
            {"code": clean_scheme.upper()}
        ]
    })

    if not scheme:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "success": False,
                "message": f"Government Scheme '{scheme_name}' not found. Please select an active registered scheme."
            }
        )

    canonical_scheme_name = scheme.get("name", scheme_name)
    scheme_target = float(scheme.get("target_budget") or scheme.get("allocated_budget") or 0.0)

    # Helper for Indian currency formatting
    def fmt_inr(val):
        if val >= 10000000:
            return f"₹{val/10000000:.2f} Cr"
        elif val >= 100000:
            return f"₹{val/100000:.2f} Lakh"
        else:
            return f"₹{val:,.2f}"

    # 2. Strict Scheme Ceiling Enforcement within this financial year
    existing_scheme_allocs = list(db.budget_allocations.find({
        "financial_year": fy,
        "$or": [
            {"scheme_name": canonical_scheme_name},
            {"scheme_name": clean_scheme},
            {"scheme_name": {"$regex": f"^{re.escape(canonical_scheme_name.strip())}$", "$options": "i"}}
        ]
    }))
    already_allocated_to_scheme = sum(float(a.get("amount", 0.0)) for a in existing_scheme_allocs)
    remaining_scheme_ceiling = scheme_target - already_allocated_to_scheme

    if amount > remaining_scheme_ceiling:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "success": False,
                "message": (
                    f"Requested allocation of {fmt_inr(amount)} exceeds the remaining sanctioned ceiling "
                    f"({fmt_inr(max(0.0, remaining_scheme_ceiling))}) for scheme '{canonical_scheme_name}' in FY {fy}. "
                    f"Total scheme target ceiling is {fmt_inr(scheme_target)} with {fmt_inr(already_allocated_to_scheme)} already sanctioned."
                )
            }
        )

    # 3. Financial Year Ceiling Enforcement
    fy_total = float(fy_doc.get("total_budget", 0.0))
    if fy_total > 0:
        fy_allocs = list(db.budget_allocations.find({"financial_year": fy}))
        fy_already_allocated = sum(float(a.get("amount", 0.0)) for a in fy_allocs)
        fy_remaining = fy_total - fy_already_allocated
        if amount > fy_remaining:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={
                    "success": False,
                        "message": (
                            f"Requested allocation amount ({fmt_inr(amount)}) exceeds remaining Union Budget for FY {fy} "
                            f"({fmt_inr(max(0.0, fy_remaining))} available out of {fmt_inr(fy_total)} total ceiling)."
                        )
                    }
                )

    # Use canonical scheme name and official parent department
    scheme_dept = scheme.get("department_name") or department or "General Public Works"
    scheme_name = canonical_scheme_name
    department = scheme_dept

    alloc_id = generate_allocation_id(fy)

    # Budget creation and planning is managed off-chain via MongoDB
    tx_hash = None
    block_num = None

    # Record in MongoDB
    alloc_doc = {
        "allocation_id": alloc_id,
        "idempotency_key": idempotency_key,
        "financial_year": fy,
        "department": department,
        "scheme_name": scheme_name,
        "amount": amount,
        "disbursed_amount": 0.0,
        "status": "SANCTIONED",
        "blockchain_tx_hash": tx_hash,
        "blockchain_block": block_num,
        "allocated_by": current_user["name"],
        "created_at": datetime.now(timezone.utc)
    }
    db.budget_allocations.insert_one(alloc_doc)



    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="BUDGET_ALLOCATION_SANCTIONED",
            actor=current_user,
            target_id=alloc_id,
            target_type="BUDGET_ALLOCATION",
            amount=amount,
            action="SANCTION_BUDGET",
            status="SUCCESS",
            details=f"Sanctioned {amount} for scheme '{scheme_name}' under department '{department}'",
            blockchain_tx_hash=tx_hash,
            blockchain_block=block_num,
            financial_year=fy
        )
    except Exception:
        pass


    # Log to global blockchain transactions collection
    if tx_hash:
        from_wallet = bcs.get_entity_wallet("ADMIN")
        to_wallet = bcs.get_entity_wallet("FINANCE")
        db.blockchain_transactions.insert_one({
            "tx_hash": tx_hash,
            "block_number": block_num,
            "operation_type": "CENTRAL_BUDGET_ALLOCATION",
            "entity_id": alloc_id,
            "from_address": from_wallet,
            "to_address": to_wallet,
            "from_entity": "Central Secretariat (Cabinet Planning)",
            "to_entity": "Ministry of Finance (Public Fund Authority)",
            "transfer_tier": "CENTRAL_TO_FINANCE",
            "flow_stage": "1. Central Sanction -> Finance Dept",
            "amount": amount,
            "details": f"Budget Sanctioned for {scheme_name} ({department}) -> Forwarded to Ministry of Finance",
            "timestamp": datetime.now(timezone.utc)
        })

    realtime_manager.trigger_broadcast("BUDGET_ALLOCATED", {
        "allocation_id": alloc_id,
        "financial_year": fy,
        "department": department,
        "scheme_name": scheme_name,
        "amount": amount,
        "blockchain_tx_hash": tx_hash
    })
    realtime_manager.trigger_broadcast("DATA_MUTATED", {
        "entity": "budget_allocations",
        "action": "ALLOCATE_BUDGET",
        "allocation_id": alloc_id
    })

    return {
        "success": True,
        "message": f"Central budget allocation {alloc_id} sanctioned and recorded successfully",
        "allocation_id": alloc_id,
        "blockchain": None,
        "budget": serialize_doc(alloc_doc)
    }

@router.get("/allocations")
async def get_allocations(
    fy: Optional[str] = Query(None),
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    query = {}
    if fy and fy != "ALL":
        query["financial_year"] = fy
    allocations = list(db.budget_allocations.find(query).sort("created_at", -1))
    return {"success": True, "allocations": serialize_doc(allocations)}

# --- Send to Finance ---
@router.post("/budget/send-to-finance")
async def send_to_finance(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    alloc_id = data.get("allocation_id")
    if not alloc_id:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Allocation ID is required"}
        )

    alloc = db.budget_allocations.find_one({"allocation_id": alloc_id})
    if not alloc:
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"success": False, "message": "Allocation not found"}
        )

    db.budget_allocations.update_one(
        {"allocation_id": alloc_id},
        {"$set": {
            "status": "SENT_TO_FINANCE",
            "sent_to_finance_at": datetime.now(timezone.utc),
            "forwarding_notes": data.get("notes", "Sanctioned for Public Finance Disbursal")
        }}
    )

    db.notifications.insert_one({
        "recipient_role": "FINANCE",
        "title": "New Budget Allocation Received",
        "amount": alloc.get("amount"),
        "message": f"Central Allocation {alloc_id} for '{alloc.get('scheme_name')}' ({format_denomination(alloc.get('amount'))}) forwarded for State Treasury transfer.",
        "link": f"/finance/transfers?allocation_id={alloc_id}",
        "read": False,
        "created_at": datetime.now(timezone.utc)
    })

    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="BUDGET_FORWARDED_TO_FINANCE",
            actor=current_user,
            target_id=alloc_id,
            target_type="BUDGET_ALLOCATION",
            amount=alloc.get("amount", 0.0),
            action="FORWARD_TO_FINANCE",
            status="SUCCESS",
            details=f"Forwarded allocation {alloc_id} ({alloc.get('scheme_name')}) to Ministry of Finance",
            financial_year=alloc.get("financial_year"),
            extra_data={"scheme_name": alloc.get("scheme_name"), "department": alloc.get("department")}
        )
    except Exception:
        pass

    return {"success": True, "message": f"Allocation {alloc_id} forwarded to Finance Department successfully."}

# --- User & Role Management ---
@router.get("/users")
async def get_users(
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    users = list(db.users.find().sort("created_at", -1))
    return {"success": True, "users": serialize_doc(users)}

@router.post("/users", status_code=status.HTTP_201_CREATED)
async def create_user_by_admin(
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    """
    Super Admin account provisioning.
    Securely hashes password with bcrypt.
    """
    try:
        data = await request.json()
    except Exception:
        data = {}

    email = data.get("email", "").strip().lower()
    password = data.get("password", "")
    name = data.get("name", "").strip()
    role = data.get("role", "CONTRACTOR").strip().upper()

    if not email or not password or not name:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Email, password, and full name are required."}
        )

    if len(password) < 6:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Password must be at least 6 characters."}
        )

    if db.users.find_one({"email": email}):
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "A user with this email already exists."}
        )

    from auth_middleware import hash_password
    now = datetime.now(timezone.utc)
    new_user = {
        "email": email,
        "password": hash_password(password),
        "name": name,
        "role": role,
        "department": data.get("department", "Central Secretariat"),
        "is_active": True,
        "created_at": now
    }

    res = db.users.insert_one(new_user)
    new_id = str(res.inserted_id)

    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="ADMIN_USER_PROVISIONED",
            actor=current_user,
            target_id=new_id,
            target_type="USER_ACCOUNT",
            action="PROVISION_USER",
            status="SUCCESS",
            details=f"Super Admin provisioned user '{name}' with role '{role}' ({email})",
            extra_data={"role": role, "email": email}
        )
    except Exception:
        pass

    user_data = serialize_doc(new_user)
    user_data["user_id"] = new_id
    if "password" in user_data:
        del user_data["password"]

    return {
        "success": True,
        "message": f"User '{name}' provisioned successfully with role {role}.",
        "user": user_data
    }

@router.put("/users/{user_id}/role")
async def update_user_role(
    user_id: str,
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    new_role = data.get("role", "").upper()
    if not new_role:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={"success": False, "message": "Role is required"}
        )

    user = db.users.find_one({"_id": ObjectId(user_id)}) if ObjectId.is_valid(user_id) else None
    old_role = user.get("role") if user else None

    db.users.update_one(
        {"_id": ObjectId(user_id)},
        {"$set": {"role": new_role, "updated_at": datetime.now(timezone.utc)}}
    )

    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="USER_ROLE_UPDATED",
            actor=current_user,
            target_id=user_id,
            target_type="USER_ACCOUNT",
            action="UPDATE_ROLE",
            status="SUCCESS",
            details=f"Changed user role from '{old_role}' to '{new_role}'",
            extra_data={"old_role": old_role, "new_role": new_role, "target_user": user.get("name") if user else user_id}
        )
    except Exception:
        pass

    return {"success": True, "message": f"User role updated to {new_role}"}

@router.put("/users/{user_id}/status")
async def toggle_user_status(
    user_id: str,
    request: Request,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN"]))
):
    try:
        data = await request.json()
    except Exception:
        data = {}

    is_active = data.get("is_active", True)
    db.users.update_one(
        {"_id": ObjectId(user_id)},
        {"$set": {"is_active": is_active, "updated_at": datetime.now(timezone.utc)}}
    )

    try:
        from audit_service import log_audit_event
        log_audit_event(
            event_type="USER_STATUS_UPDATED",
            actor=current_user,
            target_id=user_id,
            target_type="USER_ACCOUNT",
            action="UPDATE_STATUS",
            status="SUCCESS",
            details=f"User status set to {'Active' if is_active else 'Suspended'}",
            extra_data={"is_active": is_active}
        )
    except Exception:
        pass

    return {"success": True, "message": f"User status updated to {'Active' if is_active else 'Suspended'}"}

# --- Blockchain Explorer ---
@router.get("/blockchain-explorer")
async def admin_blockchain_explorer(
    summary_only: bool = False,
    current_user: dict = Depends(require_roles(["SUPER_ADMIN", "FINANCE", "STATE", "DISTRICT"]))
):
    connected = bcs.is_blockchain_connected()
    account = bcs.get_account()
    contract = bcs.get_contract()
    default_cid = bcs.contract_chain_id or (11155111 if bcs.is_cloud_render else 1337)
    chain_id = None
    if connected:
        try:
            chain_id = bcs.get_cached_chain_id() or bcs.w3.eth.chain_id
        except Exception:
            chain_id = default_cid
    else:
        chain_id = int(os.getenv("CHAIN_ID")) if os.getenv("CHAIN_ID") else default_cid

    tx_count = db.blockchain_transactions.count_documents({})
    txs = [] if summary_only else list(db.blockchain_transactions.find().sort("timestamp", -1).limit(200))
    return {
        "success": True,
        "total_count": tx_count,
        "status": {
            "connected": connected,
            "rpc_url": bcs.mask_rpc_url(bcs.RPC_URL) if bcs.RPC_URL else "NOT_CONFIGURED",
            "chain_id": chain_id,
            "wallet_address": account.address if account else None,
            "contract_address": bcs.contract_address,
            "contract_deployed": contract is not None
        },
        "transactions": serialize_doc(txs)
    }
