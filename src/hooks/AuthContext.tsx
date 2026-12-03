"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";

/*
 * Who may use the dashboard. The database enforces it (row-level security:
 * only the owner's login can read or write once an owner exists); this
 * context only decides what to render.
 *
 *  checking   – asking Supabase
 *  setup      – no owner yet: the data is still open, app renders + "Protect it" banner
 *  signed-out – an owner exists and nobody is signed in → sign-in screen
 *  owner      – signed in as the owner → app
 *  denied     – signed in, but not as the owner
 *  error      – could not reach Supabase
 */
export type AuthStatus = "checking" | "setup" | "signed-out" | "owner" | "denied" | "error";

export interface AuthState {
  status: AuthStatus;
  userId: string | null;
  email: string | null;
  error?: string;
}

interface AuthContextValue extends AuthState {
  /** Resolves to an error message, or null on success. */
  signIn: (email: string, password: string) => Promise<string | null>;
  /** Signs in and claims ownership with the one-time setup code. Error message or null. */
  claim: (email: string, password: string, code: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  recheck: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const CHECKING: AuthState = { status: "checking", userId: null, email: null };

function messageOf(e: unknown): string {
  if (e && typeof e === "object" && "message" in e && typeof e.message === "string") return e.message;
  return String(e);
}

function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "Wrong email or password.";
  if (m.includes("email not confirmed")) {
    return "This login isn't confirmed yet. In Supabase → Authentication → Users, recreate it with “Auto Confirm User” ticked.";
  }
  return message;
}

async function resolveAccess(session: Session | null): Promise<AuthState> {
  const user = session?.user ?? null;
  if (user) {
    const { data: isOwner, error } = await supabase.rpc("is_owner");
    if (error) throw error;
    if (isOwner === true) return { status: "owner", userId: user.id, email: user.email ?? null };
  }
  const { data: ownerExists, error } = await supabase.rpc("owner_exists");
  if (error) throw error;
  if (ownerExists !== true) return { status: "setup", userId: user?.id ?? null, email: user?.email ?? null };
  return user
    ? { status: "denied", userId: user.id, email: user.email ?? null }
    : { status: "signed-out", userId: null, email: null };
}

function sameState(a: AuthState, b: AuthState) {
  return a.status === b.status && a.userId === b.userId && a.email === b.email && a.error === b.error;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>(CHECKING);
  // Only the latest check may update state (auth events can overlap).
  const seq = useRef(0);

  const run = useCallback(async (session: Session | null) => {
    const mine = ++seq.current;
    try {
      const next = await resolveAccess(session);
      if (mine === seq.current) setState((prev) => (sameState(prev, next) ? prev : next));
    } catch (e) {
      if (mine !== seq.current) return;
      const userId = session?.user?.id ?? null;
      const failed: AuthState = { status: "error", userId, email: session?.user?.email ?? null, error: messageOf(e) };
      // A background re-check (e.g. on tab focus) hitting a network blip must not
      // tear down an app that is already open for the same user.
      setState((prev) => (prev.status !== "checking" && prev.status !== "error" && prev.userId === userId ? prev : failed));
    }
  }, []);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "TOKEN_REFRESHED") return; // same user, nothing to re-check
      // Calling Supabase inside this callback can deadlock the auth lock; defer it.
      setTimeout(() => void run(session), 0);
    });
    return () => data.subscription.unsubscribe();
  }, [run]);

  const recheck = useCallback(() => {
    setState(CHECKING);
    void supabase.auth.getSession().then(({ data }) => run(data.session));
  }, [run]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return friendlyAuthError(error.message);
    await run(data.session);
    return null;
  }, [run]);

  const claim = useCallback(async (email: string, password: string, code: string) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) return friendlyAuthError(error.message);
    const { data: result, error: rpcError } = await supabase.rpc("claim_ownership", { setup_code: code });
    if (!rpcError && result === "owner") {
      await run(data.session);
      return null;
    }
    await supabase.auth.signOut({ scope: "local" });
    if (rpcError) return `Couldn't finish setup: ${rpcError.message}`;
    if (result === "bad_code") return "That setup code isn't right.";
    if (result === "taken") return "This dashboard already has an owner. Sign in with that account instead.";
    return "Sign-in didn't go through. Please try again.";
  }, [run]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut({ scope: "local" });
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, signIn, claim, signOut, recheck }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
