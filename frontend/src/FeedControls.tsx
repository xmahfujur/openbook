import { tr } from "./translate";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, Minus, Check } from "lucide-react";
import { TopicPicker } from "./TopicPicker";
import type { Account } from "./common";
import { api } from "./api";
import { State, useData } from "./common";
import "./feedControls.css";

const reasons: Record<string, string> = {
  sponsored:
    "This author requested promotion and a publisher approved the campaign. An eligible campaign is selected at random.",
  mood: "This post matches the mood you picked.",
  mix: "Your feed controls give this source more weight.",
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

    notice: mutation.error ? (
      <div role="alert" className="feedbackNote">
        {mutation.error.message}
        <button onClick={() => mutation.reset()}>{tr("Dismiss")}</button>
      </div>
    ) : (
      last && (
        <div className="feedbackNote" role="status">
          {last.choice === "more"
            ? tr("We’ll show more like this.")
            : tr("We’ll show fewer like this.")}
          <button
            disabled={mutation.isPending}
            onClick={() => {
              mutation.mutate(
                { id: last.id, choice: last.previous || "undo" },
                { onSuccess: () => remember(undefined) },
              );
            }}
          >
            {tr("Undo")}
          </button>
          <button onClick={() => remember(undefined)}>{tr("Done")}</button>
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
      <summary>{tr("Why this post?")}</summary>
      <p>{tr(reasons[post.reason] || reasons.recent)}</p>
      <small>
        Recency, conversations, topics and your feedback influence this order.
        Viewing time and carousel activity can also help.{" "}
        <a href="/settings/privacy">Manage signals</a>
      </small>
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
            {choice === "more"
              ? tr("Show more like this")
              : tr("Show less like this")}
          </button>
        ))}
      </div>
    </details>
  );
}

export function Interests({ onDone }: { onDone?: () => void }) {
  const { data, error } = useData<Settings>("/feed/preferences");
  const client = useQueryClient();
  const refresh = useRefresh();
  const [selection, select] = useState<string[]>();
  const topics = selection ?? data?.topics ?? [];
  const save = useMutation({
    mutationFn: (reset: boolean) =>
      reset
        ? api("/feed/reset", "POST")
        : api("/feed/preferences", "PUT", { topics }),
    onSuccess: async (_, reset) => {
      const picks = reset ? [] : topics;
      client.setQueryData(["/feed/preferences"], { ...data, topics: picks });
      select(undefined);
      await client.cancelQueries({ queryKey: ["/me"] });
      client.setQueryData<Account>(["/me"], (me) =>
        me ? { ...me, has_interests: picks.length > 0 } : me,
      );
      void refresh();
      onDone?.();
    },
  });
  if (!data) return <State error={error} />;
  return (
    <section className="interestPanel">
      <h3>{tr("Choose your interests")}</h3>
      <p>
        {tr(
          "Pick topics you’d like to see in your feed. You can change these anytime in Settings.",
        )}
      </p>
      <TopicPicker
        options={data.options}
        topics={topics}
        disabled={save.isPending}
        select={(next) => {
          save.reset();
          select(next);
        }}
      />
      <p>
        {tr(
          "Only you can see your picks. Reactions, saves, comments and shares also guide your feed.",
        )}
      </p>
      {save.error && <p role="alert">{save.error.message}</p>}
      {save.isSuccess && (
        <p role="status">
          {save.variables
            ? tr("Learning reset. Choose topics to start again.")
            : tr("Interests saved.")}
        </p>
      )}
      <div className="row wrap">
        {!onDone && (
          <button
            disabled={save.isPending}
            onClick={() => {
              if (
                confirm(
                  tr(
                    "Clear interests and feed feedback? Your likes, saves, shares and comments will stay.",
                  ),
                )
              )
                save.mutate(true);
            }}
          >
            {tr("Reset learning")}
          </button>
        )}
        <button
          className="accent ml-auto"
          disabled={save.isPending || topics.length === 0}
          onClick={() => save.mutate(false)}
        >
          {save.isPending ? tr("Saving…") : tr("Save interests")}
        </button>
      </div>
    </section>
  );
}
