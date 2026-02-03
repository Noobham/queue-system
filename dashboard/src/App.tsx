import React, { useEffect, useState } from 'react';
import axios from 'axios';
// import { io } from 'socket.io-client';
import classNames from 'classnames';

interface Job {
  id: string;
  tenantId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  payload: any;
  retries: number;
  createdAt: string;
  completedAt?: string;
  error?: string;
}

interface Metrics {
  metrics: { name: string; value: number }[];
  jobCounts: { [key: string]: number };
}

const API_URL = 'http://localhost:3000/api';
const WS_URL = 'ws://localhost:3001';

function App() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  // Form state
  const [tenantId, setTenantId] = useState('user1');
  const [jobType, setJobType] = useState('process_data');
  const [jobDuration, setJobDuration] = useState(1000);
  const [shouldFail, setShouldFail] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchInitialData = async () => {
    try {
      const [jobsRes, metricsRes] = await Promise.all([
        axios.get(`${API_URL}/jobs?limit=50`),
        axios.get(`${API_URL}/metrics`)
      ]);
      setJobs(jobsRes.data.jobs);
      setMetrics(metricsRes.data);
    } catch (error) {
      console.error('Failed to fetch initial data:', error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchInitialData();

    // WebSocket connection
    const socket = new WebSocket(WS_URL);

    socket.onopen = () => {
      console.log('Connected to WebSocket');
      setConnected(true);
    };

    socket.onclose = () => {
      console.log('Disconnected from WebSocket');
      setConnected(false);
    };

    socket.onmessage = (event) => {
      const data = JSON.parse(event.data);
      if (data.type === 'connected') return;

      // Optimistically update lists and metrics based on events
      // Real implementation would want to be more sophisticated or just re-fetch
      fetchInitialData();
    };

    return () => {
      socket.close();
    };
  }, []);

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await axios.post(`${API_URL}/jobs`, {
        tenantId,
        payload: {
          type: jobType,
          duration: jobDuration,
          shouldFail,
          timestamp: new Date().toISOString()
        }
      });
      // Refresh immediately
      fetchInitialData();
    } catch (error) {
      console.error('Failed to submit job:', error);
      alert('Failed to submit job: ' + (error as any).message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="container" style={{ display: 'flex', justifyContent: 'center', marginTop: '4rem' }}>
        <p>Loading dashboard...</p>
      </div>
    );
  }

  return (
    <div className="container">
      {/* Header */}
      <header style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1 style={{ fontSize: '1.875rem', fontWeight: 'bold', marginBottom: '0.5rem' }}>
            Task Queue Dashboard
          </h1>
          <p style={{ color: 'var(--color-text-secondary)' }}>
            Distributed Job Processor & Worker System
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <div
            style={{
              width: '8px',
              height: '8px',
              borderRadius: '50%',
              backgroundColor: connected ? 'var(--color-success)' : 'var(--color-danger)'
            }}
          />
          <span style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)' }}>
            {connected ? 'Live' : 'Disconnected'}
          </span>
        </div>
      </header>

      {/* Metrics Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '2rem' }}>
        <MetricCard label="Pending" value={metrics?.jobCounts['pending'] || 0} color="var(--color-info)" />
        <MetricCard label="Running" value={metrics?.jobCounts['running'] || 0} color="var(--color-warning)" />
        <MetricCard label="Completed" value={metrics?.jobCounts['completed'] || 0} color="var(--color-success)" />
        <MetricCard label="Failed" value={metrics?.jobCounts['failed'] || 0} color="var(--color-danger)" />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(300px, 1fr) 2fr', gap: '2rem' }}>
        {/* Job Submission Form */}
        <div className="card" style={{ height: 'fit-content' }}>
          <h2 style={{ fontSize: '1.25rem', fontWeight: '600', marginBottom: '1.5rem' }}>Submit New Job</h2>
          <form onSubmit={handleSubmitJob} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem' }}>Tenant ID</label>
              <input
                type="text"
                value={tenantId}
                onChange={e => setTenantId(e.target.value)}
                style={inputStyle}
                required
              />
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem' }}>Job Type</label>
              <select
                value={jobType}
                onChange={e => setJobType(e.target.value)}
                style={inputStyle}
              >
                <option value="process_data">Process Data</option>
                <option value="send_email">Send Email</option>
                <option value="generate_report">Generate Report</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.875rem' }}>Duration (ms)</label>
              <input
                type="number"
                value={jobDuration}
                onChange={e => setJobDuration(parseInt(e.target.value))}
                style={inputStyle}
              />
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <input
                type="checkbox"
                id="shouldFail"
                checked={shouldFail}
                onChange={e => setShouldFail(e.target.checked)}
              />
              <label htmlFor="shouldFail" style={{ fontSize: '0.875rem' }}>Simulate Failure</label>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              style={{
                ...buttonStyle,
                opacity: isSubmitting ? 0.7 : 1,
                cursor: isSubmitting ? 'not-allowed' : 'pointer'
              }}
            >
              {isSubmitting ? 'Submitting...' : 'Submit Job'}
            </button>
          </form>
        </div>

        {/* Job List */}
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: '600' }}>Recent Jobs</h2>
            <button
              onClick={fetchInitialData}
              style={{ fontSize: '0.875rem', color: 'var(--color-accent)' }}
            >
              Refresh
            </button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
            {jobs.length === 0 ? (
              <p style={{ textAlign: 'center', color: 'var(--color-text-tertiary)', padding: '2rem' }}>No jobs found</p>
            ) : (
              jobs.map(job => (
                <div key={job.id} style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '1rem',
                  backgroundColor: 'var(--color-bg-primary)',
                  borderRadius: 'var(--rounded-md)',
                  border: '1px solid var(--color-bg-tertiary)'
                }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.25rem' }}>
                      <span style={{ fontWeight: 500 }}>{job.payload.type}</span>
                      <StatusBadge status={job.status} />
                    </div>
                    <div style={{ fontSize: '0.75rem', color: 'var(--color-text-tertiary)' }}>
                      ID: {job.id.substring(0, 8)}... • Tenant: {job.tenantId}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', fontSize: '0.75rem', color: 'var(--color-text-secondary)' }}>
                    <div>Created: {new Date(job.createdAt).toLocaleTimeString()}</div>
                    {job.retries > 0 && <div style={{ color: 'var(--color-warning)' }}>Retries: {job.retries}</div>}
                    {job.error && <div style={{ color: 'var(--color-danger)', maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{job.error}</div>}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const MetricCard = ({ label, value, color }: { label: string, value: number, color: string }) => (
  <div className="card" style={{ textAlign: 'center' }}>
    <div style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', marginBottom: '0.5rem' }}>{label}</div>
    <div style={{ fontSize: '2rem', fontWeight: 'bold', color }}>{value}</div>
  </div>
);

const StatusBadge = ({ status }: { status: string }) => {
  const classes = classNames('badge', {
    'badge-pending': status === 'pending',
    'badge-running': status === 'running',
    'badge-completed': status === 'completed',
    'badge-failed': status === 'failed',
  });
  return <span className={classes}>{status}</span>;
};

const inputStyle = {
  width: '100%',
  padding: '0.5rem',
  borderRadius: 'var(--rounded-md)',
  border: '1px solid var(--color-bg-tertiary)',
  backgroundColor: 'var(--color-bg-primary)',
  color: 'var(--color-text-primary)',
  outline: 'none',
};

const buttonStyle = {
  width: '100%',
  padding: '0.75rem',
  borderRadius: 'var(--rounded-md)',
  backgroundColor: 'var(--color-accent)',
  color: 'white',
  fontWeight: 600,
  marginTop: '0.5rem',
};

export default App;
