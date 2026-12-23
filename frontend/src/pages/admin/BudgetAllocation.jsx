import React, { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Coins, Plus, Send, ShieldCheck, ArrowRight, Calendar, Filter, TrendingUp, Layers, AlertCircle, CheckCircle2 } from 'lucide-react';
import API from '../../services/api';
import { formatCurrency } from '../../services/blockchain';
import BlockchainBadge from '../../components/BlockchainBadge';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import FundAmountInput from '../../components/FundAmountInput';
import { useRealtimeSync, useRealtime } from '../../context/RealtimeContext';
import { useFinancialYear } from '../../context/FinancialYearContext';

const BudgetAllocation = ({ initialAllocations, initialDepartments, initialSchemes, initialFinancialYears } = {}) => {
  const { selectedFY, setSelectedFY } = useFinancialYear();
  const { triggerManualSync } = useRealtime();
  const [allocations, setAllocations] = useState(initialAllocations || []);
  const [financialYears, setFinancialYears] = useState(initialFinancialYears || []);
  const [departments, setDepartments] = useState(initialDepartments || []);
  const [schemes, setSchemes] = useState(initialSchemes || []);
  const [loading, setLoading] = useState(!(initialAllocations && initialAllocations.length > 0));
  const [submitting, setSubmitting] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [modalError, setModalError] = useState('');

  const isInitialMount = useRef(true);

  const [formData, setFormData] = useState({
    financial_year: selectedFY || '2026-27',
    department: '',
    scheme_name: '',
    amount: 10000000
  });

  const loadData = async (fyFilter = selectedFY, showSpinner = false) => {
    if (showSpinner) setLoading(true);
    const query = fyFilter && fyFilter !== 'ALL' ? `?fy=${fyFilter}` : '';

    try {
      const [allocRes, fyRes, deptRes, scRes] = await Promise.allSettled([
        API.get(`/admin/allocations${query}`),
        API.get('/admin/financial-years'),
        API.get(`/admin/departments${query}`),
        API.get(`/admin/schemes${query}`)
      ]);

      if (allocRes.status === 'fulfilled' && allocRes.value?.success) {
        setAllocations(allocRes.value.allocations || []);
      }
      if (fyRes.status === 'fulfilled' && fyRes.value?.success && fyRes.value.financial_years?.length > 0) {
        setFinancialYears(fyRes.value.financial_years);
        const activeYear = fyRes.value.financial_years.find(f => f.status === 'ACTIVE')?.year || fyRes.value.financial_years[0].year;
        setFormData((prev) => ({
          ...prev,
          financial_year: selectedFY && selectedFY !== 'ALL' ? selectedFY : (prev.financial_year || activeYear)
        }));
      }
      if (deptRes.status === 'fulfilled' && deptRes.value?.success) {
        setDepartments(deptRes.value.departments || []);
      }
      if (scRes.status === 'fulfilled' && scRes.value?.success && scRes.value.schemes?.length > 0) {
        setSchemes(scRes.value.schemes);
        setFormData((prev) => {
          const match = scRes.value.schemes.find(s => s.name === prev.scheme_name) || scRes.value.schemes[0];
          const rem = match ? Math.max(0, (match.target_budget || 0) - (match.allocated_amount || 0)) : 0;
          return {
            ...prev,
            scheme_name: match.name,
            department: match.department_name || prev.department || 'Education',
            amount: rem > 0 ? Math.min(prev.amount || 10000000, rem) : 0
          };
        });
      }
    } catch (err) {
      console.error('Error loading budget allocation telemetry:', err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    if (isInitialMount.current && initialAllocations && initialAllocations.length > 0) {
      isInitialMount.current = false;
      setLoading(false);
      return;
    }
    isInitialMount.current = false;
    loadData(selectedFY, true);
    setFormData((prev) => ({
      ...prev,
      financial_year: selectedFY && selectedFY !== 'ALL' ? selectedFY : prev.financial_year
    }));
  }, [selectedFY]);

  useRealtimeSync(() => loadData(selectedFY, false), { interval: 18000 });

  const handleAllocate = async (e) => {
    e.preventDefault();
    setModalError('');
    if (formData.amount <= 0) {
      setModalError('Allocation amount must be a positive number.');
      return;
    }
    if (isExceedingSchemeCeiling) {
      setModalError(`Cannot Allocate: Amount exceeds remaining scheme budget of ${formatCurrency(schemeRemainingCeiling)}.`);
      return;
    }

    setSubmitting(true);
    const idempotencyKey = `IDEM-ALLOC-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
    try {
      const res = await API.post('/admin/budget/allocate', {
        ...formData,
        idempotency_key: idempotencyKey
      });
      if (res.success) {
        setShowModal(false);
        loadData(selectedFY);
        if (typeof triggerManualSync === 'function') {
          triggerManualSync({ type: 'BUDGET_ALLOCATED', allocation_id: res.allocation_id });
        }
      } else {
        setModalError(res.message || 'Allocation failed');
      }
    } catch (err) {
      setModalError(err.message || 'Allocation failed. Please verify budget ceiling.');
    } finally {
      setSubmitting(false);
    }
  };

  const openAllocateModal = () => {
    setModalError('');
    const defaultFY = selectedFY !== 'ALL' ? selectedFY : (financialYears.find(f => f.status === 'ACTIVE')?.year || '2026-27');
    const defaultScheme = schemes.find(s => s.name === formData.scheme_name) || schemes[0];
    const rem = defaultScheme ? Math.max(0, (defaultScheme.target_budget || 0) - (defaultScheme.allocated_amount || 0)) : 0;

    setFormData((prev) => ({
      ...prev,
      financial_year: defaultFY,
      scheme_name: defaultScheme ? defaultScheme.name : prev.scheme_name,
      department: defaultScheme?.department_name || prev.department,
      amount: rem > 0 ? Math.min(10000000, rem) : 0
    }));
    setShowModal(true);
  };

  // Selected FY metadata
  const currentFYDoc = selectedFY !== 'ALL' ? financialYears.find(f => f.year === selectedFY) : null;
  const activeFYDoc = financialYears.find(f => f.status === 'ACTIVE');

  const totalSanctionedInView = currentFYDoc
    ? (currentFYDoc.total_budget || 0)
    : financialYears.reduce((acc, f) => acc + (f.total_budget || 0), 0);

  const totalAllocatedInView = allocations.reduce((acc, a) => acc + (a.amount || 0), 0);
  const remainingCeilingInView = currentFYDoc
    ? Math.max(0, currentFYDoc.total_budget - totalAllocatedInView)
    : Math.max(0, totalSanctionedInView - totalAllocatedInView);

  // Active selected scheme for modal & ceiling constraints
  const selectedSchemeObj = schemes.find(s => s.name === formData.scheme_name) || schemes[0];
  const schemeTargetCeiling = selectedSchemeObj ? (selectedSchemeObj.target_budget || selectedSchemeObj.allocated_budget || 0) : 0;
  const schemeAllocatedAmount = selectedSchemeObj?.allocated_amount != null
    ? selectedSchemeObj.allocated_amount
    : allocations.filter(a => a.scheme_name === selectedSchemeObj?.name).reduce((sum, a) => sum + (a.amount || 0), 0);
  const schemeRemainingCeiling = Math.max(0, schemeTargetCeiling - schemeAllocatedAmount);

  // Selected FY for modal ceiling check
  const formFYDoc = financialYears.find(f => f.year === formData.financial_year);
  const formFYTotal = formFYDoc?.total_budget || 0;
  const formFYAllocated = allocations.filter(a => a.financial_year === formData.financial_year).reduce((sum, a) => sum + (a.amount || 0), 0);
  const formFYRemaining = Math.max(0, formFYTotal - formFYAllocated);

  const isExceedingSchemeCeiling = formData.amount > schemeRemainingCeiling;
  const isExceedingFYCeiling = formFYTotal > 0 && formData.amount > formFYRemaining;
  const percentAllocated = schemeTargetCeiling > 0 ? Math.min(100, Math.round((schemeAllocatedAmount / schemeTargetCeiling) * 100)) : 0;

  const columns = [
    {
      header: 'Allocation ID',
      accessor: 'allocation_id',
      render: (r) => <strong style={{ color: 'var(--color-primary)', fontFamily: 'monospace' }}>{r.allocation_id}</strong>
    },
    {
      header: 'Financial Year',
      accessor: 'financial_year',
      render: (r) => (
        <span className="badge badge-info" style={{ fontWeight: '700' }}>
          FY {r.financial_year}
        </span>
      )
    },
    { header: 'Department', accessor: 'department' },
    { header: 'Scheme Title', accessor: 'scheme_name' },
    {
      header: 'Allocated Amount',
      accessor: 'amount',
      render: (r) => <span style={{ fontWeight: '700', color: 'var(--color-success)' }}>{formatCurrency(r.amount)}</span>
    },
    {
      header: 'Funds Sent',
      accessor: 'disbursed_amount',
      render: (r) => formatCurrency(r.disbursed_amount || 0)
    },
    {
      header: 'Status',
      accessor: 'status',
      render: (r) => (
        <span className={`badge ${r.status === 'FULLY_DISBURSED' ? 'badge-success' : 'badge-info'}`}>
          {r.status?.replace(/_/g, ' ')}
        </span>
      )
    },
    {
      header: 'Payment Reference',
      accessor: 'blockchain_tx_hash',
      render: (r) => <BlockchainBadge txHash={r.blockchain_tx_hash} blockNumber={r.blockchain_block} />
    }
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <Coins size={24} color="var(--color-primary)" />
            <span>Central Fund Allocation</span>
          </h1>
          <p className="page-subtitle">
            Allocate central government budget funds across national scheme programs with multi-year cycle tracking.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button className="btn btn-primary" onClick={openAllocateModal}>
            <Plus size={15} />
            <span>Allocate Funds</span>
          </button>
          <Link to="/admin/send-to-finance" className="btn btn-secondary">
            <Send size={15} />
            <span>Send to Finance Department</span>
          </Link>
        </div>
      </div>

      {/* Financial Year Cycle Summary Banner */}
      <div style={{
        background: '#FFFFFF',
        border: '1px solid var(--border-color)',
        borderRadius: 'var(--radius-md)',
        padding: '16px 20px',
        marginBottom: '20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '16px'
      }}>
        {/* FY Filter Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '12px', fontWeight: '700', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
            <Calendar size={14} />
            <span>FILTER BY FY:</span>
          </span>

          <button
            type="button"
            className={`btn btn-sm ${selectedFY === 'ALL' ? 'btn-primary' : 'btn-secondary'}`}
            style={{ fontSize: '11px', padding: '4px 10px' }}
            onClick={() => setSelectedFY('ALL')}
          >
            All Cycles ({financialYears.length})
          </button>

          {financialYears.map((fy) => {
            const isSelected = selectedFY === fy.year;
            return (
              <button
                key={fy.year}
                type="button"
                className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                style={{ fontSize: '11px', padding: '4px 10px' }}
                onClick={() => setSelectedFY(fy.year)}
              >
                <span>FY {fy.year}</span>
                {fy.status === 'ACTIVE' && <span style={{ fontSize: '9px', marginLeft: '4px', opacity: 0.8 }}>(Active)</span>}
              </button>
            );
          })}
        </div>

        {/* Selected FY Financial Metrics Quick Summary */}
        <div style={{ display: 'flex', gap: '20px', fontSize: '12px' }}>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Approved Budget: </span>
            <strong style={{ color: 'var(--text-main)' }}>{formatCurrency(totalSanctionedInView)}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Allocated: </span>
            <strong style={{ color: 'var(--color-success)' }}>{formatCurrency(totalAllocatedInView)}</strong>
          </div>
          <div>
            <span style={{ color: 'var(--text-muted)' }}>Remaining: </span>
            <strong style={{ color: 'var(--color-info)' }}>{formatCurrency(remainingCeilingInView)}</strong>
          </div>
        </div>
      </div>

      <div className="card">
        <DataTable
          columns={columns}
          data={allocations}
          searchKey="scheme_name"
          searchPlaceholder={`Search ${selectedFY !== 'ALL' ? `FY ${selectedFY}` : 'all'} allocations...`}
        />
      </div>

      <Modal title="Allocate Central Funds" isOpen={showModal} onClose={() => setShowModal(false)}>
        <form onSubmit={handleAllocate}>
          {modalError && (
            <div style={{
              padding: '10px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--color-danger-bg)',
              border: '1px solid var(--color-danger-border)',
              color: 'var(--color-danger)',
              fontSize: '13px',
              fontWeight: '600',
              marginBottom: '16px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}>
              <span>{modalError}</span>
            </div>
          )}
          <div className="form-group">
            <label className="form-label">Financial Year</label>
            <select
              className="form-control form-select"
              value={formData.financial_year}
              onChange={(e) => setFormData({ ...formData, financial_year: e.target.value })}
            >
              {financialYears.length > 0 ? (
                financialYears.map((fy) => (
                  <option key={fy.year} value={fy.year}>
                    FY {fy.year} ({fy.title || 'Central Budget'} — Budget: {formatCurrency(fy.total_budget)}) {fy.status === 'ACTIVE' ? '(ACTIVE)' : ''}
                  </option>
                ))
              ) : (
                <option value="2026-27">FY 2026-27 (Active Central Budget)</option>
              )}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Ministry / Department</label>
            <select
              className="form-control form-select"
              value={formData.department}
              onChange={(e) => setFormData({ ...formData, department: e.target.value })}
            >
              {departments.map((d) => (
                <option key={d.code} value={d.name}>{d.name}</option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Government Scheme</label>
            <select
              className="form-control form-select"
              value={formData.scheme_name}
              onChange={(e) => {
                const selName = e.target.value;
                const found = schemes.find(s => s.name === selName);
                const rem = found ? Math.max(0, (found.target_budget || 0) - (found.allocated_amount || 0)) : 0;
                setFormData(prev => ({
                  ...prev,
                  scheme_name: selName,
                  department: found?.department_name || prev.department,
                  amount: rem > 0 && prev.amount > rem ? rem : prev.amount
                }));
              }}
            >
              {schemes.map((s) => {
                const rem = Math.max(0, (s.target_budget || s.allocated_budget || 0) - (s.allocated_amount || 0));
                return (
                  <option key={s.code} value={s.name}>
                    {s.code} — {s.name} (Budget: {formatCurrency(s.target_budget || s.allocated_budget || 0)} | Available: {formatCurrency(rem)})
                  </option>
                );
              })}
            </select>
          </div>

          {/* Scheme Allocation Live Information Card */}
          {selectedSchemeObj && (
            <div style={{
              marginBottom: '16px',
              padding: '12px 14px',
              borderRadius: 'var(--radius-sm)',
              backgroundColor: 'var(--bg-subtle)',
              border: `1px solid ${schemeRemainingCeiling <= 0 ? 'var(--color-danger-border)' : 'var(--border-color)'}`
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span className="badge badge-info" style={{ fontWeight: '700' }}>{selectedSchemeObj.code}</span>
                  <strong style={{ fontSize: '13px', color: 'var(--text-main)' }}>{selectedSchemeObj.name}</strong>
                </div>
                <span className={`badge ${schemeRemainingCeiling > 0 ? 'badge-success' : 'badge-danger'}`} style={{ fontWeight: '700' }}>
                  {schemeRemainingCeiling > 0 ? `${percentAllocated}% Allocated` : '100% Fully Allocated'}
                </span>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px', fontSize: '12px' }}>
                <div style={{ padding: '6px 8px', backgroundColor: 'var(--bg-surface)', borderRadius: '4px' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '10px' }}>Total Scheme Budget</span>
                  <strong style={{ color: 'var(--text-main)', fontSize: '12px' }}>{formatCurrency(schemeTargetCeiling)}</strong>
                </div>
                <div style={{ padding: '6px 8px', backgroundColor: 'var(--bg-surface)', borderRadius: '4px' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '10px' }}>Already Allocated</span>
                  <strong style={{ color: 'var(--color-warning)', fontSize: '12px' }}>{formatCurrency(schemeAllocatedAmount)}</strong>
                </div>
                <div style={{ padding: '6px 8px', backgroundColor: 'var(--bg-surface)', borderRadius: '4px' }}>
                  <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '10px' }}>Remaining Available</span>
                  <strong style={{ color: schemeRemainingCeiling > 0 ? 'var(--color-success)' : 'var(--color-danger)', fontSize: '12px' }}>
                    {formatCurrency(schemeRemainingCeiling)}
                  </strong>
                </div>
              </div>

              {schemeRemainingCeiling <= 0 && (
                <div style={{ marginTop: '8px', color: 'var(--color-danger)', fontSize: '11px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <AlertCircle size={13} />
                  <span>Budget Reached: This scheme has received its full approved budget ({formatCurrency(schemeTargetCeiling)}). No further funds can be allocated.</span>
                </div>
              )}
            </div>
          )}

          <FundAmountInput
            label="Scheme Fund Allocation Amount"
            value={formData.amount}
            onChange={(val) => setFormData({ ...formData, amount: val })}
            max={schemeRemainingCeiling}
            maxLabel="Scheme Budget"
            required={true}
            disabled={schemeRemainingCeiling <= 0}
            helperText={`Specify allocation within the remaining scheme budget of ${formatCurrency(schemeRemainingCeiling)}.`}
          />

          {isExceedingSchemeCeiling && (
            <div style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-xs)',
              backgroundColor: 'var(--color-danger-bg)',
              border: '1px solid var(--color-danger-border)',
              color: 'var(--color-danger)',
              fontSize: '12px',
              fontWeight: '700',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              <AlertCircle size={14} />
              <span>Cannot Allocate: The entered amount ({formatCurrency(formData.amount)}) exceeds the scheme's remaining budget of {formatCurrency(schemeRemainingCeiling)}.</span>
            </div>
          )}

          {isExceedingFYCeiling && !isExceedingSchemeCeiling && (
            <div style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-xs)',
              backgroundColor: 'var(--color-danger-bg)',
              border: '1px solid var(--color-danger-border)',
              color: 'var(--color-danger)',
              fontSize: '12px',
              fontWeight: '700',
              marginBottom: '12px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}>
              <AlertCircle size={14} />
              <span>Exceeds FY Budget: Allocation exceeds the remaining budget for FY {formData.financial_year} ({formatCurrency(formFYRemaining)}).</span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '24px' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={submitting || formData.amount <= 0 || isExceedingSchemeCeiling || isExceedingFYCeiling || schemeRemainingCeiling <= 0}
            >
              <ShieldCheck size={15} />
              <span>{submitting ? 'Allocating Funds...' : 'Confirm & Allocate Funds'}</span>
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default BudgetAllocation;
