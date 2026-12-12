"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AUTH_EXPIRED_EVENT,
  MOCK_MODE,
  demoLogin,
  login as apiLogin,
  type DemoRole,
  type LoginResult,
} from "./api";
import DemoBanner from "@/components/DemoBanner";
import type { CurrentUser } from "./types";

interface AuthContextValue {
  token: string | null;
  user: CurrentUser | null;
  sessionExpired: boolean;
  loginError: string | null;
  commitSession: (result: LoginResult, remember: boolean) => void;
  login: (email: string, password: string, remember?: boolean) => Promise<void>;
  // Demo mode only (NEXT_PUBLIC_MOCK_DATA=true): signs in as a role with no backend.
  loginDemo: (role: DemoRole, remember?: boolean) => void;
  logout: () => void;
  markPasswordChanged: (newAccessToken?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const TOKEN_KEY = "authToken";
const USER_KEY = "currentUser";
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

function readFromStorage(storage: Storage): { token: string; user: CurrentUser } | null {
  try {
    const token = storage.getItem(TOKEN_KEY);
    const raw = storage.getItem(USER_KEY);
    if (!token || !raw) return null;
    const user = JSON.parse(raw) as CurrentUser;
    // Drop sessions whose JWT has already expired (exp is epoch seconds).
    if (!user.exp || user.exp * 1000 <= Date.now()) return null;
    return { token, user };
  } catch {
    return null;
  }
}

function readSession(): { token: string; user: CurrentUser; remember: boolean } | null {
  if (typeof window === "undefined") return null;
  const persistent = readFromStorage(window.localStorage);
  if (persistent) return { ...persistent, remember: true };
  const ephemeral = readFromStorage(window.sessionStorage);
  if (ephemeral) return { ...ephemeral, remember: false };
  return null;
}

function clearStorage(storage: Storage) {
  try {
    storage.removeItem(TOKEN_KEY);
    storage.removeItem(USER_KEY);
  } catch {
    /* storage unavailable (private mode) — nothing to clear */
  }
}

function clearSession() {
  if (typeof window === "undefined") return;
  clearStorage(window.localStorage);
  clearStorage(window.sessionStorage);
}

function writeSession(accessToken: string, nextUser: CurrentUser, remember: boolean) {
  if (typeof window === "undefined") return;
  clearSession();
  const target = remember ? window.localStorage : window.sessionStorage;
  try {
    target.setItem(TOKEN_KEY, accessToken);
    target.setItem(USER_KEY, JSON.stringify(nextUser));
  } catch {
    /* storage unavailable — session lasts until reload */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const rememberRef = useRef(true);

  // Storage only exists client-side, so the session is restored after mount.
  useEffect(() => {
    const session = readSession();
    if (session) {
      rememberRef.current = session.remember;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setToken(session.token);
      setUser(session.user);
    } else {
      clearSession();
    }
    setHydrated(true);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setSessionExpired(false);
    setToken(null);
    setUser(null);
  }, []);

  const expireSession = useCallback(() => {
    clearSession();
    setSessionExpired(true);
    setToken(null);
    setUser(null);
  }, []);

  // The API client signals a 401 (or idle timer fires); drop the session so
  // the console layout redirects to /login?expired=1&next=<path>.
  useEffect(() => {
    window.addEventListener(AUTH_EXPIRED_EVENT, expireSession);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, expireSession);
  }, [expireSession]);

  // Expire on the JWT's own clock.
  useEffect(() => {
    if (!user) return;
    const ms = user.exp * 1000 - Date.now();
    const id = setTimeout(() => {
      window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
    }, Math.min(Math.max(ms, 0), 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [user]);

  // Idle logout after 30 minutes of no mouse, key, touch, or scroll activity.
  useEffect(() => {
    if (!user) return;
    let timerId: number | null = null;
    let lastReset = Date.now();

    const resetTimer = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
      }, IDLE_TIMEOUT_MS);
    };

    const onActivity = () => {
      const now = Date.now();
      if (now - lastReset < 1000) return;
      lastReset = now;
      resetTimer();
    };

    resetTimer();
    const events: Array<keyof WindowEventMap> = [
      "mousemove",
      "mousedown",
      "keydown",
      "touchstart",
      "scroll",
    ];
    for (const ev of events) {
      window.addEventListener(ev, onActivity, { passive: true });
    }
    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      for (const ev of events) {
        window.removeEventListener(ev, onActivity);
      }
    };
  }, [user]);

  const commitSession = useCallback((result: LoginResult, remember: boolean) => {
    rememberRef.current = remember;
    writeSession(result.accessToken, result.user, remember);
    setSessionExpired(false);
    setToken(result.accessToken);
    setUser(result.user);
    setLoginError(null);
  }, []);

  const login = useCallback(
    async (email: string, password: string, remember = true) => {
      try {
        const result = await apiLogin(email.trim(), password);
        commitSession(result, remember);
      } catch {
        setLoginError("Sign-in failed — check your email and password.");
      }
    },
    [commitSession]
  );

  const loginDemo = useCallback(
    (role: DemoRole, remember = true) => {
      if (!MOCK_MODE) return;
      const result = demoLogin(role);
      commitSession(result, remember);
    },
    [commitSession]
  );

  const markPasswordChanged = useCallback(
    (newAccessToken?: string) => {
      if (newAccessToken) setToken(newAccessToken);
      setUser((u) => {
        if (!u) return u;
        const next = { ...u, mustChangePassword: false };
        const activeToken = newAccessToken ?? token;
        if (activeToken) {
          writeSession(activeToken, next, rememberRef.current);
        } else {
          try {
            const target = rememberRef.current ? window.localStorage : window.sessionStorage;
            target.setItem(USER_KEY, JSON.stringify(next));
          } catch {
            /* storage unavailable */
          }
        }
        return next;
      });
    },
    [token]
  );

  if (!hydrated) return null;

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        sessionExpired,
        loginError,
        commitSession,
        login,
        loginDemo,
        logout,
        markPasswordChanged,
      }}
    >
      {children}
      <DemoBanner />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
