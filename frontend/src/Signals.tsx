import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { Link } from "react-router-dom";
import { useMe } from "./common";
import { ShieldCheck, ArrowUpRight } from "lucide-react";
import { tr } from "./translate";
import type { Post } from "./Feed";

export function useAttention(p: Post) {
  const ref = useRef<HTMLElement>(null);
  const own = useMe().person.id === p.author.id;
  const click = useRef(() => {});
  useEffect(() => {
    const el = ref.current;
    if (!el || own || !window.IntersectionObserver) return;
    let visible = false,
      start: number | null = null,
      elapsed = 0,
      last = 0,
      clicked = false;
    const slides = new Set<number>();
    function flush() {
      const seconds = Math.min(
        60,
        Math.round(
          (elapsed + (start == null ? 0 : performance.now() - start)) / 1000,
        ),
      );
      if (!clicked && (seconds < 1 || seconds === last)) return;
      last = seconds;
      void api("/attention/" + p.id, "POST", {
        seconds,
        slides: Math.min(10, slides.size),
        campaign: p.campaign,
        click: clicked,
      }).catch(() => {});
    }
    function toggle() {
      if (visible && !document.hidden) {
        start ??= performance.now();
      } else if (start != null) {
        elapsed += performance.now() - start;
        start = null;
        flush();
      }
    }
    click.current = () => {
      clicked = true;
      flush();
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible =
          entry.intersectionRatio >= 0.45 ||
          entry.intersectionRect.height >= innerHeight * 0.65;
        toggle();
      },
      { threshold: [0, 0.25, 0.45, 0.65, 1] },
    );
    observer.observe(el);
    const scan = (e: Event) => {
      const t = e.target as HTMLElement;
      if (t.classList?.contains("slideTrack") && t.clientWidth && visible) {
        slides.add(0);
        slides.add(Math.round(t.scrollLeft / t.clientWidth));
      }
    };
    el.addEventListener("scroll", scan, true);
    document.addEventListener("visibilitychange", toggle);
    const timer = setInterval(() => {
      if (visible && start != null && last < 60) flush();
    }, 15000);
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", scan, true);
      document.removeEventListener("visibilitychange", toggle);
      clearInterval(timer);
      flush();
    };
  }, [p.id, own, p.campaign]);
  return {
    ref,
    cta: p.destination && (
      <a
        className="obCta"
        rel="noopener noreferrer sponsored"
        target="_blank"
        href={p.destination}
        onClick={() => click.current()}
      >
        Visit sponsor · {new URL(p.destination).hostname}
        <ArrowUpRight />
      </a>
    ),
  };
}
export function orderKey(id: string) {
  return "openbook.latest." + id;
}
export function latest(id: string) {
  try {
    return localStorage.getItem(orderKey(id)) === "true";
  } catch {
    return false;
  }
}
export function Order() {
  const key = useMe().person.id;
  const [value, set] = useState(latest(key));
  return (
    <label className="obField">
      {tr("Feed order")}
      <select
        value={String(value)}
        onChange={(e) => {
          localStorage.setItem(orderKey(key), e.target.value);
          set(e.target.value === "true");
        }}
      >
        <option value="false">{tr("Personalized")}</option>
        <option value="true">{tr("Newest first")}</option>
      </select>
      <small>
        Newest first shows your network on Home and public posts on Discover.
      </small>
    </label>
  );
}
type Alert = {
  id: string;
  kind: string;
  body: string;
  appeal?: string;
  decision?: string;
};
export function Updates({
  full = false,
  silent = false,
}: {
  full?: boolean;
  silent?: boolean;
}) {
  const id = useMe().person.id;
  const { data, refetch } = useQuery({
    queryKey: ["pulse", id],
    queryFn: () => api<{ notices: Alert[]; remind: boolean }>("/pulse", "POST"),
    refetchInterval: silent ? 60000 : false,
    staleTime: 45000,
  });
  const [error, warn] = useState("");
  if (silent) return null;
  if (!data?.notices || (!data.notices.length && !data.remind)) return null;
  async function act(n: Alert, text: string) {
    if (!text) return;
    try {
      await api("/notices/" + n.id, "PUT", { text });
      await refetch();
    } catch (e) {
      warn((e as Error).message);
    }
  }
  return (
    <section className="panel obStack notices">
      <strong>
        <ShieldCheck /> OpenBook
      </strong>
      {data.remind && (
        <p>You reached your family screen time reminder. Take a break.</p>
      )}
      {data.notices.slice(0, full ? 20 : 1).map((n) => (
        <div key={n.id}>
          <p>
            {n.kind === "invite" ? (
              <Link to={"/hub/events/" + n.body.split(" · ").at(-1)}>
                {n.body.split(" · ").slice(0, -1).join(" · ")}
              </Link>
            ) : (
              n.body
            )}
          </p>
          {n.decision ? (
            <p>Review outcome · {n.decision}</p>
          ) : n.appeal ? (
            <small>Appeal submitted</small>
          ) : (
            ["warning", "spam"].includes(n.kind) && (
              <button
                onClick={() =>
                  act(n, prompt("Tell us why this needs review") || "")
                }
              >
                Appeal
              </button>
            )
          )}
          {n.kind !== "announcement" && (
            <button onClick={() => act(n, "dismiss")}>Dismiss</button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      {!full && <Link to="/notifications">View notifications</Link>}
    </section>
  );
}
