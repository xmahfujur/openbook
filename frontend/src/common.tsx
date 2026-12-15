import { createContext, useContext, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api, base, cache } from "./api";
import { Notice } from "./Auth";

export type Person = {
  id: string;
  name: string;
  username: string;
  avatar: string | null;
};
export type Privacy = {
  audience: string;
  requests: string;
  visibility: string;
  friends: string;
  discoverable: boolean;
  in_app: boolean;
  email: boolean;
};
export type Account = {
  setup_pending?: boolean;
  has_interests?: boolean;
  person: Person;
  role: string;
  status: string;
  email: string;
  privacy: Privacy;
  media: boolean;
  imgbb?: boolean;
  mail: boolean;
  details: {
    first_name: string;
    last_name: string;
    birthday: string;
    location: string;
    website: string;
    bio: string;
    cover: string | null;
    avatar: string | null;
  };
};
export const AccountContext = createContext<Account>(null!);
export const useMe = () => useContext(AccountContext);
export function useData<T>(path: string, enabled = true) {
  return useQuery({ queryKey: [path], queryFn: () => api<T>(path), enabled });
}
export function useAction() {
  const mutation = useMutation({
    mutationFn: async ({
      path,
      method,
      body,
    }: {
      path: string;
      method: string;
      body?: unknown;
    }) => api(path, method, body),
    onSuccess: () => cache.invalidateQueries(),
  });
  function run(
    path: string,
    method = "POST",
    body?: unknown,
    then?: () => void,
  ) {
    if (!mutation.isPending)
      mutation.mutate({ path, method, body }, { onSuccess: then });
  }
  return {
    run,
    pending: mutation.isPending,
    notice: <Notice text={mutation.error?.message || ""} />,
  };
}
export function State({ error }: { error: Error | null }) {
  return error ? (
    <>
      <Notice text={error.message} />
      <button onClick={() => cache.refetchQueries()}>Try again</button>
    </>
  ) : (
    <p role="status">
      Loading OpenBook… The server may take a minute to start.
    </p>
  );
}
export function media(id: string) {
  return base + "/media/" + id;
}
export function Avatar({ user }: { user: Person }) {
  return user.avatar ? (
    <img
      className="avatar"
      src={media(user.avatar)}
      crossOrigin="use-credentials"
      alt=""
    />
  ) : (
    <span className="avatar">
      {user.name
        .split(" ")
        .slice(0, 2)
        .map((s) => s[0])
        .join("")}
    </span>
  );
}
export function By({ user, sub }: { user: Person; sub?: string }) {
  return (
    <Link className="by" to={"/u/" + user.username}>
      <Avatar user={user} />
      <span>
        {user.name}
        <small>{sub || "@" + user.username}</small>
      </span>
    </Link>
  );
}
export const when = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
export function Audience({
  name,
  value,
  label,
  request = false,
}: {
  name: string;
  value: string;
  label: string;
  request?: boolean;
}) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={value}>
        <option value="public">{request ? "Everyone" : "Public"}</option>
        {!request && <option value="friends">Friends</option>}
        <option value="private">{request ? "Nobody" : "Only me"}</option>
      </select>
    </label>
  );
}
export const storageNote =
  "Media storage is not configured. You can still publish text posts.";
export async function upload(file: File) {
  if (file.size > 5 * 1024 ** 2)
    throw new Error("Images must be 5 MB or smaller.");
  const form = new FormData();
  form.set("file", file);
  return (await api<{ id: string }>("/media", "POST", form)).id;
}
export const formats = "image/jpeg,image/png,image/webp";
export function Report({ path }: { path: string }) {
  const { run, notice } = useAction();
  const [sent, set] = useState(false);
  return (
    <>
      {sent ? (
        <span>Reported</span>
      ) : (
        <button
          onClick={() => {
            const reason = prompt("Why are you reporting this?")?.trim();
            if (reason)
              run("/reports/" + path, "POST", { reason }, () => set(true));
          }}
        >
          Report
        </button>
      )}
      {notice}
    </>
  );
}
