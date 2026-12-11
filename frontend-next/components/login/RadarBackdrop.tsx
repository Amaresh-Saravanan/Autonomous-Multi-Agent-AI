"use client";

const RADAR_BLIPS: ReadonlyArray<{ left: string; top: string }> = [
  { left: "62%", top: "30%" },
  { left: "71%", top: "55%" },
  { left: "40%", top: "70%" },
  { left: "28%", top: "36%" },
  { left: "54%", top: "80%" },
];

export default function RadarBackdrop({ flashTick }: { flashTick: number }) {
  return (
    <>
      <div className="radar-bg-clip" aria-hidden="true">
        <div className="radar-wash" />
        <div className="radar-scope">
          <svg viewBox="0 0 980 980" fill="none" style={{ stroke: "var(--acc)" }}>
            <circle cx="490" cy="490" r="470" strokeOpacity=".16" strokeDasharray="2 10" />
            <circle cx="490" cy="490" r="360" strokeOpacity=".2" />
            <circle cx="490" cy="490" r="250" strokeOpacity=".26" strokeDasharray="6 8" />
            <circle cx="490" cy="490" r="140" strokeOpacity=".34" />
            <circle cx="490" cy="490" r="48" strokeOpacity=".5" />
            <path d="M490 10V970M10 490H970" strokeOpacity=".14" />
            <path d="M150 150L830 830M830 150L150 830" strokeOpacity=".07" />
          </svg>
          <div className="radar-sweep" />
          {RADAR_BLIPS.map((pos, idx) => (
            <span
              key={idx}
              className="radar-blip"
              style={{ left: pos.left, top: pos.top }}
            />
          ))}
        </div>
        <div
          key={flashTick}
          className={flashTick > 0 ? "fl fl-active" : "fl"}
        />
      </div>
      <div className="radar-tl" aria-hidden="true" />
    </>
  );
}
