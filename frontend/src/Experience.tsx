import { tr } from "./translate";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type TouchEvent as ReactTouch,
} from "react";
import { ArrowDown, LoaderCircle } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

const feeds = new Set(["/feed", "/discover", "/saved", "/search"]);
type Position = { y: number; post?: string; offset?: number };
export function useFeedPosition(path: string) {
  const saved = useRef(new Map<string, Position>());
  useLayoutEffect(() => {
    const original = history.scrollRestoration;
    history.scrollRestoration = "manual";
    return () => {
      history.scrollRestoration = original;
    };
  }, []);
  useLayoutEffect(() => {
    const positions = saved.current;
    const feed = feeds.has(path);
    if (path === "/login" || path === "/") positions.clear();
    const previous = positions.get(path);
    if (!previous?.y) window.scrollTo(0, 0);
    if (!feed) return;
    let restoring = !!previous?.y;
    let frame = 0;
    function remember() {
      if (restoring) return;
      const posts = document.querySelectorAll<HTMLElement>(
        ".center article[data-post]",
      );
      const anchor = Array.from(posts).find(
        (el) => el.getBoundingClientRect().bottom > 85,
      );
      positions.set(path, {
        y: window.scrollY,
        post: anchor?.dataset.post,
        offset: anchor?.getBoundingClientRect().top,
      });
    }
    function scroll() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(remember);
    }
    function restore() {
      if (!restoring || !previous) return;
      const anchor =
        previous.post &&
        Array.from(
          document.querySelectorAll<HTMLElement>(".center article[data-post]"),
        ).find((el) => el.dataset.post === previous.post);
      window.scrollTo(
        0,
        anchor
          ? window.scrollY +
              anchor.getBoundingClientRect().top -
              (previous.offset || 0)
          : previous.y,
      );
    }
    const observer =
      restoring && typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(restore)
        : null;
    function stop() {
      restoring = false;
      observer?.disconnect();
    }
    restore();
    const center = document.querySelector(".center");
    observer?.observe(center || document.body);
    const timeout = window.setTimeout(stop, 2500);
    const inputs = ["wheel", "pointerdown", "touchstart", "keydown"];
    inputs.forEach((event) =>
      window.addEventListener(event, stop, { passive: true }),
    );
    window.addEventListener("scroll", scroll, { passive: true });
    document.addEventListener("click", remember, true);
    return () => {
      window.clearTimeout(timeout);
      stop();
      cancelAnimationFrame(frame);
      inputs.forEach((event) => window.removeEventListener(event, stop));
      window.removeEventListener("scroll", scroll);
      document.removeEventListener("click", remember, true);
    };
  }, [path]);
}

