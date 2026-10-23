import React, { createContext, useCallback, useContext, useEffect, useState } from "react";

import { api, loadToken, saveToken, setUnauthorizedHandler } from "@/src/api";
import { queryClient } from "@/src/query-client";

export type Role = "customer" | "expert" | "admin";
export type User = {
  id: string;
  email: string | null;
  phone?: string | null;
  role: Role;
  full_name: string;
  must_change_password: boolean;
  account_status: string;
  created_at?: string;
};
type Session = { token: string; user: User };

type AuthCtx = {
  user: User | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<User>;
  register: (payload: any) => Promise<User>;
  applySession: (s: Session) => Promise<User>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);

export function routeFor(user: User | null): any {
  if (!user) return "/login";
  if (user.must_change_password) return "/change-password";
  if (user.role === "admin") return "/overview";
  if (user.role === "expert") return "/dashboard";
  return "/home";
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const signOut = useCallback(async () => {
    await saveToken(null);
    queryClient.clear();
    setUser(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut();
    });
    (async () => {
      const t = await loadToken();
      if (t) {
        try {
          setUser(await api<User>("/auth/me"));
        } catch (e: any) {
          if (e?.status === 401) await saveToken(null);
        }
      }
      setLoading(false);
    })();
  }, [signOut]);

  const applySession = useCallback(async (s: Session) => {
    await saveToken(s.token);
    queryClient.clear();
    setUser(s.user);
    return s.user;
  }, []);

  const signIn = useCallback(
    async (email: string, password: string) =>
      applySession(await api<Session>("/auth/login", { method: "POST", body: { email: email.trim(), password } })),
    [applySession],
  );

  const register = useCallback(
    async (payload: any) => applySession(await api<Session>("/auth/register", { method: "POST", body: payload })),
    [applySession],
  );

  return <Ctx.Provider value={{ user, loading, signIn, register, applySession, signOut }}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
