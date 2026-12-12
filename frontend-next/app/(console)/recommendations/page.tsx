import { Suspense } from "react";
import RecommendationsPage from "@/components/RecommendationsPage";

export default function Recommendations() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-(--ar-muted)">Loading…</div>}>
      <RecommendationsPage />
    </Suspense>
  );
}
