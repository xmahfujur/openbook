import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { DeviceAlerts } from "./DeviceAlerts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("only requests permission on tap, registers this device, tests it and disables it", async () => {
  const permission = vi.fn(async () => "granted");
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("Notification", {
    permission: "default",
    requestPermission: permission,
  });
  vi.stubGlobal("PushManager", class {});
  const unsubscribe = vi.fn(async () => true);
  const sub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/test",
    unsubscribe,
    toJSON: () => ({ keys: { auth: "test" } }),
  };
  let active = false;
  const pushManager = {
    getSubscription: async () => (active ? sub : null),
    subscribe: async () => {
      active = true;
      return sub;
    },
  };
  const serviceWorker = {
    getRegistration: async () => ({ active: true, pushManager }),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    value: serviceWorker,
    configurable: true,
  });
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, opts: RequestInit) => {
    if (url.endsWith("/auth/bootstrap"))
      return Response.json({ csrf: "sample" });
    calls.push(opts.method + " " + new URL(url).pathname);
    return Response.json({ publicKey: "AQID" });
  });
  const user = userEvent.setup();
  render(<DeviceAlerts />);
  const button = await screen.findByText("Enable notifications");
  expect(permission).not.toHaveBeenCalled();
  await user.click(button);
  await user.click(await screen.findByText("Send test notification"));
  await screen.findByText(/Test sent/);
  await user.click(screen.getByText("Turn off notifications"));
  await screen.findByText("Enable notifications");
  expect(unsubscribe).toHaveBeenCalled();
  expect(calls).toEqual([
    "GET /api/v1/push",
    "PUT /api/v1/push",
    "POST /api/v1/push/test",
    "DELETE /api/v1/push",
  ]);
  Reflect.deleteProperty(navigator, "serviceWorker");
});
