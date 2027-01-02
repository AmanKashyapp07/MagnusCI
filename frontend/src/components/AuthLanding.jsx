import { useState } from 'react';

export default function AuthLanding({ dbStatus = 'connected' }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleDemoLogin = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/auth/demo', { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (!res.ok || !data.token) {
        throw new Error(data.error || 'Could not start demo session');
      }
      localStorage.setItem('magnus_ci_token', data.token);
      window.location.href = '/ci/dashboard';
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start demo session');
      setLoading(false);
    }
  };

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: `
        .anthropic-theme {
          --bg-primary: #F4F3EE;
          --bg-card: #FAF9F6;
          --text-primary: #1A1A19;
          --text-secondary: #5C5C58;
          --border-subtle: #D8D7D1;
          --accent: #D97757;
          --status-failed: #A34343;
        }
        .font-serif { font-family: 'Newsreader', Georgia, serif; }
        .font-sans { font-family: 'Inter', system-ui, sans-serif; }
      ` }} />

      <div className="anthropic-theme min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-sans flex flex-col selection:bg-[var(--text-primary)] selection:text-[var(--bg-primary)]">
        {/* Minimal Header */}
        <header className="mx-auto flex h-16 w-full max-w-5xl items-center justify-between px-6">
          <div className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-sm bg-[var(--text-primary)] text-[var(--bg-primary)]">
              <span className="font-serif text-sm font-medium leading-none">M</span>
            </div>
            <span className="font-serif text-lg font-medium tracking-tight text-[var(--text-primary)]">
              Magnus<span className="italic opacity-70">CI</span>
            </span>
          </div>

          <a
            href="https://github.com/AmanKashyapp07/MagnusCI"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            GitHub
          </a>
        </header>

        {/* Single-Focus Centered Area */}
        <main className="flex flex-1 items-center justify-center px-6 pb-16">
          <div className="w-full max-w-[400px] space-y-7 text-center">
            <div className="space-y-2.5">
              <h1 className="font-serif text-4xl sm:text-[44px] leading-[1.08] tracking-tight text-[var(--text-primary)]">
                Build smarter,{' '}
                <span className="italic text-[var(--text-secondary)]">trace every stage.</span>
              </h1>
              <p className="text-sm text-[var(--text-secondary)]">
                Isolated pipelines, live logs, and instant feedback.
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-sm space-y-4">
              {dbStatus !== 'connected' && (
                <p className="rounded-lg border border-[var(--status-failed)]/25 bg-[var(--status-failed)]/10 px-3 py-2 text-xs text-[var(--status-failed)]">
                  Backend database is currently unreachable.
                </p>
              )}

              {error && (
                <p role="alert" className="text-xs text-[var(--status-failed)]">
                  {error}
                </p>
              )}

              <button
                type="button"
                onClick={handleDemoLogin}
                disabled={loading}
                className="group flex w-full items-center justify-center gap-2.5 rounded-lg px-5 py-3 text-sm font-medium text-white transition-all hover:opacity-95 disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: '#D97757' }}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <polygon points="5 3 19 12 5 21 5 3" />
                </svg>
                <span>{loading ? 'Starting session...' : 'Interviewer Demo Access'}</span>
                {!loading && (
                  <span className="inline-block transition-transform group-hover:translate-x-0.5">→</span>
                )}
              </button>

              <p className="text-xs text-[var(--text-secondary)]">
                Runs locally with no GitHub login required.
              </p>
            </div>
          </div>
        </main>

        {/* Subtle Single-Line Footer */}
        <footer className="pb-6 text-center text-xs text-[var(--text-secondary)]">
          MIT License · Built by{' '}
          <a
            href="https://github.com/AmanKashyapp07"
            target="_blank"
            rel="noopener noreferrer"
            className="underline decoration-[var(--border-subtle)] underline-offset-2 transition-colors hover:text-[var(--text-primary)]"
          >
            Aman Kashyap
          </a>
        </footer>
      </div>
    </>
  );
}
