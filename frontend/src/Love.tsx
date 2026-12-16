import { tr } from "./translate";
import { Heart } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useAction } from "./common";
import type { Post } from "./Feed";

// One activation opens the viewer, two on the same tile select Love.
// Keyboard activation is immediate. A second Love never removes a reaction.
export function useLove(posts: Post[]) {
  const { run, notice } = useAction();
  const tap = useRef<{ id: string; timer: number } | undefined>(undefined);
  const [burst, show] = useState<{ id: string }>();
  const timer = useRef(0);
  useEffect(
    () => () => {
      clearTimeout(tap.current?.timer);
      clearTimeout(timer.current);
    },
    [],
  );
  function activate(e: MouseEvent, id: string, open?: () => void) {
    const post = posts.find((p) => p.images.includes(id));
    if (!post?.id || e.detail === 0) {
      open?.();
      return;
    }
    if (tap.current?.id === id) {
      clearTimeout(tap.current.timer);
      tap.current = undefined;
      show({ id });
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => show(undefined), 760);
      if (post.reaction !== "love")
        run("/posts/" + post.id + "/reaction/love", "PUT");
      return;
    }
    clearTimeout(tap.current?.timer);
    tap.current = {
      id,
      timer: window.setTimeout(() => {
        tap.current = undefined;
        open?.();
      }, 280),
    };
  }
  function heart(id: string) {
    return burst?.id === id ? (
      <span className="loveBurst" role="status" aria-label={tr("Love")}>
        <Heart fill="currentColor" />
      </span>
    ) : null;
  }
  return { activate, heart, notice };
}
