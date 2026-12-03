"use client";

import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "@/hooks/AuthContext";

const heading = { fontFamily: "var(--font-heading)" } as const;
const inputCls =
  "w-full px-3 py-2.5 rounded-xl bg-[var(--input-bg)] text-sm text-[var(--text)] outline-none border-none focus:ring-2 focus:ring-[var(--accent-green-soft)]";
const labelCls = "text-xs text-[var(--text-muted)] mb-1 block";
const primaryBtn =
  "w-full py-2.5 bg-[var(--text)] text-[var(--bg)] rounded-xl text-sm font-medium hover:opacity-90 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed";
const secondaryBtn =
  "px-4 py-2 rounded-xl text-sm font-medium bg-[var(--chip)] text-[var(--text)] hover:opacity-80 transition-opacity";

/**
 * Renders the app only for the owner (or, before an owner exists, for anyone,
 * with a banner to lock it). The data itself is protected in the database.
 */
export default function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();

  switch (auth.status) {
    case "checking":
      return (
        <Centered>
          <div className="w-8 h-8 border-2 border-[var(--accent-green)] border-t-transparent rounded-full animate-spin" />
        </Centered>
      );
    case "error":
      return (
        <Centered>
          <Card>
            <h1 className="text-lg font-bold text-[var(--text)] mb-1" style={heading}>Couldn&apos;t check access</h1>
            <p className="text-sm text-[var(--text-muted)] mb-5 break-words">{auth.error}</p>
            <div className="flex gap-2">
              <button onClick={auth.recheck} className={secondaryBtn}>Retry</button>
              {auth.userId && <button onClick={() => void auth.signOut()} className={secondaryBtn}>Sign out</button>}
            </div>
          </Card>
        </Centered>
      );
    case "signed-out":
      return <SignInScreen />;
    case "denied":
      return (
        <Centered>
          <Card>
            <LockBadge />
            <h1 className="text-lg font-bold text-[var(--text)] mb-1" style={heading}>No access</h1>
            <p className="text-sm text-[var(--text-muted)] mb-5">
              {auth.email ?? "This account"} can&apos;t open this dashboard.
            </p>
            <button onClick={() => void auth.signOut()} className={primaryBtn}>Sign out</button>
          </Card>
        </Centered>
      );
    case "setup":
      return (
        <Fragment key="open">
          {children}
          <SetupBanner />
        </Fragment>
      );
    case "owner":
      // Keyed by user so the data reloads with the owner's session.
      return <Fragment key={auth.userId ?? "owner"}>{children}</Fragment>;
  }
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="min-h-screen flex items-center justify-center px-4 py-10">{children}</div>;
}

function Card({ children }: { children: ReactNode }) {
  return <div className="glass-card w-full max-w-[380px] p-7">{children}</div>;
}

function LockBadge() {
  return (
    <div className="w-11 h-11 rounded-2xl bg-[var(--sidebar-bg)] text-[#F4EEE3] flex items-center justify-center mb-5">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="11" width="16" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
    </div>
  );
}

function SignInScreen() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await signIn(email, password);
    if (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <Centered>
      <Card>
        <LockBadge />
        <h1 className="text-xl font-bold text-[var(--text)]" style={heading}>CrimsonLens</h1>
        <p className="text-sm text-[var(--text-muted)] mt-1 mb-6">Sign in to open your dashboard.</p>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="auth-email" className={labelCls}>Email</label>
            <input id="auth-email" name="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoFocus />
          </div>
          <div>
            <label htmlFor="auth-password" className={labelCls}>Password</label>
            <input id="auth-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
          </div>
          {error && <p role="alert" className="text-sm text-[var(--negative)]">{error}</p>}
          <button type="submit" disabled={busy} className={primaryBtn}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </Card>
    </Centered>
  );
}

function SetupBanner() {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Own dark-glass styling: .glass-card forces position:relative, which would un-fix this pill. */}
      <div
        className="fixed z-[60] right-3 bottom-24 md:right-5 md:bottom-5 rounded-full pl-4 pr-1.5 py-1.5 flex items-center gap-3 max-w-[calc(100vw-24px)]"
        style={{
          background: "linear-gradient(180deg, rgba(20,20,20,0.86) 0%, rgba(10,10,10,0.80) 100%)",
          backdropFilter: "blur(24px) saturate(160%)",
          WebkitBackdropFilter: "blur(24px) saturate(160%)",
          border: "1px solid rgba(255,255,255,0.08)",
          boxShadow: "0 1px 0 rgba(255,255,255,0.10) inset, 0 12px 28px -8px rgba(0,0,0,0.45)",
        }}
      >
        <span className="h-2 w-2 rounded-full bg-[var(--accent-gold)] shrink-0" aria-hidden="true" />
        <span className="text-xs font-medium" style={{ color: "#F4EEE3" }}>
          Not protected<span className="hidden sm:inline" style={{ color: "rgba(244,238,227,0.6)" }}> · anyone with the link can view and edit</span>
        </span>
        <button onClick={() => setOpen(true)} className="px-3 py-1.5 rounded-full text-xs font-semibold hover:opacity-90 transition-opacity" style={{ backgroundColor: "#F4EEE3", color: "#121214" }}>
          Protect it
        </button>
      </div>
      {open && <ClaimDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function ClaimDialog({ onClose }: { onClose: () => void }) {
  const { claim } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const err = await claim(email, password, code);
    // On success the gate re-renders as "owner" and this dialog unmounts.
    if (err) {
      setError(err);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-[var(--scrim)] z-[70]" onClick={busy ? undefined : onClose} />
      <div role="dialog" aria-modal="true" aria-labelledby="claim-title" className="fixed z-[80] inset-x-4 top-[10vh] mx-auto max-w-[420px] bg-[var(--surface)] rounded-2xl shadow-xl p-6">
        <div className="flex items-start justify-between gap-4 mb-2">
          <h2 id="claim-title" className="text-lg font-bold text-[var(--text)]" style={heading}>Protect this dashboard</h2>
          <button onClick={onClose} disabled={busy} className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg hover:bg-[var(--chip)] text-[var(--text-muted)] transition-colors" aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <p className="text-sm text-[var(--text-muted)] mb-5">
          Sign in with the login you created in Supabase and enter the one-time setup code. After that, only this login can see or change anything here.
        </p>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div>
            <label htmlFor="claim-email" className={labelCls}>Email</label>
            <input id="claim-email" name="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoFocus />
          </div>
          <div>
            <label htmlFor="claim-password" className={labelCls}>Password</label>
            <input id="claim-password" name="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="claim-code" className={labelCls}>Setup code</label>
            <input id="claim-code" name="setup-code" type="text" autoComplete="off" spellCheck={false} required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="XXXX-XXXX-XXXX" className={`${inputCls} font-mono tracking-wider`} />
          </div>
          {error && <p role="alert" className="text-sm text-[var(--negative)]">{error}</p>}
          <button type="submit" disabled={busy} className={primaryBtn}>{busy ? "Locking…" : "Sign in & lock"}</button>
        </form>
      </div>
    </>
  );
}
