// Only OpenBook post routes are valid chat cards or sign-in destinations.
const postRoute = /^\/post\/[a-f0-9-]{36}(?:\?photo=[a-f0-9-]{36})?$/i;
export function postPath(value: string | null) {
  return value && postRoute.test(value) ? value : null;
}
export function sharedPost(body: string) {
  const origin = window.location.origin;
  return body.startsWith(origin + "/")
    ? postPath(body.slice(origin.length))
    : null;
}
