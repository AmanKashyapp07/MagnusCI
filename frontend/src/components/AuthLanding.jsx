
export default function AuthLanding({ dbStatus = "connected" }) {
  const handleDemoLogin = async () => {
    try {
      const res = await fetch('/api/auth/demo', { headers: { Accept: 'application/json' } });
      const data = await res.json();
      if (data.token) {
        localStorage.setItem("magnus_ci_token", data.token);
        localStorage.setItem("token", data.token);
        window.location.href = "/ci/dashboard";
      }
    } catch (err) {
      console.error("[DemoLogin] Error:", err);
      window.location.href = "/api/auth/demo";
    }
  };

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: `

        
        /* Anthropic-inspired color palette */
        .anthropic-theme {
          --bg-primary: #F4F3EE;
          --bg-secondary: #EBEAE4;
          --bg-card: #FAF9F6;
          --text-primary: #1A1A19;
          --text-secondary: #5C5C58;
          --border-subtle: #D8D7D1;
          --border-hover: #A3A29D;
          --accent: #D97757;
          --status-success: #3A6B4C;
          --status-failed: #A34343;
        }

        .font-serif {
          font-family: 'Newsreader', Georgia, serif;
        }
        .font-sans {
          font-family: 'Inter', system-ui, sans-serif;
        }

        .anthropic-btn {
          background-color: var(--text-primary);
          color: var(--bg-primary);
          transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        }
        .anthropic-btn:hover {
          background-color: #333332;
          transform: translateY(-1px);
          box-shadow: 0 4px 12px rgba(0,0,0,0.1);
        }

        .anthropic-card {
          background-color: var(--bg-card);
          border: 1px solid var(--border-subtle);
          transition: border-color 0.2s ease, transform 0.2s ease;
        }
        .anthropic-card:hover {
          border-color: var(--border-hover);
        }
      `}} />

      {}
      <div className="anthropic-theme min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] font-sans flex flex-col relative overflow-x-hidden selection:bg-[var(--text-primary)] selection:text-[var(--bg-primary)]">
        
        {}
        <header className="w-full border-b border-[var(--border-subtle)] bg-[var(--bg-primary)] z-20 sticky top-0">
          <div className="max-w-[1400px] mx-auto flex justify-between items-center px-6 py-4">
            <div className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity">
              <div className="w-6 h-6 bg-[var(--text-primary)] text-[var(--bg-primary)] rounded-sm flex items-center justify-center">
                <span className="font-serif font-medium text-sm leading-none">M</span>
              </div>
              <h1 className="text-xl tracking-tight text-[var(--text-primary)] font-serif font-medium">
                Magnus<span className="italic opacity-70">CI</span>
              </h1>
            </div>
            
            <div className="flex items-center gap-2 border border-[var(--border-subtle)] bg-[var(--bg-secondary)] px-3 py-1.5 rounded-md shadow-sm">
              <span className="relative flex h-2 w-2">
                {dbStatus === "connected" && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[var(--status-success)] opacity-75" />}
                <span className={`relative inline-flex rounded-full h-2 w-2 ${dbStatus === "connected" ? "bg-[var(--status-success)]" : "bg-[var(--status-failed)]"}`} />
              </span>
              <span className="text-[11px] font-medium text-[var(--text-secondary)] uppercase tracking-widest">
                System {dbStatus === "connected" ? "Operational" : "Degraded"}
              </span>
            </div>
          </div>
        </header>

        {}
        <main className="flex-1 flex flex-col w-full max-w-[1400px] mx-auto px-6 pt-16 md:pt-28 pb-20 z-10">
          
          <div className="flex flex-col lg:flex-row gap-12 lg:gap-24 mb-24 items-start">
            {/* Catchy Serif Headline */}
            <div className="flex-1 max-w-3xl">
              <div className="inline-block border border-[var(--border-subtle)] text-[var(--text-secondary)] text-xs font-medium px-3 py-1 rounded-full mb-8 uppercase tracking-widest">
                Local Interview Demo
              </div>
              <h2 className="text-5xl md:text-6xl lg:text-[76px] leading-[1.02] text-[var(--text-primary)] font-serif tracking-tight">
                Build smarter, <br />
                <span className="italic text-[var(--text-secondary)]">trace every stage.</span>
              </h2>
            </div>

            {/* Concise Description and GitHub Login Button */}
            <div className="flex-1 max-w-xl lg:mt-12">
              <p className="text-lg md:text-xl text-[var(--text-secondary)] mb-8 leading-relaxed font-sans">
                Explore signed webhooks, Redis-backed build jobs, dependency-aware DAG scheduling, Docker execution, and live logs on your own machine.
              </p>
              
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
                <button 
                  onClick={handleDemoLogin}
                  className="anthropic-btn group flex items-center justify-center gap-3 text-base px-6 py-3.5 rounded-lg font-medium w-full sm:w-auto shadow-md cursor-pointer"
                  style={{ backgroundColor: '#D97757', color: '#fff' }}
                >
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <polygon points="5 3 19 12 5 21 5 3"></polygon>
                  </svg>
                  Interviewer Demo Access
                  <span className="inline-block transition-transform duration-300 group-hover:translate-x-1 ml-1 opacity-90">→</span>
                </button>


              </div>
              <span className="text-xs text-[var(--text-secondary)] mt-3 block font-medium tracking-wide">
                Local demo access — no GitHub credentials required.
              </span>
            </div>
          </div>

          {}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 w-full">
            
            {/* Security Card */}
            <div className="anthropic-card p-8 md:p-10 rounded-xl flex flex-col h-full">
              <div className="w-8 h-8 mb-6 text-[var(--text-secondary)]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0110 0v4"></path></svg>
              </div>
              <h3 className="text-2xl mb-4 font-serif text-[var(--text-primary)]">Cryptographic Validation</h3>
              <p className="text-[var(--text-secondary)] mb-12 flex-grow leading-relaxed text-sm lg:text-base">
                Secures your CI/CD pipeline using HMAC SHA-256 signatures, ensuring that only authenticated push events from GitHub trigger executions.
              </p>
              <div className="mt-auto pt-6 border-t border-[var(--border-subtle)]">
                <div className="flex justify-between text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-widest">
                  <span>Category</span>
                  <span>Security</span>
                </div>
              </div>
            </div>

            {/* Performance Card */}
            <div className="anthropic-card p-8 md:p-10 rounded-xl flex flex-col h-full">
              <div className="w-8 h-8 mb-6 text-[var(--text-secondary)]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"></path><polyline points="3.27 6.96 12 12.01 20.73 6.96"></polyline><line x1="12" y1="22.08" x2="12" y2="12"></line></svg>
              </div>
              <h3 className="text-2xl mb-4 font-serif text-[var(--text-primary)]">Topological DAG Engine</h3>
              <p className="text-[var(--text-secondary)] mb-12 flex-grow leading-relaxed text-sm lg:text-base">
                Validates stage dependencies with DFS cycle detection and runs dependency-ready stages concurrently.
              </p>
              <div className="mt-auto pt-6 border-t border-[var(--border-subtle)]">
                <div className="flex justify-between text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-widest">
                  <span>Category</span>
                  <span>Performance</span>
                </div>
              </div>
            </div>

            {/* Infrastructure Card */}
            <div className="anthropic-card p-8 md:p-10 rounded-xl flex flex-col h-full">
              <div className="w-8 h-8 mb-6 text-[var(--text-secondary)]">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line></svg>
              </div>
              <h3 className="text-2xl mb-4 font-serif text-[var(--text-primary)]">Local Build Execution</h3>
              <p className="text-[var(--text-secondary)] mb-12 flex-grow leading-relaxed text-sm lg:text-base">
                Runs stages through your local Docker Engine, with CPU and memory limits, streamed output, and static previews served on localhost.
              </p>
              <div className="mt-auto pt-6 border-t border-[var(--border-subtle)]">
                <div className="flex justify-between text-[11px] font-semibold text-[var(--text-secondary)] uppercase tracking-widest">
                  <span>Category</span>
                  <span>Infrastructure</span>
                </div>
              </div>
            </div>

          </div>
        </main>
        
        {}
        <footer className="w-full border-t border-[var(--border-subtle)] bg-[var(--bg-primary)] pt-16 pb-12 mt-auto z-10">
          <div className="max-w-[1400px] mx-auto px-6">
            
            <div className="flex flex-col sm:flex-row justify-between gap-4 text-xs text-[var(--text-secondary)]">
              <p>MagnusCI · Local CI/CD interview project</p>
              <a href="https://github.com/AmanKashyapp07/CI-CD-Engine" target="_blank" rel="noopener noreferrer" className="hover:text-[var(--text-primary)]">Source code on GitHub</a>
            </div>
          </div>
        </footer>
      </div>
    </>
  );
}