export function PullRefresh() {
  const client = useQueryClient();
  const [distance, move] = useState(0);
  const [state, show] = useState<"idle" | "busy" | "error" | "done">("idle");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current!.parentElement!;
    let start: Touch | undefined,
      dy = 0,
      busy = false,
      timer = 0,
      active = true;
    function cancel() {
      start = undefined;
      dy = 0;
      move(0);
    }
    function begin(e: TouchEvent) {
      cancel();
      if (
        busy ||
        window.scrollY > 0 ||
        e.touches.length !== 1 ||
        document.querySelector("dialog[open]") ||
        (e.target as Element).closest("textarea,input,.slideTrack,select")
      )
        return;
      start = e.touches[0];
    }
    function pull(e: TouchEvent) {
      if (!start) return;
      const t = e.touches[0],
        delta = t.clientY - start.clientY;
      if (
        e.touches.length !== 1 ||
        delta < 0 ||
        Math.abs(t.clientX - start.clientX) > delta ||
        window.scrollY > 0 ||
        !e.cancelable
      )
        return cancel();
      e.preventDefault();
      if (delta < 6) return;
      show("idle");
      move((dy = Math.min(90, delta * 0.55)));
    }
    async function end() {
      const trigger = dy >= 54;
      cancel();
      if (!trigger || busy) return;
      busy = true;
      clearTimeout(timer);
      show("busy");
      try {
        if (!navigator.onLine) throw Error();
        await client.refetchQueries({ type: "active" }, { throwOnError: true });
        if (active) show("done");
      } catch {
        if (active) show("error");
      } finally {
        busy = false;
        if (active) timer = window.setTimeout(() => show("idle"), 1500);
      }
    }
    root.addEventListener("touchstart", begin, { passive: true });
    root.addEventListener("touchmove", pull, { passive: false });
    root.addEventListener("touchend", end);
    root.addEventListener("touchcancel", cancel);
    return () => {
      active = false;
      clearTimeout(timer);
      root.removeEventListener("touchstart", begin);
      root.removeEventListener("touchmove", pull);
      root.removeEventListener("touchend", end);
      root.removeEventListener("touchcancel", cancel);
    };
  }, [client]);
  return (
    <div
      ref={ref}
      className="pullRefresh"
      role="status"
      style={{ height: state === "idle" ? distance : 50 }}
    >
      {state === "busy" ? (
        <>
          <LoaderCircle />
          {tr("Refreshing…")}
        </>
      ) : state === "error" ? (
        tr("Couldn’t refresh")
      ) : state === "done" ? (
        tr("Up to date")
      ) : distance > 0 ? (
        <>
          <ArrowDown
            style={{ transform: distance >= 54 ? "rotate(180deg)" : "" }}
          />
          {distance >= 54 ? tr("Release to refresh") : tr("Pull to refresh")}
        </>
      ) : null}
    </div>
  );
}

export function useSwipe(step: (delta: number) => void, disabled = false) {
  const point = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart(e: ReactTouch) {
      const p = e.touches[0];
      if (
        (e.currentTarget as Element).matches(".messenger") &&
        !(e.target as Element).closest(".chatLog")
      ) {
        point.current = null;
        return;
      }
      point.current =
        disabled ||
        e.touches.length !== 1 ||
        (e.target as Element).closest(
          "textarea,input,dialog .viewList,.slideTrack,.chatForm",
        )
          ? null
          : { x: p.clientX, y: p.clientY };
    },
    onTouchCancel() {
      point.current = null;
    },
    onTouchEnd(e: ReactTouch) {
      const start = point.current;
      point.current = null;
      if (!start || disabled || e.touches.length) return;
      const p = e.changedTouches[0],
        dx = p.clientX - start.x;
      if (
        Math.abs(dx) > 54 &&
        Math.abs(dx) > Math.abs(p.clientY - start.y) * 1.7
      )
        step(dx < 0 ? 1 : -1);
    },
  };
}

export function SheetGrip({
  close,
  busy,
}: {
  close: () => void;
  busy: boolean;
}) {
  const start = useRef(0);
  function finish(el: HTMLElement, drop = false) {
    const sheet = el.closest("dialog")!;
    const dy = Number(sheet.dataset.dy);
    sheet.style.removeProperty("translate");
    delete sheet.dataset.dy;
    if (drop && !busy && dy > 72) close();
  }
  return (
    <div
      className="sheetGrip"
      aria-hidden="true"
      onPointerDown={(e) => {
        if (busy) return;
        start.current = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const el = e.currentTarget.closest("dialog")!;
        const dy = Math.max(0, e.clientY - start.current);
        el.dataset.dy = String(dy);
        el.style.translate = "0 " + dy + "px";
      }}
      onPointerUp={(e) => finish(e.currentTarget, true)}
      onPointerCancel={(e) => finish(e.currentTarget)}
    />
  );
}

export function Skeleton() {
  const [slow, set] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => set(true), 7000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="skeleton" role="status" aria-label={tr("Loading")}>
      <i />
      <i />
      <i />
      <i />
      <i />
      {slow && (
        <small>
          {tr("Loading OpenBook… The server may take a minute to start.")}
        </small>
      )}
    </div>
  );
}
