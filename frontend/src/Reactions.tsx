import { tr } from "./translate";
import { useEffect, useId, useRef, useState } from "react";
import { ThumbsUp } from "lucide-react";

const names: Record<string, string> = {
  like: "Like",
  love: "Love",
  laugh: "Haha",
  wow: "Wow",
  sad: "Cry",
};
const colors: Record<string, string[]> = {
  like: ["#60d4ff", "#1764ee", "#1238be"],
  love: ["#ff91a1", "#f52a62", "#c31949"],
};

export function Art({ kind }: { kind: string }) {
  const id = useId().replace(/[^a-zA-Z0-9_]/g, "");
  const [a, b, c] = colors[kind] || ["#fff69b", "#ffcb35", "#ff9021"];
  return (
    <svg className="reactionArt" aria-hidden="true" viewBox="0 0 48 48">
      <defs>
        <radialGradient id={id} cx=".4" cy=".23" r=".8">
          <stop stopColor={a} />
          <stop offset=".75" stopColor={b} />
          <stop offset="1" stopColor={c} />
        </radialGradient>
      </defs>
      <circle cx="24" cy="24" r="23" fill={"url(#" + id + ")"} />
      <path
        d="M9 13Q15 4 26 5"
        stroke="white"
        strokeWidth="2.4"
        opacity=".36"
        fill="none"
        strokeLinecap="round"
      />
      {kind === "like" ? (
        <g fill="white" transform="rotate(-9 24 24)">
          <rect x="9" y="21" width="6" height="15" rx="2" />
          <path d="M17 22c7-6 6-9 7-12 1-3 6-1 5 5l-1 5h8c3 0 4 3 3 6l-3 8q-1 3-5 3H20q-3 0-3-3z" />
        </g>
      ) : kind === "love" ? (
        <path
          d="M24 39C21 36 8 28 8 20 8 11 18 8 24 16 30 8 40 11 40 20 40 28 27 36 24 39"
          fill="white"
        />
      ) : (
        <g fill="#462019" strokeLinecap="round" strokeLinejoin="round">
          <g fill="#ff7857" opacity=".55">
            <ellipse cx="9" cy="26" rx="5" ry="3" />
            <ellipse cx="39" cy="26" rx="5" ry="3" />
          </g>
          {kind === "laugh" ? (
            <>
              <path
                d="m12 14 7 4-8 2m25-6-7 4 8 2"
                fill="none"
                stroke="#49201a"
                strokeWidth="3.4"
              />
              <path d="M9 24Q24 27 39 24C37 44 11 44 9 24" />
              <path d="M12 25Q24 27 36 25L34 29Q24 31 14 29" fill="#fff" />
              <path d="M16 36Q24 30 32 36Q24 42 16 36" fill="#ff6274" />
            </>
          ) : kind === "wow" ? (
            <>
              <path
                d="M10 13q2-4 7-3m14 0q5-1 7 3"
                fill="none"
                stroke="#6f3617"
                strokeWidth="2.4"
              />
              {[15, 33].map((x) => (
                <g key={x}>
                  <ellipse cx={x} cy="20" rx="3.3" ry="4.8" />
                  <circle cx={x - 1} cy="18" r="1.2" fill="#fff" />
                </g>
              ))}
              <ellipse cx="24" cy="34" rx="6" ry="7.5" />
              <path d="M20 39q4-5 8 0-4 4-8 0" fill="#f37177" />
            </>
          ) : (
            <>
              <path
                d="M10 16q6 0 8-5m12 0q2 5 8 5M17 36q7-8 14 0"
                stroke="#582a1c"
                strokeWidth="2.8"
                fill="none"
              />
              <ellipse cx="15" cy="22" rx="3" ry="3.8" />
              <ellipse cx="33" cy="22" rx="3" ry="3.8" />
              <path
                d="M11 25Q1 39 11 39T11 25"
                fill="#36a7ff"
                stroke="#1672eb"
                strokeWidth="1.1"
              />
              <path
                d="M9 35q-1-2 1-4"
                stroke="white"
                strokeWidth="2"
                fill="none"
              />
            </>
          )}
        </g>
      )}
    </svg>
  );
}

export function Totals({ counts }: { counts: Record<string, number> }) {
  return (
    <div className="reactionTotals">
      {Object.entries(counts)
        .filter(([k, n]) => names[k] && n > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => (
          <span
            key={k}
            aria-label={tr(names[k]) + " " + n}
            title={tr(names[k])}
          >
            <Art kind={k} />
            {n}
          </span>
        ))}
    </div>
  );
}

export function Reactions({
  value,
  choose,
  pending,
}: {
  value: string | null;
  choose: (kind: string) => void;
  pending: boolean;
}) {
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        toggle(false);
        button.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={root} className="reactionAnchor">
      <button
        ref={button}
        disabled={pending}
        aria-expanded={open}
        aria-label={
          value
            ? tr("Change reaction, ") + tr(names[value])
            : tr("React to post")
        }
        onClick={() => toggle(!open)}
      >
        {value ? <Art key={value} kind={value} /> : <ThumbsUp />}
        <span>{value ? tr(names[value]) : tr("Like")}</span>
      </button>
      {open && (
        <div
          role="group"
          aria-label={tr("Choose a reaction")}
          className="reactionPalette"
        >
          {Object.entries(names).map(([k, name]) => (
            <button
              key={k}
              type="button"
              aria-label={tr(name)}
              aria-pressed={value === k}
              onClick={() => {
                choose(k === value ? "none" : k);
                toggle(false);
                button.current?.focus();
              }}
            >
              <Art kind={k} />
              {tr(name)}
            </button>
          ))}
          {value && (
            <button
              className="clearReaction"
              onClick={() => {
                choose("none");
                toggle(false);
                button.current?.focus();
              }}
            >
              {tr("Remove reaction")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
