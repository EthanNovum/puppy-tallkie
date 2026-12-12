import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { Session as SupabaseSession } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import type { User } from "../lib/types";

export interface RegisterResult {
  /** True when Supabase has email confirmation enabled and no session exists yet. */
  needsEmailConfirmation: boolean;
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<RegisterResult>;
  loginWithMagicLink: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function toUser(session: SupabaseSession | null): User | null {
  if (!session?.user) return null;
  return {
    id: session.user.id,
    email: session.user.email ?? "",
  };
}

function translateAuthError(message: string): string {
  const mappings: [string, string][] = [
    ["Invalid login credentials", "邮箱或密码错误"],
    ["Email not confirmed", "邮箱还未验证，请先查收确认邮件"],
    ["User already registered", "该邮箱已注册"],
    ["Password should be at least", "密码至少 6 位"],
    ["Signups not allowed for this instance", "当前项目未开放注册"],
    ["Email rate limit exceeded", "邮件发送太频繁，请稍后再试"],
    ["For security purposes", "操作太频繁，请稍后再试"],
  ];
  for (const [needle, text] of mappings) {
    if (message.includes(needle)) return text;
  }
  return message;
}

function redirectTo(): string {
  return `${window.location.origin}/login`;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setUser(toUser(data.session));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    const { data: subscription } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        if (!active) return;
        setUser(toUser(session));
        setLoading(false);
      },
    );

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) throw new Error(translateAuthError(error.message));
  }, []);

  const register = useCallback(
    async (email: string, password: string): Promise<RegisterResult> => {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim().toLowerCase(),
        password,
        options: { emailRedirectTo: redirectTo() },
      });
      if (error) throw new Error(translateAuthError(error.message));
      return { needsEmailConfirmation: !data.session };
    },
    [],
  );

  const loginWithMagicLink = useCallback(async (email: string) => {
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: redirectTo() },
    });
    if (error) throw new Error(translateAuthError(error.message));
  }, []);

  const logout = useCallback(async () => {
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        console.warn("signOut failed:", translateAuthError(error.message));
      }
    } finally {
      // Clear the UI even if the network call failed; Supabase also clears
      // the local session in that case.
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, loading, login, register, loginWithMagicLink, logout }),
    [user, loading, login, register, loginWithMagicLink, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
