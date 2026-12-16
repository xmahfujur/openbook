import { tr } from "./translate";
import { useState, type FormEvent } from "react";
import { ArrowRight, ArrowLeft } from "lucide-react";
import { Field, Notice } from "./Auth";
import { useMe, type Account } from "./common";
import { api, cache } from "./api";
import { ProfilePhotos } from "./ProfilePhotos";
import { Interests } from "./FeedControls";

export function InterestPrompt({ done }: { done: () => void }) {
  return (
    <main className="social setupPage">
      <div className="panel setupPanel">
        <div className="setupBrand">
          <img src="/mark.svg?v=2" alt="" />
          OpenBook
        </div>
        <Interests onDone={done} />
        <button className="later" onClick={done}>
          {tr("Maybe later")}
        </button>
      </div>
    </main>
  );
}

export function ProfileSetup() {
  const me = useMe(),
    d = me.details;
  const [step, set] = useState(() =>
    !me.media ? 2 : !me.person.avatar ? 0 : !d.cover ? 1 : 2,
  );
  const [pending, wait] = useState(false),
    [error, report] = useState("");
  const photo = step === 0 ? "avatar" : "cover";
  function move(n: number) {
    set(n);
    report("");
    window.scrollTo(0, 0);
  }
  async function finish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    wait(true);
    report("");
    try {
      await api("/profile/setup", "PUT", values);
      await cache.cancelQueries({ queryKey: ["/me"] });
      cache.setQueryData<Account>(["/me"], (current) =>
        current ? { ...current, setup_pending: false } : current,
      );
      void cache.invalidateQueries({ queryKey: ["/me"] });
      window.scrollTo(0, 0);
    } catch (e) {
      report((e as Error).message);
      wait(false);
    }
  }
  return (
    <main className="social setupPage">
      <section className="panel setupPanel">
        <div className="setupBrand">
          <img src="/mark.svg?v=2" alt="" />
          OpenBook
        </div>
        {me.media && (
          <div className="steps">
            <b>
              {tr("Profile setup ·")} {step + 1} {tr("of 3")}
            </b>
            <progress max="3" value={step + 1} />
          </div>
        )}
        <h2>
          {
            [
              tr("Add a profile picture"),
              tr("Choose a cover photo"),
              tr("Introduce yourself"),
            ][step]
          }
        </h2>
        <p>
          {
            [
              tr(
                "Help people recognize you. Your profile picture is visible to other members.",
              ),
              tr(
                "Give your profile a backdrop. You can crop the photo before saving it.",
              ),
              tr("These details are optional. You can edit them in Settings."),
            ][step]
          }
        </p>
        {step !== 2 && (
          <>
            <ProfilePhotos
              key={photo}
              step={photo}
              person={me.person}
              cover={d.cover}
            />
            <div className="row spread">
              {step === 1 && (
                <button onClick={() => move(0)}>
                  <ArrowLeft />
                  {tr("Back")}
                </button>
              )}
              <button className="accent ml-auto" onClick={() => move(step + 1)}>
                {(step ? d.cover : me.person.avatar)
                  ? tr("Continue")
                  : tr("Skip for now")}
                <ArrowRight />
              </button>
            </div>
          </>
        )}
        <form hidden={step !== 2} onSubmit={finish}>
          <div className="stack">
            <label>
              {tr("Bio")}
              <textarea
                name="bio"
                maxLength={300}
                defaultValue={d.bio}
                placeholder={tr("A little about you")}
                rows={3}
              />
            </label>
            <Field
              name="location"
              label={tr("Location")}
              maxLength={100}
              defaultValue={d.location}
              required={false}
              placeholder={tr("City or town")}
            />
            <Field
              name="website"
              label={tr("Website")}
              type="url"
              maxLength={500}
              defaultValue={d.website}
              required={false}
              placeholder="https://"
            />
            <Notice text={error} />
            <div className="row spread">
              {me.media && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => move(1)}
                >
                  <ArrowLeft />
                  {tr("Back")}
                </button>
              )}
              <button disabled={pending} className="accent ml-auto">
                {pending ? tr("Saving…") : tr("Finish setup")}
                <ArrowRight />
              </button>
            </div>
          </div>
        </form>
      </section>
    </main>
  );
}
