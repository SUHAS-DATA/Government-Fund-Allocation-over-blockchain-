import React, { useState, useEffect } from 'react';
import { FileCheck2, RefreshCw, Copy, Check } from 'lucide-react';
import API from '../../services/api';
import DataTable from '../../components/DataTable';

const verdictBadgeClass = (verdict) => {
  if (verdict === 'COMPLIANT') return 'badge-success';
  if (verdict === 'MINOR_IRREGULARITY' || verdict === 'UNDER_REVIEW') return 'badge-warning';
  return 'badge-danger';
};

const AdminAuditReports = ({ initialReports } = {}) => {
  const [reports, setReports] = useState(initialReports || []);
  const [loading, setLoading] = useState(!(initialReports && initialReports.length > 0));
  const [copiedHash, setCopiedHash] = useState('');

  const loadReports = async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await API.get('/auditor/audit-reports');
      if (res?.success) {
        setReports(res.reports || []);
      }
    } catch (err) {
      console.error('Failed to load audit reports:', err);
    } finally {
      if (showSpinner) setLoading(false);
    }
  };

  useEffect(() => {
    loadReports(!(initialReports && initialReports.length > 0));
  }, []);

  const handleCopyHash = (hash) => {
    if (!hash) return;
    navigator.clipboard.writeText(hash).then(() => {
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash((prev) => (prev === hash ? '' : prev)), 2000);
    }).catch(() => {});
  };

  const columns = [
    {
      header: 'Audit ID',
      accessor: 'audit_id',
      render: (r) => <strong style={{ color: 'var(--color-primary)', fontFamily: 'monospace' }}>{r.audit_id}</strong>
    },
    {
      header: 'Project',
      accessor: 'project_id',
      render: (r) => (
        <div>
          <div style={{ fontWeight: '600', color: 'var(--text-main)' }}>{r.project_name || r.project_id}</div>
          <code style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{r.project_id}</code>
        </div>
      )
    },
    {
      header: 'Auditor',
      accessor: 'auditor_name',
      render: (r) => (
        <div>
          <div>{r.auditor_name || 'Authorized Auditor'}</div>
          {r.auditor_email && <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{r.auditor_email}</div>}
        </div>
      )
    },
    {
      header: 'Score',
      accessor: 'compliance_score',
      render: (r) => <strong>{r.compliance_score}/100</strong>
    },
    {
      header: 'Verdict',
      accessor: 'verdict',
      render: (r) => (
        <span className={`badge ${verdictBadgeClass(r.verdict)}`}>
          {r.verdict ? r.verdict.replace(/_/g, ' ') : '—'}
        </span>
      )
    },
    {
      header: 'Findings',
      accessor: 'findings',
      render: (r) => <div style={{ fontSize: '12px', maxWidth: '280px', color: 'var(--text-main)' }}>{r.findings || '—'}</div>
    },
    {
      header: 'Tx Hash',
      accessor: 'tx_hash',
      render: (r) =>
        r.tx_hash ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <code style={{ fontSize: '11px' }} title={r.tx_hash}>
              {`${r.tx_hash.slice(0, 12)}...`}
            </code>
            <button
              type="button"
              onClick={() => handleCopyHash(r.tx_hash)}
              title="Copy full Tx Hash"
              style={{
                background: 'transparent',
                border: 'none',
                padding: '2px',
                cursor: 'pointer',
                color: copiedHash === r.tx_hash ? '#16A34A' : 'var(--text-secondary)',
                display: 'inline-flex',
                alignItems: 'center'
              }}
            >
              {copiedHash === r.tx_hash ? <Check size={13} /> : <Copy size={13} />}
            </button>
          </div>
        ) : (
          '—'
        )
    },
    {
      header: 'Date & Time',
      accessor: 'created_at',
      render: (r) => (r.created_at ? new Date(r.created_at).toLocaleString() : '—')
    }
  ];

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">
            <FileCheck2 size={24} color="var(--color-primary)" />
            <span>Auditor Reports & Compliance Findings</span>
          </h1>
          <p className="page-subtitle">
            All independent audit reports and issues submitted by authorized auditors across projects.
          </p>
        </div>

        <button className="btn btn-secondary btn-sm" onClick={() => loadReports(true)} disabled={loading}>
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          <span>Refresh Reports</span>
        </button>
      </div>

      <div className="card">
        {reports.length === 0 && !loading ? (
          <div style={{ textAlign: 'center', padding: '48px 24px', color: 'var(--text-muted)' }}>
            <FileCheck2 size={40} style={{ margin: '0 auto 12px', opacity: 0.4 }} />
            <h3 style={{ fontSize: '16px', color: 'var(--text-main)', marginBottom: '6px' }}>No Auditor Reports Submitted Yet</h3>
            <p style={{ fontSize: '13px', maxWidth: '420px', margin: '0 auto' }}>
              When an authorized Auditor submits a compliance report or flags an issue on a project, it will appear here automatically.
            </p>
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={reports}
            searchKey="project_id"
            searchPlaceholder="Search by project ID, audit ID, or findings..."
          />
        )}
      </div>
    </div>
  );
};

export default AdminAuditReports;
