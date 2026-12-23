import React, { useState, useEffect, useRef } from 'react';
import { FileSpreadsheet, Plus } from 'lucide-react';
import API from '../../services/api';
import { formatCurrency } from '../../services/blockchain';
import DataTable from '../../components/DataTable';
import Modal from '../../components/Modal';
import FundAmountInput from '../../components/FundAmountInput';
import { useFinancialYear } from '../../context/FinancialYearContext';

const Schemes = ({ initialSchemes, initialDepartments } = {}) => {
  const { selectedFY } = useFinancialYear();
  const [schemes, setSchemes] = useState(initialSchemes || []);
  const [departments, setDepartments] = useState(initialDepartments || []);
  const [showModal, setShowModal] = useState(false);
  const isInitialMount = useRef(true);

  const [formData, setFormData] = useState({
    code: '',
    name: '',
    department_code: 'INFRA',
    department_name: 'Road Transport & Infrastructure',
    description: '',
    target_budget: 1000000000
  });

  const loadData = () => {
    API.get(`/admin/schemes?fy=${selectedFY}`).then((res) => { if (res.success) setSchemes(res.schemes || []); });
    API.get(`/admin/departments?fy=${selectedFY}`).then((res) => { if (res.success) setDepartments(res.departments || []); });
  };

  useEffect(() => {
    if (isInitialMount.current && initialSchemes && initialSchemes.length > 0) {
      isInitialMount.current = false;
      return;
    }
    isInitialMount.current = false;
    loadData();
  }, [selectedFY]);

  const handleCreate = async (e) => {
    e.preventDefault();
    try {
      await API.post('/admin/schemes', {
        ...formData,
        financial_year: selectedFY
      });
      setShowModal(false);
      loadData();
    } catch (e) { alert(e.message); }
  };

  const columns = [
    { 
      header: 'Scheme Code', 
      accessor: 'code', 
      render: (r) => <span className="badge badge-info" style={{ fontWeight: '700' }}>{r.code}</span> 
    },
    { 
      header: 'Scheme Name', 
      accessor: 'name', 
      render: (r) => <strong style={{ color: 'var(--text-main)' }}>{r.name}</strong> 
    },
    { 
      header: 'Parent Ministry', 
      accessor: 'department_name' 
    },
    { 
      header: 'Approved Budget', 
      accessor: 'target_budget', 
      render: (r) => <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>{formatCurrency(r.target_budget || r.allocated_budget || 0)}</span> 
    },
    {
      header: 'Allocated to Date',
      accessor: 'allocated_amount',
      render: (r) => <span style={{ fontWeight: '700', color: 'var(--color-warning)' }}>{formatCurrency(r.allocated_amount || 0)}</span>
    },
    {
      header: 'Remaining Budget',
      accessor: 'remaining_budget',
      render: (r) => {
        const rem = r.remaining_budget != null ? r.remaining_budget : ((r.target_budget || 0) - (r.allocated_amount || 0));
        return (
          <span style={{ fontWeight: '700', color: rem > 0 ? 'var(--color-success)' : 'var(--color-danger)' }}>
            {formatCurrency(Math.max(0, rem))}
          </span>
        );
      }
    },
    {
      header: 'Allocation Status',
      accessor: 'status',
      render: (r) => {
        const target = r.target_budget || r.allocated_budget || 1;
        const alloc = r.allocated_amount || 0;
        const pct = Math.min(100, Math.round((alloc / target) * 100));
        const isFull = pct >= 100;
        return (
          <span className={`badge ${isFull ? 'badge-danger' : pct > 0 ? 'badge-info' : 'badge-success'}`}>
            {isFull ? 'Budget Reached' : pct > 0 ? `${pct}% Allocated` : 'Active / Available'}
          </span>
        );
      }
    }
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <FileSpreadsheet size={24} color="var(--color-primary)" />
            <span>Government Schemes</span>
          </h1>
          <p className="page-subtitle">Define national development programs and approved scheme budgets.</p>
        </div>

        <button className="btn btn-primary" onClick={() => setShowModal(true)}>
          <Plus size={15} />
          <span>Add Government Scheme</span>
        </button>
      </div>

      <div className="card">
        <DataTable columns={columns} data={schemes} searchKey="name" searchPlaceholder="Search schemes..." />
      </div>

      <Modal title="Add Government Scheme" isOpen={showModal} onClose={() => setShowModal(false)}>
        <form onSubmit={handleCreate}>
          <div className="form-group">
            <label className="form-label">Scheme Code (e.g. PMGSY, NHIM, JAL-JEEVAN)</label>
            <input
              type="text"
              className="form-control"
              value={formData.code}
              onChange={(e) => setFormData({ ...formData, code: e.target.value.toUpperCase() })}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Scheme Full Title</label>
            <input
              type="text"
              className="form-control"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">Parent Ministry / Department</label>
            <select
              className="form-control form-select"
              value={formData.department_code}
              onChange={(e) => {
                const d = departments.find((dept) => dept.code === e.target.value);
                setFormData({ ...formData, department_code: e.target.value, department_name: d?.name || '' });
              }}
            >
              {departments.map((d) => (
                <option key={d.code} value={d.code}>{d.name} ({d.code})</option>
              ))}
            </select>
          </div>

          <FundAmountInput
            label="Approved Scheme Budget"
            value={formData.target_budget}
            onChange={(val) => setFormData({ ...formData, target_budget: val })}
            required={true}
            helperText="Approved budget in Crores, Lakhs, or Thousands. Ex: 100 (Cr)."
          />

          <div className="form-group">
            <label className="form-label">Scheme Objectives & Description</label>
            <textarea
              className="form-control"
              rows="3"
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
            ></textarea>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '20px' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setShowModal(false)}>Cancel</button>
            <button type="submit" className="btn btn-primary">Save Scheme</button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default Schemes;
