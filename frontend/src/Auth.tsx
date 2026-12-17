import { startAuthentication } from "@simplewebauthn/browser";
import { tr } from "./translate";
import { Language } from "./Preferences";
import { postPath } from "./postLinks";
import {
  useEffect,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
} from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  UserRoundPlus,
  AtSign,
  ArrowLeft,
  Check,
  ShieldCheck,
} from "lucide-react";
import { Link, Navigate, useNavigate, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, cache, Failure, type Config } from "./api";

import { signIn } from "./chatIdentity";
import { TopicPicker } from "./TopicPicker";

export function Brand() {
  return (
    <Link className="brand" to="/">
      <img width="41" src="/mark.svg?v=2" alt="" />
      OpenBook
    </Link>
  );
}
export function Layout({ children }: { children: React.ReactNode }) {
  return (
    <div className="entry">
      <aside className="story">
        <Brand />
        <div className="intro">
          <h1>
            {tr("Stay close to")}
            <br />
            <span>
              {tr("your people.")}
              <svg viewBox="0 0 360 20" aria-hidden="true">
                <path d="M4 17Q160 -9 354 13Q168 3 4 20Z" fill="#518afa" />
              </svg>
            </span>
          </h1>
          <p>
            {tr(
              "Share everyday moments and keep up with the people who matter most.",
            )}
          </p>
        </div>
        <img
          className="scenery"
          src="/friends.png"
          alt={tr("Four friends together overlooking the bay")}
        />
      </aside>
      <main className="entryMain">
        <Brand />
        <section className="authBox">
          {children}
          <Language />
        </section>
        <footer>
          © {new Date().getFullYear()} OpenBook{" "}
          <Link to="/terms">{tr("Terms")}</Link>
          <Link to="/privacy">{tr("Privacy")}</Link>
        </footer>
      </main>
    </div>
  );
}

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  icon?: "email" | "username";
};
export function Field({ label, icon, ...rest }: Props) {
  const [show, toggle] = useState(false);
  const secret = rest.type === "password";
  return (
    <label className="field">
      {label}
      <span className="control">
        {secret ? (
          <LockKeyhole />
        ) : icon === "email" ? (
          <Mail />
        ) : icon ? (
          <AtSign />
        ) : null}
        <input required {...rest} type={secret && show ? "text" : rest.type} />
        {secret && (
          <button
            type="button"
            aria-label={show ? tr("Hide password") : tr("Show password")}
            onClick={() => toggle(!show)}
          >
            {show ? <EyeOff /> : <Eye />}
          </button>
        )}
      </span>
    </label>
  );
}
export const passwordRule = String.raw`(?=.*\p{Ll})(?=.*\p{Lu})(?=.*\p{Nd})(?=.*[^\p{L}\p{N}\s]).{12,128}`;
export function Password() {
  return (
    <>
      <Field
        label={tr("New password")}
        type="password"
        name="password"
        autoComplete="new-password"
        placeholder={tr("Create a password")}
        minLength={12}
        maxLength={128}
        pattern={passwordRule}
        title={tr(
          "Use 12–128 characters, uppercase, lowercase, number and symbol",
        )}
      />
      <small>
        {tr(
          "Use 12–128 characters with upper and lowercase letters, a number and a symbol.",
        )}
      </small>
    </>
  );
}
export function Notice({ text }: { text: string }) {
  return text ? (
    <p role="alert" className="notice">
      {text}
    </p>
  ) : null;
}
export type Delivery = { message: string; preview?: string };
export function Result({ result }: { result: Delivery }) {
  return (
    <div className="stack mb-4">
      <p role="status">{result.message}</p>
      {result.preview && (
        <a className="primary" href={result.preview}>
          {tr("Open local email preview")} <ArrowRight />
        </a>
      )}
      <Link to="/login">{tr("Back to log in")}</Link>
    </div>
  );
}

