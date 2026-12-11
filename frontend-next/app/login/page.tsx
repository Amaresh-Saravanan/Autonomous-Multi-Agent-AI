"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import RadarBackdrop from "@/components/login/RadarBackdrop";
import RoleSwitch from "@/components/login/RoleSwitch";
import TerminalStates, {
  type TerminalErrorState,
  type TerminalPhase,
} from "@/components/login/TerminalStates";
import {
  LoginApiError,
  MOCK_MODE,
  login as apiLogin,
  type LoginResult,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  ROLES,
  ROLE_BY_ID,
  resolveNextLabel,
  roleHomeRoute,
  safeNextPath,
  type RoleId,
} from "@/lib/auth-ui";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function formatCredentialError(attemptsLeft?: number): string {
  const base = "Invalid credentials. Check your email and password and try again.";
  if (typeof attemptsLeft !== "number") return base;
  return `${base} ${attemptsLeft} ${attemptsLeft === 1 ? "try" : "tries"} left.`;
}

function LoginPageContent() {
  const { user, commitSession, loginDemo } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();

  const expiredParam = searchParams.get("expired") === "1";
  const nextParam = safeNextPath(searchParams.get("next"));
  const expiredNextLabel = resolveNextLabel(nextParam);

  const [selectedRole, setSelectedRole] = useState<RoleId>("admin");
  const [flashTick, setFlashTick] = useState(0);
  const [phase, setPhase] = useState<TerminalPhase>("form");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [errorState, setErrorState] = useState<TerminalErrorState | null>(null);

  const [lockTotal, setLockTotal] = useState(0);
  const [lockRemaining, setLockRemaining] = useState(0);
  const unlockAtRef = useRef<number | null>(null);

  const [signingStep, setSigningStep] = useState(0);
  const [signingTargetLabel, setSigningTargetLabel] = useState("Command");
  const [pendingSession, setPendingSession] = useState<LoginResult | null>(null);
  const [tempPassword, setTempPassword] = useState("");

  const stepTimersRef = useRef<number[]>([]);

  const clearStepTimers = useCallback(() => {
    for (const id of stepTimersRef.current) window.clearTimeout(id);
    stepTimersRef.current = [];
  }, []);

  useEffect(() => () => clearStepTimers(), [clearStepTimers]);

  // Redirect authenticated users by their real role (or back to ?next= after expiry).
  useEffect(() => {
    if (!user) return;
    router.replace(nextParam ?? roleHomeRoute(user.role));
  }, [user, nextParam, router]);

  const selectRole = useCallback(
    (nextRole: RoleId) => {
      if (phase === "signing_in" || phase === "mismatch" || phase === "first_login") {
        return;
      }
      if (nextRole !== selectedRole) {
        setSelectedRole(nextRole);
        setFlashTick((n) => n + 1);
      }
    },
    [phase, selectedRole]
  );

  // Global 1 / 2 / 3 shortcuts when focus is not inside a form input.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      if (e.key === "1") selectRole("admin");
      else if (e.key === "2") selectRole("operator");
      else if (e.key === "3") selectRole("viewer");
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectRole]);

  // Live mm:ss lockout countdown that auto-recovers at 0.
  useEffect(() => {
    if (phase !== "locked" || unlockAtRef.current === null) return;
    const tick = () => {
      if (unlockAtRef.current === null) return;
      const remaining = Math.max(
        0,
        Math.ceil((unlockAtRef.current - Date.now()) / 1000)
      );
      setLockRemaining(remaining);
      if (remaining <= 0) {
        unlockAtRef.current = null;
        setPhase("form");
        setErrorState(null);
      }
    };
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [phase]);

  const finishSignIn = useCallback(
    (session: LoginResult) => {
      clearStepTimers();
      const targetRoute = nextParam ?? roleHomeRoute(session.user.role);
      const targetLabel =
        resolveNextLabel(targetRoute) ?? ROLE_BY_ID[session.user.role].landingLabel;
      setSigningTargetLabel(targetLabel);

      if (prefersReducedMotion()) {
        commitSession(session, remember);
        router.replace(targetRoute);
        return;
      }

      setPhase("signing_in");
      setSigningStep(2);
      const t1 = window.setTimeout(() => setSigningStep(3), 180);
      const t2 = window.setTimeout(() => {
        commitSession(session, remember);
        router.replace(targetRoute);
      }, 360);
      stepTimersRef.current = [t1, t2];
    },
    [clearStepTimers, commitSession, nextParam, remember, router]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (phase === "locked" || phase === "signing_in") return;

    clearStepTimers();
    setErrorState(null);
    const chosenMeta = ROLE_BY_ID[selectedRole];
    setSigningTargetLabel(expiredNextLabel ?? chosenMeta.landingLabel);
    setSigningStep(0);
    setPhase("signing_in");

    const stepHintTimer = window.setTimeout(() => {
      setSigningStep((s) => (s < 1 ? 1 : s));
    }, 150);
    stepTimersRef.current = [stepHintTimer];

    try {
      const result = await apiLogin(email.trim(), password, selectedRole);
      clearStepTimers();

      const targetLabel =
        expiredNextLabel ?? ROLE_BY_ID[result.user.role].landingLabel;
      setSigningTargetLabel(targetLabel);

      // Hold the token in memory until role mismatch & first-login password change clear.
      if (result.user.role !== selectedRole) {
        setPendingSession(result);
        setTempPassword(password);
        setSigningStep(1);
        if (prefersReducedMotion()) {
          setPhase("mismatch");
        } else {
          const t = window.setTimeout(() => setPhase("mismatch"), 160);
          stepTimersRef.current = [t];
        }
        return;
      }

      if (result.user.mustChangePassword) {
        setPendingSession(result);
        setTempPassword(password);
        setPhase("first_login");
        return;
      }

      finishSignIn(result);
    } catch (err) {
      clearStepTimers();
      if (err instanceof LoginApiError) {
        if (err.code === "locked") {
          const seconds = err.retryAfterSeconds ?? 900;
          unlockAtRef.current = Date.now() + seconds * 1000;
          setLockTotal(seconds);
          setLockRemaining(seconds);
          setPhase("locked");
          return;
        }
        if (err.code === "invalid_credentials") {
          setPhase("form");
          setErrorState({
            message: formatCredentialError(err.attemptsLeft),
            markFieldsInvalid: true,
          });
          return;
        }
        setPhase("form");
        setErrorState({
          message: err.message,
          markFieldsInvalid: false,
        });
        return;
      }
      setPhase("form");
      setErrorState({
        message: "Sign-in failed. Please try again.",
        markFieldsInvalid: false,
      });
    }
  }

  function handleConfirmMismatch() {
    if (!pendingSession) return;
    const realRole = pendingSession.user.role;
    setSelectedRole(realRole);
    setFlashTick((n) => n + 1);
    if (pendingSession.user.mustChangePassword) {
      setPhase("first_login");
      return;
    }
    const sessionToCommit = pendingSession;
    setPendingSession(null);
    setTempPassword("");
    finishSignIn(sessionToCommit);
  }

  function handleChooseDifferentRole() {
    setPendingSession(null);
    setTempPassword("");
    setPassword("");
    setErrorState(null);
    setPhase("form");
  }

  function handleUseAnotherAccount() {
    setPendingSession(null);
    setTempPassword("");
    setEmail("");
    setPassword("");
    setErrorState(null);
    setPhase("form");
  }

  function handlePasswordChanged(newAccessToken?: string) {
    if (!pendingSession) return;
    const updatedSession: LoginResult = {
      accessToken: newAccessToken ?? pendingSession.accessToken,
      user: {
        ...pendingSession.user,
        mustChangePassword: false,
      },
    };
    setPendingSession(null);
    setTempPassword("");
    setPassword("");
    finishSignIn(updatedSession);
  }

  function handleDemoSignIn(role: RoleId) {
    if (!MOCK_MODE) return;
    if (role !== selectedRole) {
      setSelectedRole(role);
      setFlashTick((n) => n + 1);
    }
    loginDemo(role, remember);
    router.replace(nextParam ?? roleHomeRoute(role));
  }

  if (user) return null;

  const activeMeta = ROLE_BY_ID[selectedRole];
  const switchDisabled =
    phase === "signing_in" || phase === "mismatch" || phase === "first_login";

  return (
    <main
      className="radar-pg"
      style={{ "--acc": activeMeta.accent } as CSSProperties}
    >
      <RadarBackdrop flashTick={flashTick} />

      <div className="radar-layout">
        <header className="radar-stage">
          <Link
            href="/"
            className="radar-brand focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--acc)]"
          >
            <svg
              width="26"
              height="26"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M2 12h4l2-6 3 12 3-9 2 3h6" />
            </svg>
            <span>EOC Console</span>
          </Link>

          <div className="radar-k mt-6 lg:mt-[56px]">SIGNING IN AS</div>

          <div className="radar-big" aria-live="polite">
            {ROLES.map((role) => (
              <div
                key={role.id}
                className={`radar-big-item ${role.id === selectedRole ? "is-active" : ""}`}
                aria-hidden={role.id !== selectedRole}
              >
                {role.label}
              </div>
            ))}
          </div>

          <div className="radar-desc">
            {ROLES.map((role) => (
              <div
                key={role.id}
                className={`radar-desc-item ${role.id === selectedRole ? "is-active" : ""}`}
                aria-hidden={role.id !== selectedRole}
              >
                {role.fullDesc}
              </div>
            ))}
          </div>
        </header>

        <RoleSwitch
          selectedRole={selectedRole}
          onSelectRole={selectRole}
          disabled={switchDisabled}
        />

        <TerminalStates
          phase={phase}
          selectedRole={selectedRole}
          mockMode={MOCK_MODE}
          email={email}
          password={password}
          remember={remember}
          onEmailChange={(v) => {
            setEmail(v);
            if (errorState?.markFieldsInvalid) setErrorState(null);
          }}
          onPasswordChange={(v) => {
            setPassword(v);
            if (errorState?.markFieldsInvalid) setErrorState(null);
          }}
          onRememberChange={setRemember}
          onSubmit={handleSubmit}
          onDemoSignIn={handleDemoSignIn}
          errorState={errorState}
          expiredNextLabel={expiredNextLabel}
          isExpired={expiredParam}
          lockRemaining={lockRemaining}
          lockTotal={lockTotal}
          signingStep={signingStep}
          signingTargetLabel={signingTargetLabel}
          pendingSession={pendingSession}
          tempPassword={tempPassword}
          onConfirmMismatch={handleConfirmMismatch}
          onChooseDifferentRole={handleChooseDifferentRole}
          onUseAnotherAccount={handleUseAnotherAccount}
          onPasswordChanged={handlePasswordChanged}
        />

        <footer className="radar-status radar-k">
          <span>
            <i className="radar-dot" aria-hidden="true" />3 FEEDS LIVE · USGS ·
            OPEN-METEO · GDACS
          </span>
          <span>SECURE SESSION · ROLE CHECKED BY SERVER</span>
        </footer>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-[#0c0f16]" />}>
      <LoginPageContent />
    </Suspense>
  );
}
