import { useState } from "react";
import { Link } from "react-router-dom";
import { MessageCircleQuestion } from "lucide-react";
import { State, useAction, useData, useMe } from "./common";

type Questions = {
  enabled: boolean;
  items: { id: string; body: string; answer?: string }[];
};
export function ProfileQuestions({
  uid,
  mine,
}: {
  uid: string;
  mine: boolean;
}) {
  const { data } = useData<Questions>("/spaces/questions/" + uid);
  const [open, toggle] = useState(false);
  if (!mine && !data?.enabled) return null;
  return (
    <section className="panel openSpace">
      <div className="row spread">
        <button onClick={() => toggle(!open)} aria-expanded={open}>
          <MessageCircleQuestion />
          {mine ? "My Q&A" : "Anonymous Q&A"}
        </button>
        {mine && <Link to="/open/questions">Manage</Link>}
      </div>
      {open && <QuestionsPanel profile={uid} />}
    </section>
  );
}
export function QuestionsPanel({ profile }: { profile?: string }) {
  const me = useMe().person.id,
    uid = profile || me,
    own = me === uid,
    manage = own && !profile;
  const [offset, move] = useState(0);
  const path = "/spaces/questions/" + uid;
  const { data, error } = useData<Questions>(
    path + (offset ? "?offset=" + offset : ""),
  );
  const { pending, run, notice } = useAction();
  const [sent, mark] = useState(false);
  if (!data?.items) return <State error={error} />;
  const review = (id: string, action: string, answer?: string) =>
    run("/spaces/review/" + id, "PUT", { action, answer }, () => move(0));
  return (
    <>
      {manage && (
        <>
          <p>
            People who can see your profile can ask questions when this is on.
            Only questions you answer appear on your profile. Turn it off to
            hide all answers.
          </p>
          <button
            className="switchRow"
            role="switch"
            aria-checked={data.enabled}
            disabled={pending}
            onClick={() =>
              run("/spaces/anonymous", "PUT", { enabled: !data.enabled })
            }
          >
            Accept questions <b>{data.enabled ? "On" : "Off"}</b>
          </button>
        </>
      )}
      {!own && data.enabled && (
        <form
          className="spaceForm"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            run(
              path,
              "POST",
              { body: new FormData(form).get("question") },
              () => {
                form.reset();
                mark(true);
              },
            );
          }}
        >
          <textarea
            name="question"
            required
            maxLength={350}
            placeholder="Ask a question…"
            aria-label="Ask a question"
            onChange={() => mark(false)}
          />
          <small>
            Your name stays hidden from readers and the recipient. OpenBook
            records your account for moderation. Your question may be published
            with its answer.
          </small>
          <button className="accent" disabled={pending}>
            Send question
          </button>
          {sent && <span role="status">Sent for review</span>}
        </form>
      )}
      {notice}
      {!data.items.length && <small>No questions here yet.</small>}
      {data.items
        .filter((q) => manage || (q.answer && data.enabled))
        .map((q) => (
          <article className="spaceEntry" key={q.id}>
            <b>{q.body}</b>
            {q.answer && <p>{q.answer}</p>}
            {manage && (
              <>
                <form
                  className="spaceForm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    review(
                      q.id,
                      "answer",
                      String(new FormData(e.currentTarget).get("answer")),
                    );
                  }}
                >
                  <textarea
                    maxLength={1200}
                    required
                    name="answer"
                    aria-label="Your answer"
                    placeholder="Write an answer…"
                    defaultValue={q.answer || ""}
                  />
                  <div className="row wrap">
                    <button disabled={pending} className="accent">
                      {q.answer ? "Update answer" : "Publish answer"}
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => review(q.id, "remove")}
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        if (
                          confirm(
                            "Permanently silence this sender and remove all their questions and answers?",
                          )
                        )
                          review(q.id, "mute");
                      }}
                    >
                      Mute sender
                    </button>
                  </div>
                </form>
              </>
            )}
          </article>
        ))}
      <div className="row">
        {offset > 0 && (
          <button onClick={() => move(offset - 20)}>Previous</button>
        )}
        {data.items.length === 20 && (
          <button onClick={() => move(offset + 20)}>Next page</button>
        )}
      </div>
    </>
  );
}