const copy: Record<string, string[]> = {
  login: ["Welcome back", "Log in to your OpenBook account.", "Log in"],
  register: [
    "Create your account",
    "Join OpenBook and connect with friends.",
    "Create account",
  ],
  forgot: [
    "Forgot password?",
    "Enter your account email to request a reset link.",
    "Request reset link",
  ],
  resend: [
    "Verify your email",
    "Request another link to activate your account.",
    "Request verification link",
  ],
  reset: [
    "Reset password",
    "Choose a new password for your account.",
    "Save new password",
  ],
  verify: [
    "Confirm your email",
    "Use this link once to verify your email address.",
    "Verify email",
  ],
};
export function Auth() {
  const route = useLocation();
  const path = route.pathname.slice(1) || "login";
  const nav = useNavigate();
  const [step, next] = useState(1);
  const [topics, setTopics] = useState<string[]>([]);
  const [busy, wait] = useState(false),
    [error, setError] = useState("");
  const [mfa, askCode] = useState(false);
  const [code, writeCode] = useState("");
  async function passkey() {
    wait(true);
    setError("");
    try {
      const optionsJSON = await api<
        Parameters<typeof startAuthentication>[0]["optionsJSON"]
      >("/auth/passkey/options", "POST");
      const credential = await startAuthentication({ optionsJSON });
      await signIn("/auth/passkey/login", { credential, code });
      cache.clear();
      nav(postPath(new URLSearchParams(route.search).get("next")) || "/feed", {
        replace: true,
      });
    } catch (e) {
      if (e instanceof Failure && e.status === 428) askCode(true);
      setError((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const [reactivate, setReactivate] = useState(false);
  const [result, done] = useState<Delivery>();
  const signup = path === "register",
    login = path === "login";
  const token = new URLSearchParams(route.hash.slice(1)).get("token");
  const { data: config } = useQuery({
    queryKey: ["config"],
    queryFn: () => api<Config>("/auth/bootstrap"),
  });
  useEffect(() => {
    if (path !== "verify" || !token || result || busy) return;
    wait(true);
    setError("");
    api<{ message: string }>("/auth/verify", "POST", { token })
      .then((response) => done({ message: response.message }))
      .catch((error) => setError((error as Error).message))
      .finally(() => wait(false));
  }, [path, token]);

  if (route.pathname === "/" && config?.session)
    return <Navigate to="/feed" replace />;
  const age = config?.minAge ?? 13;
  const dateLimit = (years: number) => {
    const d = new Date();
    d.setFullYear(d.getFullYear() - years);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  };
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setError("");
    if (signup && step < 3) {
      next(step + 1);
      e.currentTarget.closest("main")?.scrollIntoView?.();
      return;
    }
    if (signup && !topics.length) {
      setError(tr("Select at least one interest."));
      return;
    }
    const values = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    const payload = signup
      ? {
          ...values,
          first_name: values.first_name.trim(),
          last_name: values.last_name.trim(),
          mobile: values.mobile || null,
          gender: values.gender || null,
          terms: !!values.terms,
          topics,
        }
      : login
        ? { ...values, remember: !!values.remember, reactivate }
        : ["verify", "reset"].includes(path)
          ? { ...values, token }
          : values;
    wait(true);
    try {
      const response = login
        ? await signIn<Delivery>("/auth/login", payload, values.password)
        : await api<Delivery>("/auth/" + path, "POST", payload);
      if (login) {
        cache.clear();
        nav(
          postPath(new URLSearchParams(route.search).get("next")) || "/feed",
          { replace: true },
        );
        return;
      }
      done(response);
    } catch (e) {
      if (e instanceof Failure && e.status === 428 && login) askCode(true);
      if (e instanceof Failure && e.status === 409 && login)
        setReactivate(true);
      if (signup && e instanceof Failure && e.status === 409) next(1);
      setError((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const [heading, subtitle, action] = copy[path].map((s) => tr(s));
  return (
    <Layout>
      <h2>
        {result
          ? signup
            ? tr("Verify your email")
            : tr("Next steps")
          : signup && step === 3
            ? tr("What do you enjoy?")
            : heading}
      </h2>
      {result ? (
        <>
          <Result result={result} />
          {signup && (
            <p>
              {tr(
                "After verifying your email, log in to add your profile picture, cover photo and bio.",
              )}
            </p>
          )}
          {signup && <Link to="/resend">{tr("Request a new link")}</Link>}
        </>
      ) : (
        <>
          <p className="subtitle">
            {signup && step === 3
              ? tr(
                  "Choose one or more topics to personalize your feed. You can change them in Settings.",
                )
              : subtitle}
          </p>
          {signup && (
            <div className="steps">
              <b>
                {tr("Step")} {step} {tr("of 3")}
              </b>{" "}
              {step === 1
                ? tr("Account details")
                : step === 2
                  ? tr("About you")
                  : tr("Your interests")}
              <progress max="3" value={step} />
            </div>
          )}
          <form className="stack" onSubmit={submit}>
            {login && (
              <>
                <Field
                  label={tr("Email or username")}
                  icon="email"
                  name="identifier"
                  autoComplete="username"
                  maxLength={254}
                  placeholder={tr("Enter your email or username")}
                />
                <Field
                  label={tr("Password")}
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder={tr("Enter your password")}
                  maxLength={128}
                />
                {mfa && (
                  <label>
                    Authenticator or recovery code
                    <input
                      name="code"
                      value={code}
                      onChange={(e) => writeCode(e.target.value)}
                      autoComplete="one-time-code"
                      required
                    />
                  </label>
                )}
                <div className="split">
                  <label>
                    <input type="checkbox" name="remember" />{" "}
                    {tr("Remember me")}
                  </label>
                  <Link to="/forgot">{tr("Forgot password?")}</Link>
                </div>
              </>
            )}
            {signup && (
              <div hidden={step !== 1}>
                <div className="stack">
                  <div className="pair">
                    {["First", "Last"].map((word) => (
                      <Field
                        key={word}
                        label={tr(word + " name")}
                        name={word.toLowerCase() + "_name"}
                        maxLength={50}
                        pattern={String.raw`(?=.*\S)[^<>]+`}
                        placeholder={tr(word + " name")}
                      />
                    ))}
                  </div>
                  <Field
                    label={tr("Username")}
                    icon="username"
                    name="username"
                    placeholder={tr("Choose a username")}
                    pattern="[a-z0-9_]{3,30}"
                    title={tr("3–30 lowercase letters, numbers or underscores")}
                    maxLength={30}
                  />
                  <Field
                    label={tr("Email address")}
                    icon="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    placeholder="you@example.com"
                  />
                  <Password />
                </div>
              </div>
            )}
            {signup && (
              <fieldset hidden={step !== 2} disabled={step === 1}>
                <div className="stack">
                  <Field
                    type="date"
                    label={tr("Date of birth")}
                    name="birthday"
                    min={dateLimit(120)}
                    max={dateLimit(age)}
                  />
                  <small>
                    {tr("Private to you. You must be at least")} {age}.
                  </small>
                  <Field
                    type="tel"
                    label={tr("Mobile number (optional)")}
                    placeholder="+880…"
                    name="mobile"
                    required={false}
                    pattern={String.raw`\+[1-9][0-9]{7,14}`}
                    title={tr(
                      "Include country code, e.g. +880 followed by your number, without spaces",
                    )}
                  />
                  <label>
                    {tr("Gender (optional)")}
                    <select name="gender">
                      <option value="">{tr("Select gender")}</option>
                      {["Woman", "Man", "Non-binary", "Prefer not to say"].map(
                        (g) => (
                          <option key={g} value={g}>
                            {tr(g)}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <label>
                    <input type="checkbox" required name="terms" />{" "}
                    {tr("I accept the")}{" "}
                    <Link to="/terms" target="_blank">
                      {tr("Terms")}
                    </Link>{" "}
                    {tr("and")}{" "}
                    <Link to="/privacy" target="_blank">
                      {tr("Privacy Policy")}
                    </Link>
                    .
                  </label>
                </div>
              </fieldset>
            )}
            {signup && step === 3 && (
              <>
                {config?.topics?.length ? (
                  <TopicPicker
                    options={config.topics}
                    topics={topics}
                    select={setTopics}
                    disabled={busy}
                  />
                ) : (
                  <button
                    type="button"
                    className="outline"
                    onClick={() =>
                      cache.refetchQueries({ queryKey: ["config"] })
                    }
                  >
                    {tr("Reload interests")}
                  </button>
                )}
                <small>
                  {tr(
                    "Only you can see these choices. Next, verify your email to set up your photos.",
                  )}
                </small>
              </>
            )}
            {["forgot", "resend"].includes(path) && (
              <Field
                label={tr("Email address")}
                name="email"
                type="email"
                icon="email"
                placeholder="you@example.com"
              />
            )}
            {path === "reset" && <Password />}
            <Notice text={error} />
            {error && (login || path === "verify") && (
              <Link to="/resend">{tr("Request a verification link")}</Link>
            )}
            <button
              className="primary"
              disabled={busy || (signup && step === 3 && !topics.length)}
            >
              {busy
                ? tr("Connecting…")
                : signup && step < 3
                  ? tr("Continue")
                  : reactivate
                    ? tr("Reactivate and log in")
                    : action}{" "}
              {signup && step === 3 ? <Check /> : <ArrowRight />}
            </button>
            {busy && (
              <small>
                {tr("Starting the server can take up to a minute.")}
              </small>
            )}
          </form>
          {login ? (
            <>
              <button type="button" disabled={busy} onClick={passkey}>
                {tr("Sign in with a passkey")}
              </button>
              <div className="divider">{tr("or")}</div>
              <Link className="outline" to="/register">
                <UserRoundPlus /> {tr("Create new account")}
              </Link>
            </>
          ) : (
            <div className="back">
              {signup && step > 1 ? (
                <button
                  disabled={busy}
                  onClick={() => {
                    next(step - 1);
                    setError("");
                  }}
                >
                  <ArrowLeft /> {tr("Back")}
                </button>
              ) : signup ? (
                tr("Already have an account? ")
              ) : (
                ""
              )}
              <Link to="/login">
                {signup ? tr("Log in") : tr("Back to log in")}
              </Link>
            </div>
          )}
        </>
      )}
    </Layout>
  );
}
export function Legal({ privacy }: { privacy: boolean }) {
  return (
    <Layout>
      <ShieldCheck size={36} color="#2163ef" />
      <h2>{privacy ? tr("Privacy Policy") : tr("Terms of use")}</h2>
      <div className="stack">
        {privacy ? (
          <>
            <p>
              {tr(
                "OpenBook stores your account details, social connections, content and login records to run and secure the service. Your birthday, phone and email are private. Your name and username identify you in interactions. Public posts are visible to signed-in members.",
              )}
            </p>
            <p>
              {tr(
                "OpenBook counts active days and approximate minutes. Feed learning and creator analytics use time on visible posts, carousel activity and sponsored clicks. Turn these viewing signals off and clear them in Privacy settings. Guardians you approve can see approximate daily minutes. Story highlights persist until you remove them. Live streams may share your IP address with peers.",
              )}
            </p>
            <p>
              {tr(
                "New OpenMessage texts and attachments use end-to-end encryption. Earlier messages and local drafts are unencrypted. OpenBook can see participants, group names, reactions, reply links, presence, times and read receipts. Calls may reveal your IP address to the other person.",
              )}
            </p>
            <p>
              {tr(
                "Cloudinary stores reels and can host photos if ImgBB is unavailable. Anyone with a direct ImgBB link can view a photo. Deleting your account does not automatically remove copies from ImgBB.",
              )}
            </p>
            <p>
              {tr(
                "Stories are available for 24 hours. When you view or like a story, the author can see your name and reaction. Early deletion removes access in OpenBook. The hosted photo can remain until it expires.",
              )}
            </p>
            <p>
              {tr(
                "Your feed uses your selected topics, feedback and recent reactions, comments, saves and shares to rank posts. Choose Latest to browse by time. Use Interests to reset learning without removing those interactions.",
              )}
            </p>
            <p>
              {tr(
                "When you enable device alerts, we store your browser’s push subscription for your signed-in session and send generic alerts via its push provider. You can turn them off in Notifications.",
              )}
            </p>
            <p>
              {tr(
                "We use essential cookies. Configured email and storage providers process messages and uploads. You can change audiences, block people and delete your account in Settings. Security records and storage backups may persist after deletion.",
              )}
            </p>
          </>
        ) : (
          <>
            <p>
              {tr(
                "Use your own details and meet the minimum age shown at signup and the age required in your region. Keep your password private.",
              )}
            </p>
            <p>
              {tr(
                "Only share content you have permission to post. You keep ownership and grant OpenBook permission to host and display it to your audience. Harassment, impersonation, spam and unlawful material are prohibited. Moderators may review reports, remove posts and suspend accounts.",
              )}
            </p>
          </>
        )}
        <Link to="/">{tr("Return to OpenBook")}</Link>
      </div>
    </Layout>
  );
}
