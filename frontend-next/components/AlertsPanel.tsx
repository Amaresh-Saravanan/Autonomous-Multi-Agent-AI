"use client";

import { AnimatePresence } from "framer-motion";
import RecCard from "./RecCard";
import type { Recommendation } from "@/lib/types";

// A recommendation shows in Alerts while it is pending and at least moderate.
export function isAlert(r: Recommendation): boolean {
  return r.severity >= 0.5 && r.status === "pending";
}

export default function AlertsPanel({
  recommendations,
  onDecided,
}: {
  recommendations: Recommendation[];
  onDecided: (updated: Recommendation) => void;
}) {
  const alerts = recommendations
    .filter(isAlert)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  if (alerts.length === 0) {
    return (
      <div className="font-console-body-sm text-console-body-sm text-console-on-surface-variant">
        No pending alerts.
      </div>
    );
  }

  return (
    <div>
      <AnimatePresence initial={false}>
        {alerts.map((rec, i) => (
          <RecCard key={rec.rec_id} rec={rec} index={i} onDecided={onDecided} />
        ))}
      </AnimatePresence>
    </div>
  );
}
