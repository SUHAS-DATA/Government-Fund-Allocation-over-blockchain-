import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderKanban,
  FileCheck2,
  ArrowLeftRight,
  ScrollText,
  LogOut,
  Plus,
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  Copy,
  Check,
} from 'lucide-react';
import API from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import ThemeToggle from '../../components/ThemeToggle';

const VERDICT_OPTIONS = [
  'COMPLIANT',
  'MINOR_IRREGULARITY',
  'MAJOR_IRREGULARITY',
  'FRAUD_DETECTED',
  'UNDER_REVIEW',
];

const formatCurrency = (val) => {
  const num = Number(val || 0);
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2)} L`;
  return `₹${num.toLocaleString('en-IN')}`;
};

const verdictBadgeClass = (verdict) => {
  if (verdict === 'COMPLIANT') return 'badge-success';
  if (verdict === 'MINOR_IRREGULARITY' || verdict === 'UNDER_REVIEW') return 'badge-warning';
  return 'badge-danger';
};

const AuditorDashboard = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copiedHash, setCopiedHash] = useState('');

  const handleCopyHash = (hash) => {
    if (!hash) return;
    navigator.clipboard.writeText(hash).then(() => {
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash((prev) => (prev === hash ? '' : prev)), 2000);
    }).catch(() => {});
  };

  const [metrics, setMetrics] = useState({});
  const [projects, setProjects] = useState([]);
  const [reports, setReports] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [logs, setLogs] = useState([]);
  const [search, setSearch] = useState('');

  // Submit Audit Report modal state
  const [showModal, setShowModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    project_id: '',
    compliance_score: 85,
    verdict: 'COMPLIANT',
    findings: '',
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ovRes, projRes, repRes, txRes, logRes] = await Promise.all([
        API.get('/auditor/overview'),
        API.get('/auditor/projects'),
        API.get('/auditor/audit-reports'),
        API.get('/auditor/transactions'),
        API.get('/auditor/audit-logs'),
      ]);
      if (ovRes?.success) setMetrics(ovRes.metrics || {});
      if (projRes?.success) setProjects(projRes.projects || []);
      if (repRes?.success) setReports(repRes.reports || []);
      if (txRes?.success) setTransactions(txRes.transactions || []);
      if (logRes?.success) setLogs(logRes.logs || []);
    } catch (err) {
      setError(err?.message || 'Failed to load auditor data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openReportModal = (projectId = '') => {
    setForm({
      project_id: projectId || (projects[0]?.project_id || ''),
      compliance_score: 85,
      verdict: 'COMPLIANT',
      findings: '',
    });
    setShowModal(true);
  };

  const handleSubmitReport = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const res = await API.post('/auditor/audit-reports', {
        project_id: form.project_id.trim(),
        compliance_score: Number(form.compliance_score),
        verdict: form.verdict,
        findings: form.findings.trim(),
      });
      if (res?.success) {
        const tx = res.report?.tx_hash ? ` (tx: ${res.report.tx_hash.slice(0, 12)}...)` : '';
        setNotice(`Audit report ${res.report?.audit_id} submitted successfully${tx}.`);
        setShowModal(false);
        await loadData();
        setActiveTab('reports');
      }
    } catch (err) {
      setError(err?.message || 'Failed to submit audit report.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/auditor');
  };

  const filteredProjects = projects.filter((p) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      String(p.project_id || '').toLowerCase().includes(q) ||
      String(p.name || p.title || '').toLowerCase().includes(q) ||
      String(p.state_name || '').toLowerCase().includes(q) ||
      String(p.district_name || '').toLowerCase().includes(q)
    );
  });

  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'projects', label: 'Projects', icon: FolderKanban },
    { id: 'reports', label: 'Audit Reports', icon: FileCheck2 },
    { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
    { id: 'logs', label: 'Audit Logs', icon: ScrollText },
  ];

  return (
    <div style={{ maxWidth: '1240px', margin: '0 auto', padding: '24px 20px' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '20px',
          paddingBottom: '16px',
          borderBottom: '1px solid var(--border-color)',
        }}
      >
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <ShieldCheck size={24} color="#7C3AED" />
            <span>Auditor Oversight Portal</span>
          </h1>
          <p className="page-subtitle" style={{ margin: '4px 0 0 0' }}>
            {user?.name || 'Authorized Auditor'} &bull; Read-only inspection &amp; on-chain forensic reporting
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => openReportModal()}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#7C3AED', borderColor: '#7C3AED' }}
          >
            <Plus size={15} /> Submit Audit Report
          </button>
          <button
            className="btn btn-sm"
            onClick={loadData}
            disabled={loading}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <RefreshCw size={14} /> Refresh
          </button>
          <ThemeToggle showLabel={false} />
          <button
            className="btn btn-sm btn-danger"
            onClick={handleLogout}
            style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
          >
            <LogOut size={14} /> Logout
          </button>
        </div>
      </div>

      {/* Feedback banners */}
      {notice && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 14px',
            background: 'rgba(16, 185, 129, 0.12)',
            border: '1px solid rgba(16, 185, 129, 0.35)',
            borderRadius: 'var(--radius-sm)',
            color: '#10B981',
            fontSize: '13px',
            marginBottom: '16px',
          }}
        >
          <CheckCircle2 size={16} />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '10px 14px',
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
            borderRadius: 'var(--radius-sm)',
            color: '#EF4444',
            fontSize: '13px',
            marginBottom: '16px',
          }}
        >
          <AlertTriangle size={16} />
          <span>{error}</span>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '20px' }}>
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              className="btn btn-sm"
              onClick={() => setActiveTab(t.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: active ? '#7C3AED' : 'var(--bg-surface)',
                color: active ? '#FFFFFF' : 'var(--text-main)',
                borderColor: active ? '#7C3AED' : 'var(--border-color)',
              }}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
      </div>

      {/* Overview Tab */}
      {activeTab === 'overview' && (
        <div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: '14px',
              marginBottom: '20px',
            }}
          >
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Total Budget</div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--text-main)', marginTop: '4px' }}>
                {formatCurrency(metrics.total_budget)}
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Total Disbursed</div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--text-main)', marginTop: '4px' }}>
                {formatCurrency(metrics.total_disbursed)}
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Total Projects</div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: 'var(--text-main)', marginTop: '4px' }}>
                {metrics.projects_count ?? 0}
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Audit Reports Filed</div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: '#7C3AED', marginTop: '4px' }}>
                {metrics.audit_reports_count ?? 0}
              </div>
            </div>
            <div className="card" style={{ padding: '16px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Open Fraud Alerts</div>
              <div style={{ fontSize: '22px', fontWeight: '800', color: '#EF4444', marginTop: '4px' }}>
                {metrics.open_fraud_alerts ?? 0}
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: '16px' }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '15px', color: 'var(--text-main)' }}>
              Recent Audit Reports
            </h3>
            {reports.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '13px', margin: 0 }}>
                No forensic audit reports submitted yet. Click &ldquo;Submit Audit Report&rdquo; to file one.
              </p>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table className="table">
                  <thead>
                    <tr>
                      <th>Audit ID</th>
                      <th>Project</th>
                      <th>Score</th>
                      <th>Verdict</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reports.slice(0, 5).map((r) => (
                      <tr key={r.audit_id}>
                        <td><code>{r.audit_id}</code></td>
                        <td>{r.project_name || r.project_id}</td>
                        <td><strong>{r.compliance_score}/100</strong></td>
                        <td><span className={`badge ${verdictBadgeClass(r.verdict)}`}>{r.verdict}</span></td>
                        <td><span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{r.onchain_status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Projects Tab */}
      {activeTab === 'projects' && (
        <div className="card" style={{ padding: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '12px' }}>
            <input
              type="text"
              className="form-control"
              style={{ maxWidth: '320px' }}
              placeholder="Search projects by ID, name, state, or district..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Project ID</th>
                  <th>Name</th>
                  <th>Location</th>
                  <th>Budget</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredProjects.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No projects found.
                    </td>
                  </tr>
                ) : (
                  filteredProjects.map((p) => (
                    <tr key={p.project_id || p._id}>
                      <td><code>{p.project_id}</code></td>
                      <td>{p.name || p.title || '—'}</td>
                      <td>{[p.district_name, p.state_name].filter(Boolean).join(', ') || '—'}</td>
                      <td>{formatCurrency(p.budget ?? p.total_budget)}</td>
                      <td><span className="badge badge-info">{p.status || 'ACTIVE'}</span></td>
                      <td>
                        <button
                          className="btn btn-sm"
                          onClick={() => openReportModal(p.project_id)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px' }}
                        >
                          <FileCheck2 size={13} /> Audit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Reports Tab */}
      {activeTab === 'reports' && (
        <div className="card" style={{ padding: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h3 style={{ margin: 0, fontSize: '15px', color: 'var(--text-main)' }}>Forensic Audit Reports</h3>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => openReportModal()}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: '#7C3AED', borderColor: '#7C3AED' }}
            >
              <Plus size={14} /> New Report
            </button>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Audit ID</th>
                  <th>Project ID</th>
                  <th>Auditor</th>
                  <th>Score</th>
                  <th>Verdict</th>
                  <th>Findings</th>
                  <th>Tx Hash</th>
                </tr>
              </thead>
              <tbody>
                {reports.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No audit reports submitted yet.
                    </td>
                  </tr>
                ) : (
                  reports.map((r) => (
                    <tr key={r.audit_id}>
                      <td><code>{r.audit_id}</code></td>
                      <td><code>{r.project_id}</code></td>
                      <td>{r.auditor_name}</td>
                      <td><strong>{r.compliance_score}/100</strong></td>
                      <td><span className={`badge ${verdictBadgeClass(r.verdict)}`}>{r.verdict}</span></td>
                      <td style={{ maxWidth: '240px' }}>{r.findings || '—'}</td>
                      <td>
                        {r.tx_hash ? (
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
                                alignItems: 'center',
                              }}
                            >
                              {copiedHash === r.tx_hash ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Transactions Tab */}
      {activeTab === 'transactions' && (
        <div className="card" style={{ padding: '16px' }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Tx Hash</th>
                  <th>Action</th>
                  <th>Entity ID</th>
                  <th>Role</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No transactions found.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx, i) => (
                    <tr key={tx.tx_hash || tx._id || i}>
                      <td>
                        {tx.tx_hash ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                            <code style={{ fontSize: '11px' }} title={tx.tx_hash}>
                              {`${tx.tx_hash.slice(0, 14)}...`}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopyHash(tx.tx_hash)}
                              title="Copy full Tx Hash"
                              style={{
                                background: 'transparent',
                                border: 'none',
                                padding: '2px',
                                cursor: 'pointer',
                                color: copiedHash === tx.tx_hash ? '#16A34A' : 'var(--text-secondary)',
                                display: 'inline-flex',
                                alignItems: 'center',
                              }}
                            >
                              {copiedHash === tx.tx_hash ? <Check size={13} /> : <Copy size={13} />}
                            </button>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>{tx.action || tx.type || '—'}</td>
                      <td><code>{tx.entity_id || '—'}</code></td>
                      <td>{tx.actor_role || tx.role || '—'}</td>
                      <td><span className="badge badge-info">{tx.status || 'RECORDED'}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Audit Logs Tab */}
      {activeTab === 'logs' && (
        <div className="card" style={{ padding: '16px' }}>
          <div style={{ overflowX: 'auto' }}>
            <table className="table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Actor</th>
                  <th>Role</th>
                  <th>Entity</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No audit logs found.
                    </td>
                  </tr>
                ) : (
                  logs.map((l, i) => (
                    <tr key={l._id || i}>
                      <td><code>{l.action || '—'}</code></td>
                      <td>{l.actor_email || l.actor || '—'}</td>
                      <td>{l.actor_role || l.role || '—'}</td>
                      <td><code>{l.entity_id || '—'}</code></td>
                      <td>{l.details || l.message || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Submit Audit Report Modal */}
      {showModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: '16px',
          }}
        >
          <div className="card" style={{ width: '100%', maxWidth: '480px', padding: '22px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', color: 'var(--text-main)' }}>
                Submit Forensic Audit Report
              </h3>
              <button
                className="btn btn-sm"
                onClick={() => setShowModal(false)}
                aria-label="Close"
                style={{ padding: '4px 6px' }}
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmitReport}>
              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Project ID</label>
                {projects.length > 0 ? (
                  <select
                    className="form-control form-select"
                    value={form.project_id}
                    onChange={(e) => setForm({ ...form, project_id: e.target.value })}
                    required
                  >
                    <option value="">Select a project...</option>
                    {projects.map((p) => (
                      <option key={p.project_id} value={p.project_id}>
                        {p.project_id} — {p.name || p.title || 'Project'}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    className="form-control"
                    value={form.project_id}
                    onChange={(e) => setForm({ ...form, project_id: e.target.value })}
                    placeholder="PRJ-..."
                    required
                  />
                )}
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Compliance Score (0–100)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  className="form-control"
                  value={form.compliance_score}
                  onChange={(e) => setForm({ ...form, compliance_score: e.target.value })}
                  required
                />
              </div>

              <div className="form-group" style={{ marginBottom: '12px' }}>
                <label className="form-label">Verdict</label>
                <select
                  className="form-control form-select"
                  value={form.verdict}
                  onChange={(e) => setForm({ ...form, verdict: e.target.value })}
                >
                  {VERDICT_OPTIONS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group" style={{ marginBottom: '16px' }}>
                <label className="form-label">Findings / Remarks</label>
                <textarea
                  className="form-control"
                  rows={3}
                  value={form.findings}
                  onChange={(e) => setForm({ ...form, findings: e.target.value })}
                  placeholder="Optional inspection summary or irregularity notes..."
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="btn btn-sm" onClick={() => setShowModal(false)}>
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={submitting}
                  style={{ background: '#7C3AED', borderColor: '#7C3AED' }}
                >
                  {submitting ? 'Submitting...' : 'Submit On-Chain Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default AuditorDashboard;
