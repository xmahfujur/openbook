import { tr } from "./translate";
import { createContext, useContext, useState } from "react";
import { Skeleton } from "./Experience";
import { locale, useDevice } from "./device";
import { Link } from "react-router-dom";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api, base, cache } from "./api";
import { Notice } from "./Auth";

export function Badge({ user }: { user: { verified?: boolean } }) {
  return user.verified ? (
    <svg
      role="img"
      aria-label={tr("Verified")}
      className="verifiedMark"
      viewBox="0 0 24 24"
    >
      <title>{tr("Verified by OpenBook")}</title>
      <polygon
        fill="#1683fc"
        points="24.00 12.00 22.09 14.70 22.39 18.00 19.39 19.39 18.00 22.39 14.70 22.09 12.00 24.00 9.30 22.09 6.00 22.39 4.61 19.39 1.61 18.00 1.91 14.70 0.00 12.00 1.91 9.30 1.61 6.00 4.61 4.61 6.00 1.61 9.30 1.91 12.00 0.00 14.70 1.91 18.00 1.61 19.39 4.61 22.39 6.00 22.09 9.30"
      />
      <path
        d="m6.9 12.4 3.2 3.2 6.9-7"
        stroke="white"
        fill="none"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ) : null;
}
export type Person = {
  official?: boolean;
  verified?: boolean;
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
  staff_role?: string | null;
  status: string;
  email: string;
  privacy: Privacy;
  media: boolean;
  imgbb?: boolean;
  mail: boolean;
  details: {
    profile_theme?: string;
    accent?: string;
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
      <button onClick={() => cache.refetchQueries()}>{tr("Try again")}</button>
    </>
  ) : (
    <Skeleton />
  );
}
export function media(id: string) {
  return base + "/media/" + id;
}
export function Avatar({ user }: { user: Person }) {
  const saver = useDevice("saver");
  if (user.official && !user.avatar)
    return <img className="avatar" alt="" src="/mark.svg?v=2" />;
  return user.avatar && saver !== "on" ? (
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
export function By({
  user,
  sub,
  activity,
}: {
  user: Person;
  sub?: string;
  activity?: string;
}) {
  return (
    <Link className="by" to={"/u/" + user.username}>
      <Avatar user={user} />
      <span>
        {user.name}
        <Badge user={user} />
        {activity && <span className="profileActivity"> {activity}</span>}
        <small>{sub || "@" + user.username}</small>
      </span>
    </Link>
  );
}
export const when = (s: string) =>
  new Date(s).toLocaleString(locale(), {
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
        <option value="public">
          {request ? tr("Everyone") : tr("Public")}
        </option>
        {!request && <option value="friends">{tr("Friends")}</option>}
        <option value="private">
          {request ? tr("Nobody") : tr("Only me")}
        </option>
      </select>
    </label>
  );
}
export const storageNote =
  "Media storage is not configured. You can still publish text posts.";
export async function upload(file: File) {
  if (file.size > 5 * 1024 ** 2)
    throw new Error(tr("Images must be 5 MB or smaller."));
  const form = new FormData();
  form.set("file", file);
  return (await api<{ id: string }>("/media", "POST", form)).id;
}
export const formats = "image/*";
export function Report({ path }: { path: string }) {
  const { run, notice } = useAction();
  const [sent, set] = useState(false);
  return (
    <>
      {sent ? (
        <span>{tr("Reported")}</span>
      ) : (
        <button
          onClick={() => {
            const reason = prompt(tr("Why are you reporting this?"))?.trim();
            if (reason)
              run("/reports/" + path, "POST", { reason }, () => set(true));
          }}
        >
          {tr("Report")}
        </button>
      )}
      {notice}
    </>
  );
}
