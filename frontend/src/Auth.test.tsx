import { it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { cache } from "./api";
import { Auth } from "./Auth";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  cache.clear();
});
function mount(path: string) {
  const fetcher = vi.fn(async (url: string, options: RequestInit) =>
    Response.json(
      url.endsWith("bootstrap")
        ? { csrf: "test", minAge: 13, topics: ["Sports", "Books"] }
        : { message: "Check your inbox" },
    ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={cache}>
        <Auth />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return fetcher;
}
it("submits registration only after topic selection and consent", async () => {
  const user = userEvent.setup(),
    send = mount("/register");
  for (const [label, value] of Object.entries({
    "First name": "Ada",
    "Last name": "Green",
    Username: "adag",
    "Email address": "ada@example.org",
    "New password": "MyPassword!123",
  })) {
    await user.type(screen.getByLabelText(label), value);
  }
  await user.click(screen.getByText("Continue"));
  await user.type(screen.getByLabelText("Date of birth"), "1999-05-10");
  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByText("Continue"));
  expect(
    (screen.getByText("Create account") as HTMLButtonElement).disabled,
  ).toBe(true);
  await user.click(screen.getByText("Books"));
  await user.click(screen.getByText("Create account"));
  expect(await screen.findByText("Check your inbox")).toBeTruthy();
  const req = send.mock.calls.at(-1)!;
  expect(req[0]).toMatch(/register$/);
  expect(JSON.parse(req[1].body as string)).toMatchObject({
    first_name: "Ada",
    terms: true,
    gender: null,
    topics: ["Books"],
  });
});
it("reveals and conceals the password", async () => {
  mount("/login");
  const field = screen.getByPlaceholderText(
    "Enter your password",
  ) as HTMLInputElement;
  expect(field.type).toBe("password");
  await userEvent.click(screen.getByLabelText("Show password"));
  expect(field.type).toBe("text");
  await userEvent.click(screen.getByLabelText("Hide password"));
  expect(field.type).toBe("password");
});
