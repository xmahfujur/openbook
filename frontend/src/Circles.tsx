import { tr } from "./translate";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { CirclePlus, Pencil, Trash2 } from "lucide-react";
import { api } from "./api";
import { Avatar, State, useAction, useData, type Person } from "./common";

export type Circle = { id: string; name: string; members: string[] };
export function FriendsPicker({
  ids,
  change,
  max = 250,
}: {
  ids: string[];
  change: (ids: string[]) => void;
  max?: number;
}) {
  const [q, search] = useState("");
  const { data, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useInfiniteQuery({
      queryKey: ["circle-friends"],
      initialPageParam: 0,
      queryFn: ({ pageParam }) =>
        api<Person[]>("/people/friends?offset=" + pageParam),
      getNextPageParam: (rows, pages) =>
        rows.length === 40 ? pages.length * 40 : undefined,
    });
  const friends = data?.pages
    .flat()
    .filter((u) =>
      (u.name + " @" + u.username).toLowerCase().includes(q.toLowerCase()),
    );
  return (
    <div className="friendPick">
      <input
        type="search"
        placeholder={tr("Find a friend")}
        aria-label={tr("Find a friend")}
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      <small>
        {ids.length} {tr("of")} {max} {tr("selected")}
      </small>
      {!friends ? (
        <State error={error} />
      ) : (
        <div>
          {friends.map((u) => (
            <label key={u.id}>
              <Avatar user={u} />
              <span>
                {u.name}
                <small>@{u.username}</small>
              </span>
              <input
                type="checkbox"
                checked={ids.includes(u.id)}
                disabled={!ids.includes(u.id) && ids.length >= max}
                onChange={(e) =>
                  change(
                    e.target.checked
                      ? [...ids, u.id]
                      : ids.filter((id) => id !== u.id),
                  )
                }
              />
            </label>
          ))}
          {!friends.length && <small>{tr("No matching friends.")}</small>}
          {hasNextPage && (
            <button
              type="button"
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {tr("Load more friends")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
export function Circles() {
  const { data, error } = useData<Circle[]>("/spaces/circles");
  const [draft, set] = useState<Partial<Circle>>();
  const { run, notice, pending } = useAction();
  if (!data) return <State error={error} />;
  return (
    <>
      <p>
        {tr(
          "Use a circle as your audience in Post settings. Changing membership also changes access to earlier circle posts. Only you see the circle name and list.",
        )}
      </p>
      {draft ? (
        <form
          className="spaceForm"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              "/spaces/circles",
              "PUT",
              { ...draft, members: draft.members || [] },
              () => set(undefined),
            );
          }}
        >
          <label>
            {tr("Circle name")}
            <input
              required
              maxLength={50}
              placeholder={tr("Family, classmates, close friends…")}
              value={draft.name || ""}
              onChange={(e) => set({ ...draft, name: e.target.value })}
            />
          </label>
          <FriendsPicker
            ids={draft.members || []}
            change={(members) => set({ ...draft, members })}
          />
          <div className="row">
            <button type="button" onClick={() => set(undefined)}>
              {tr("Cancel")}
            </button>
            <button className="accent" disabled={pending}>
              {tr("Save circle")}
            </button>
          </div>
        </form>
      ) : (
        <>
          <button className="accent" onClick={() => set({})}>
            <CirclePlus /> {tr("New circle")}
          </button>
          {data.map((c) => (
            <div className="spaceRow" key={c.id}>
              <div>
                <b>{c.name}</b>
                <small>
                  {c.members.length} {tr("friends")}
                </small>
              </div>
              <button aria-label={tr("Edit ") + c.name} onClick={() => set(c)}>
                <Pencil />
              </button>
              <button
                disabled={pending}
                aria-label={tr("Delete ") + c.name}
                onClick={() => {
                  if (
                    confirm(
                      tr(
                        "Delete this circle? Its posts become visible only to you.",
                      ),
                    )
                  )
                    run("/spaces/circles/" + c.id, "DELETE");
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </>
      )}
      {notice}
    </>
  );
}
