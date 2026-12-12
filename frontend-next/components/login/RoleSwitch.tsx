"use client";

import { useRef, type KeyboardEvent } from "react";
import { ROLES, type RoleId } from "@/lib/auth-ui";

interface RoleSwitchProps {
  selectedRole: RoleId;
  onSelectRole: (role: RoleId) => void;
  disabled?: boolean;
}

export default function RoleSwitch({
  selectedRole,
  onSelectRole,
  disabled = false,
}: RoleSwitchProps) {
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeIndex = Math.max(
    0,
    ROLES.findIndex((r) => r.id === selectedRole)
  );

  function moveSelection(nextIdx: number) {
    const wrapped = (nextIdx + ROLES.length) % ROLES.length;
    const role = ROLES[wrapped];
    onSelectRole(role.id);
    radioRefs.current[wrapped]?.focus();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (disabled) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      moveSelection(idx + 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(idx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      moveSelection(0);
    } else if (e.key === "End") {
      e.preventDefault();
      moveSelection(ROLES.length - 1);
    }
  }

  return (
    <div
      className="radar-sw"
      role="radiogroup"
      aria-label="Sign in as"
    >
      <div className="radar-k">CHOOSE ROLE · PRESS 1, 2 OR 3</div>
      <div className="radar-track">
        <span
          className="radar-track-indicator"
          aria-hidden="true"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        />
        {ROLES.map((role, idx) => {
          const isActive = role.id === selectedRole;
          return (
            <button
              key={role.id}
              ref={(el) => {
                radioRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={isActive}
              tabIndex={isActive ? 0 : -1}
              disabled={disabled}
              onClick={() => onSelectRole(role.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`radar-opt ${isActive ? "is-active" : ""} focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--acc)] disabled:cursor-not-allowed disabled:opacity-70`}
            >
              <span className="radar-kc" aria-hidden="true">
                {role.keyHint}
              </span>
              <span className="min-w-0">
                <b>{role.label}</b>
                <span className="radar-opt-s">{role.shortDesc}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
