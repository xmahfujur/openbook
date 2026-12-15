import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  SlidersHorizontal,
  Plus,
  Minus,
  Check,
  Sparkles,
  Clock3,
} from "lucide-react";
import { api } from "./api";
import { State, useData } from "./common";
import "./feedControls.css";

const reasons: Record<string, string> = {
  recent: "This is one of the more recent posts available to you.",
  popular: "Other members have reacted or commented on this post.",
  author: "You’ve interacted with this person’s posts before.",
  interest: "This matches topics or words in posts you’ve interacted with.",
  format: "You’ve shown interest in this type of post.",
  network: "This is from a friend or someone you follow.",
  chosen: "This matches one of your selected interests.",
  own: "You shared this post.",
  more: "You asked to see more posts like this.",
  less: "You asked to see fewer posts like this, so it moved down your feed.",
};

export type Choice = "more" | "less" | "undo";
type Decision = { id: string; choice: Choice; previous?: Choice };
type Settings = { options: string[]; topics: string[] };

function useRefresh() {
  const client = useQueryClient();
  return () =>
    client.invalidateQueries({
      predicate: ({ queryKey: [key] }) =>
        typeof key === "string" && key.startsWith("/feed?"),
    });
}

export function useFeedFeedback() {
  const refresh = useRefresh();
  const [last, remember] = useState<Decision>();
  const mutation = useMutation({
    mutationFn: ({ id, choice }: Decision) =>
      api("/posts/" + id + "/feedback", "PUT", { choice }),
    onSuccess: async (_, decision) => {
      remember(decision.choice === "undo" ? undefined : decision);
      await refresh();
    },
  });
  return {
    choose: mutation.mutate,
    pending: mutation.isPending,
    clear: () => {
      remember(undefined);
      mutation.reset();
    },
    notice: mutation.error ? (
      <div role="alert" className="feedbackNote">
        {mutation.error.message}
        <button onClick={() => mutation.reset()}>Dismiss</button>
      </div>
    ) : (
      last && (
        <div className="feedbackNote" role="status">
          {last.choice === "more"
            ? "We’ll show more like this."
            : "We’ll show fewer like this."}
          <button
            disabled={mutation.isPending}
            onClick={() => {
              mutation.mutate(
                { id: last.id, choice: last.previous || "undo" },
                { onSuccess: () => remember(undefined) },
              );
            }}
          >
            Undo
          </button>
          <button onClick={() => remember(undefined)}>Done</button>
        </div>
      )
    ),
  };
}

export function Why({
  post,
  feedback,
}: {
  post: { id: string; reason?: string | null; feedback?: Choice | null };
  feedback: ReturnType<typeof useFeedFeedback>;
}) {
  if (!post.reason || post.reason === "own") return null;
  return (
    <details className="rankingReason">
      <summary>Why this post?</summary>
      <p>{reasons[post.reason] || reasons.recent}</p>
      <div className="row wrap">
        {(["more", "less"] as const).map((choice) => (
          <button
            key={choice}
            aria-pressed={post.feedback === choice}
            disabled={feedback.pending}
            onClick={() =>
              feedback.choose({
                id: post.id,
                choice: post.feedback === choice ? "undo" : choice,
                previous: post.feedback || undefined,
              })
            }
          >
            {post.feedback === choice ? (
              <Check />
            ) : choice === "more" ? (
              <Plus />
            ) : (
              <Minus />
            )}
            {choice === "more" ? "Show more like this" : "Show less like this"}
          </button>
        ))}
      </div>
    </details>
  );
}

function Interests({ done }: { done: () => void }) {
  const { data, error } = useData<Settings>("/feed/preferences");
  const [selection, select] = useState<string[]>();
  const client = useQueryClient();
  const refresh = useRefresh();
  const topics = selection ?? data?.topics ?? [];
  const save = useMutation({
    mutationFn: (reset: boolean) =>
      reset
        ? api("/feed/reset", "POST")
        : api("/feed/preferences", "PUT", { topics }),
    onSuccess: async (_, reset) => {
      client.setQueryData(["/feed/preferences"], {
        ...data,
        topics: reset ? [] : topics,
      });
      await refresh();
      done();
    },
  });
  if (!data) return <State error={error} />;
  return (
    <div className="interestPanel">
      <h4>Choose your interests</h4>
      <p>
        Your picks guide Home, Friends and Discover. We also learn from
        reactions, saves, shares, comments and feed feedback.
      </p>
      <div className="row wrap topicChoices">
        {data.options.map((topic) => {
          const active = topics.includes(topic);
          return (
            <button
              key={topic}
              aria-pressed={active}
              disabled={save.isPending}
              onClick={() =>
                select(
                  active
                    ? topics.filter((t) => t !== topic)
                    : [...topics, topic],
                )
              }
            >
              {active && <Check />}
              {topic}
            </button>
          );
        })}
      </div>
      <p>
        Only you can see your picks. Private messages and searches aren’t used.
      </p>
      {save.error && <p role="alert">{save.error.message}</p>}
      <div className="row wrap">
        <button
          disabled={save.isPending}
          onClick={() => {
            if (
              confirm(
                "Clear selected topics and feedback, and start learning again from now? Your likes, saves, shares and comments will stay.",
              )
            )
              save.mutate(true);
          }}
        >
          Reset learning
        </button>
        <button
          className="accent ml-auto"
          disabled={save.isPending}
          onClick={() => save.mutate(false)}
        >
          Save interests
        </button>
      </div>
    </div>
  );
}

export function FeedControls({
  home,
  latest,
  setLatest,
  friends,
  setFriends,
  onSave,
}: {
  home: boolean;
  latest: boolean;
  setLatest: (v: boolean) => void;
  friends: boolean;
  setFriends: (v: boolean) => void;
  onSave: () => void;
}) {
  const [open, toggle] = useState(false);
  return (
    <section className="panel feedControls" aria-label="Feed preferences">
      <div className="row wrap">
        <button aria-pressed={!latest} onClick={() => setLatest(false)}>
          <Sparkles />
          For you
        </button>
        <button aria-pressed={latest} onClick={() => setLatest(true)}>
          <Clock3 />
          Latest
        </button>
        <button
          className="ml-auto"
          aria-label="Interests"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <SlidersHorizontal />
          Interests
        </button>
      </div>
      {home && (
        <label className="friendFilter">
          <input
            type="checkbox"
            checked={friends}
            onChange={(e) => setFriends(e.target.checked)}
          />
          Friends only
        </label>
      )}
      {open && (
        <Interests
          done={() => {
            toggle(false);
            setLatest(false);
            onSave();
          }}
        />
      )}
    </section>
  );
}
