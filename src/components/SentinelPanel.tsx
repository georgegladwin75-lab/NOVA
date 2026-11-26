import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../services/api';

type ErrorItem = {
  id: string;
  source: string;
  operation: string;
  category: string;
  message: string;
  stack?: string;
  occurrences: number;
  diagnosis: {
    likelyCause: string;
    recommendation: string;
  };
};

type RepairItem = {
  id: string;
  filePath: string;
  explanation: string;
  status: string;
};

type RepairPreview = {
  id: string;
  filePath: string;
  explanation: string;
  status: string;
  original: string;
  proposed: string;
  verification?: {
    passed: boolean;
    checks: { name: string; passed: boolean; output: string }[];
  } | null;
};

export default function SentinelPanel() {
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [repairs, setRepairs] = useState<RepairItem[]>([]);
  const [summary, setSummary] = useState({ total: 0, uniqueErrors: 0 });
  const [learning, setLearning] = useState<any[]>([]);
  const [preview, setPreview] = useState<RepairPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [investigating, setInvestigating] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const [historyResponse, repairResponse, learningResponse] = await Promise.all([
        apiFetch('/api/sentinel/history'),
        apiFetch('/api/sentinel/repairs'),
        apiFetch('/api/sentinel/learning')
      ]);

      if (!historyResponse.ok || !repairResponse.ok || !learningResponse.ok) {
        throw new Error('Could not load SENTINEL information.');
      }

      const history = await historyResponse.json();
      const repairData = await repairResponse.json();
      const learningData = await learningResponse.json();

      setErrors(history.history || []);
      setSummary(history.summary || { total: 0, uniqueErrors: 0 });
      setRepairs(repairData.proposals || []);
      setLearning(learningData.learning || []);
      setNotice('');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Loading failed.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  // Capture uncaught frontend errors without interrupting NOVA.
  useEffect(() => {
    const recent = new Map<string, number>();
    const report = (operation: string, message: string) => {
      const key = `${operation}:${message.slice(0, 180)}`;
      const now = Date.now();
      if (now - (recent.get(key) || 0) < 30000) return;
      recent.set(key, now);
      if (recent.size > 100) recent.clear();
      void apiFetch('/api/sentinel/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, message: message.slice(0, 1500) })
      }).catch(() => {});
    };

    const onError = (event: ErrorEvent) => {
      report('window_error', event.message || 'Uncaught browser error');
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      report('unhandled_rejection',
        reason instanceof Error ? reason.message : String(reason ?? 'Unhandled promise rejection'));
    };

    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  async function investigate(errorId: string) {
    setInvestigating(errorId);
    setNotice('SENTINEL is inspecting project code and asking the AI providers to investigate...');
    try {
      const response = await apiFetch('/api/sentinel/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ errorId })
      }, 180000);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Investigation failed.');

      if (data.result?.noRepair) {
        setNotice(`No code repair proposed: ${data.result.diagnosis}`);
      } else {
        setNotice(`Repair proposal created for ${data.proposal.filePath}. Review the complete before/after code before approval.`);
        await refresh();
        await loadPreview(data.proposal.id);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'SENTINEL investigation failed.');
    } finally {
      setInvestigating(null);
    }
  }

  async function loadPreview(id: string) {
    try {
      const response = await apiFetch(`/api/sentinel/repairs/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load repair preview.');
      setPreview(data.proposal);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not load repair preview.');
    }
  }

  async function action(id: string, operation: string, body = {}) {
    setBusy(true);
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/sentinel/repairs/${id}/${operation}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        },
        240000
      );
      const data = await response.json();

      if (!response.ok) throw new Error(data.error || 'Repair action failed.');

      const result = data.result || {};
      if (result.checks?.length) {
        const checkText = result.checks.map((check: any) =>
          `${check.name}: ${check.passed ? 'PASSED' : 'FAILED'}`
        ).join(' | ');
        setNotice(`${result.status}: ${checkText}`);
      } else {
        setNotice(result.status || 'Action completed.');
      }
      await refresh();
      if (preview?.id === id) await loadPreview(id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="activity-panel sentinel-panel">
      <button
        type="button"
        className="activity-button"
        onClick={() => setOpen(value => !value)}
      >
        {open ? 'Hide SENTINEL' : 'NOVA SENTINEL'}
      </button>

      {open && (
        <div>
          <h3>SENTINEL 2.0 — Repair intelligence</h3>
          <p>AI investigation → code review → your approval → backup → repair → verification → rollback if needed.</p>

          <button type="button" onClick={() => void refresh()} disabled={busy}>
            {busy ? 'Working...' : 'Refresh'}
          </button>

          <p>
            Recorded failures: {summary.total} |
            Unique errors: {summary.uniqueErrors}
          </p>

          {notice && <p role="status">{notice}</p>}

          <h4>Recent errors</h4>
          {errors.length === 0 && <p>No recorded errors.</p>}

          {errors.slice(0, 15).map(error => (
            <article className="activity-item" key={error.id}>
              <strong>{error.category}</strong>
              <p>{error.source} / {error.operation}</p>
              <p>{error.message}</p>
              {error.stack && (
                <details>
                  <summary>Technical stack trace</summary>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowX: 'auto', maxHeight: 220 }}>{error.stack}</pre>
                </details>
              )}
              <p>{error.diagnosis?.likelyCause}</p>
              <p>Occurrences: {error.occurrences}</p>
              <p>Suggested action: {error.diagnosis?.recommendation}</p>
              <button
                type="button"
                disabled={busy || investigating !== null}
                onClick={() => void investigate(error.id)}
              >
                {investigating === error.id ? 'Investigating...' : 'Investigate & propose repair'}
              </button>
            </article>
          ))}

          <h4>Repair proposals</h4>
          {repairs.length === 0 && <p>No repair proposals yet.</p>}

          {repairs.map(repair => (
            <article className="activity-item" key={repair.id}>
              <strong>{repair.filePath}</strong>
              <p>{repair.explanation}</p>
              <p>Status: {repair.status}</p>
              <button type="button" disabled={busy} onClick={() => void loadPreview(repair.id)}>
                Review complete code
              </button>

              {preview?.id === repair.id && (
                <details open>
                  <summary>Before / after code review</summary>
                  <h5>Original file</h5>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowX: 'auto', maxHeight: 320 }}>{preview.original}</pre>
                  <h5>Proposed replacement</h5>
                  <pre style={{ whiteSpace: 'pre-wrap', overflowX: 'auto', maxHeight: 320 }}>{preview.proposed}</pre>
                </details>
              )}

              {repair.status === 'awaiting_approval' && preview?.id === repair.id && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm(
                      `You reviewed the complete replacement for ${repair.filePath}. Apply it and create a backup?`
                    )) {
                      void action(repair.id, 'approve', { approved: true });
                    }
                  }}
                >
                  Approve and execute repair
                </button>
              )}

              {repair.status === 'applied_pending_verification' && (
                <>
                  <button type="button" disabled={busy} onClick={() => void action(repair.id, 'verify')}>
                    Run verification
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm('Restore the original backed-up file?')) {
                        void action(repair.id, 'rollback');
                      }
                    }}
                  >
                    Roll back
                  </button>
                </>
              )}

              {preview?.id === repair.id && preview.verification?.checks && (
                <p>
                  {preview.verification.checks.map(check =>
                    `${check.name}: ${check.passed ? 'PASSED' : 'FAILED'}`
                  ).join(' | ')}
                </p>
              )}
            </article>
          ))}

          <h4>Verified repair learning</h4>
          {learning.length === 0 && <p>No verified repairs stored yet.</p>}
          {learning.slice(0, 10).map((item, index) => (
            <article className="activity-item" key={`${item.verifiedAt}-${index}`}>
              <strong>{item.filePath}</strong>
              <p>{item.explanation}</p>
              <p>Verified: {new Date(item.verifiedAt).toLocaleString()}</p>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
