import { QueryClient } from "@tanstack/react-query";
import { postPath } from "./postLinks";
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
});
export const base =
  (import.meta.env.VITE_API_ORIGIN || "http://localhost:8000") + "/api/v1";
export interface Config {
  csrf: string;
  minAge: number;
  topics?: string[];
  media: boolean;
  reels?: boolean;
  photoFallback?: boolean;
  mail: boolean;
  session: boolean;
}
export class Failure extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET")
    headers["X-CSRF-Token"] = (await api<Config>("/auth/bootstrap")).csrf;
  const upload = body instanceof FormData;
  if (body && !upload) headers["Content-Type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(base + path, {
      credentials: "include",
      headers,
      method,
      body: upload ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(path === "/reels" && upload ? 240000 : 95000),
    });
  } catch {
    throw new Error(
      "Cannot reach OpenBook. The server may be starting. Try again in a minute.",
    );
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (
      response.status === 401 &&
      !path.startsWith("/auth/login") &&
      !path.startsWith("/auth/passkey")
    ) {
      const post = postPath(location.pathname + location.search);
      location.assign(
        post ? "/login?next=" + encodeURIComponent(post) : "/login",
      );
    }
    throw new Failure(
      data?.detail || "Unable to complete this request. Please retry.",
      response.status,
    );
  }
  return data;
}
