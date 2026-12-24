import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, Mail, ArrowRight, AlertCircle, ClipboardCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { testBackendHealth } from '../../services/api';
import ThemeToggle from '../../components/ThemeToggle';

const AuditorPortalPage = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('auditor@govtfund.gov.in');
  const [password, setPassword] = useState('Auditor@123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    testBackendHealth().catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    try {
      const res = await login(email.trim(), password);
      if (res.success) {
        if (res.user.role === 'AUDITOR' || res.user.role === 'SUPER_ADMIN') {
          navigate('/auditor/dashboard');
        } else {
          setError('Access denied. Only authorized Auditor or Central Department accounts can use this portal.');
        }
      }
    } catch (err) {
      const rawMsg = (typeof err === 'string' ? err : err?.message) || '';
      if (err?.isNetworkError || rawMsg.toLowerCase().includes('network') || rawMsg.toLowerCase().includes('failed to fetch')) {
        setError('Unable to reach backend servers. Please verify your connection and try again.');
      } else {
        setError(rawMsg || 'Authentication failed. Please verify credentials.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ maxWidth: '480px', margin: '48px auto', padding: '0 20px' }}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
        <ThemeToggle showLabel={true} />
      </div>

      <div style={{ textAlign: 'center', marginBottom: '24px' }}>
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            padding: '6px 14px',
            background: 'var(--color-primary-bg)',
            border: '1px solid var(--color-primary-border)',
            borderRadius: '999px',
            color: 'var(--color-primary)',
            fontSize: '11px',
            fontWeight: '700',
            letterSpacing: '0.05em',
            textTransform: 'uppercase',
            marginBottom: '10px',
          }}
        >
          <ClipboardCheck size={14} />
          <span>Compliance &amp; Forensic Audit Cell</span>
        </div>
        <h1 style={{ fontSize: '24px', fontWeight: '800', color: 'var(--text-main)', letterSpacing: '-0.5px' }}>
          Auditor Portal
        </h1>
        <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '4px' }}>
          Inspect fund flows, transactions, and submit on-chain forensic audit reports.
        </p>
      </div>

      <div className="card" style={{ padding: '24px', borderTop: '4px solid #7C3AED' }}>
        {error && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 12px',
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: 'var(--radius-sm)',
              color: '#EF4444',
              fontSize: '12px',
              marginBottom: '16px',
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <div className="form-group" style={{ marginBottom: '14px' }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Mail size={14} /> Auditor Email
            </label>
            <input
              type="email"
              className="form-control"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="auditor@govtfund.gov.in"
              required
            />
          </div>

          <div className="form-group" style={{ marginBottom: '18px' }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Lock size={14} /> Password
            </label>
            <input
              type="password"
              className="form-control"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              required
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={loading}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              background: '#7C3AED',
              borderColor: '#7C3AED',
            }}
          >
            <ShieldCheck size={16} />
            <span>{loading ? 'Signing in...' : 'Sign In to Auditor Portal'}</span>
            {!loading && <ArrowRight size={16} />}
          </button>
        </form>
      </div>
    </div>
  );
};

export default AuditorPortalPage;
