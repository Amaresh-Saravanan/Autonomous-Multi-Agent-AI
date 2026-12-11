import { MOCK_MODE } from "@/lib/api";

// Shown on every page when the build has NEXT_PUBLIC_MOCK_DATA=true. Fixed and
// click-through so it never shifts the h-screen console layout or blocks input.
export default function DemoBanner() {
  if (!MOCK_MODE) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] border-t border-(--sev-moderate)/40 bg-(--bg-surface)/90 py-1 text-center font-console-label-caps text-console-label-caps text-(--sev-moderate) uppercase backdrop-blur"
    >
      Demo data. Not connected to live sources.
    </div>
  );
}
