import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { api, cache } from "./api";
import { useData, State, media, useMe, when, useAction } from "./common";
import { Sheet } from "./Stories";
import {
  Music,
  QrCode,
  Pin,
  GraduationCap,
  BriefcaseBusiness,
  Heart,
  ArrowUpRight,
  ImagePlus,
  SlidersHorizontal,
} from "lucide-react";

type Album = { title: string; posts: string[] };
type Highlight = { id: string; caption: string; image?: string };
type Info = {
  headline?: string;
  intro?: string;
  education?: string;
  relationship?: string;
  workplace?: string;
  mode?: string;
  music?: string;
  support?: string;
  links?: string[];
  featured?: string[];
  albums?: Album[];
  highlights?: Highlight[];
};
export type Editor = {
  data: Info;
  controls: {
    locked: boolean;
    measure: boolean;
    hide_counts: boolean;
    filters: string[];
  };
  posts: { id: string; body: string; date: string; photo: boolean }[];
  stories: { id: string; caption: string; photo: boolean }[];
};
type Display = {
  data: Info;
  items: Record<string, { body: string; images: string[] }>;
  restricted: boolean;
  mutual: string[];
};

export function Showcase({ name, mine }: { name: string; mine: boolean }) {
  const { data: view } = useData<Display>("/showcase/" + name);
  const [qr, open] = useState(false);
  const { run, notice } = useAction();
  const [highlight, choose] = useState<Highlight>();
  if (!view?.data) return null;
  const p = view.data,
    url = location.origin + "/u/" + name;
  const tile = (id: string) => {
    const r = view.items[id];
    return (
      r && (
        <Link key={id} to={"/post/" + id}>
          {r.images[0] && (
            <img loading="lazy" src={media(r.images[0])} alt="" />
          )}
          <span>{r.body || "View post"}</span>
        </Link>
      )
    );
  };
  return (
    <section className="obStack obShow">
      <div className="row wrap">
        {p.mode && p.mode !== "Personal" && (
          <strong className="obTag">{p.mode}</strong>
        )}
        {mine ? (
          <Link to="/studio">
            <SlidersHorizontal /> Profile studio
          </Link>
        ) : (
          <button
            onClick={() =>
              run("/limit/" + name + "?on=" + !view.restricted, "PUT")
            }
          >
            {view.restricted ? "Remove restriction" : "Restrict"}
          </button>
        )}
        <button onClick={() => open(true)}>
          <QrCode /> Profile QR
        </button>
      </div>
      {notice}
      {(p.headline || p.intro) && (
        <div className="obIntro">
          <h4>{p.headline}</h4>
          <p>{p.intro}</p>
        </div>
      )}
      {p.education && (
        <p>
          <GraduationCap /> {p.education}
        </p>
      )}
      {p.workplace && (
        <p>
          <BriefcaseBusiness /> {p.workplace}
        </p>
      )}
      {p.relationship && (
        <p>
          <Heart /> {p.relationship}
        </p>
      )}
      {!!view.mutual?.length && (
        <div className="row wrap">
          <small>Mutual friends</small>
          {view.mutual.map((n) => (
            <Link key={n} to={"/u/" + n}>
              @{n}
            </Link>
          ))}
        </div>
      )}
      {p.music && (
        <div className="obMusic">
          <Music />
          <span>Profile track</span>
          <audio controls preload="none" src={p.music} />
        </div>
      )}
      <div className="row wrap">
        {p.links?.map((l, i) => (
          <a
            key={i}
            href={l}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            {new URL(l).hostname}
            <ArrowUpRight />
          </a>
        ))}
        {p.support && (
          <a
            href={p.support}
            target="_blank"
            rel="noopener noreferrer nofollow"
          >
            Support this creator <Heart />
          </a>
        )}
      </div>
      {!!p.highlights?.length && (
        <>
          <h4>Story highlights</h4>
          <div className="obRail">
            {p.highlights.map((h) => (
              <button
                key={h.id}
                className="obHighlight"
                onClick={() => choose(h)}
              >
                {h.image && <img src={media(h.image)} alt="" />}
                <span>{h.caption || "View story"}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {highlight && (
        <Sheet title="Highlight" close={() => choose(undefined)}>
          <div className="obStack">
            {highlight.image && (
              <img className="obFull" src={media(highlight.image)} alt="" />
            )}
            <p>{highlight.caption}</p>
          </div>
        </Sheet>
      )}
      {!!p.featured?.length && (
        <>
          <h4>
            <Pin /> Featured memories
          </h4>
          <div className="obRail">{p.featured.map(tile)}</div>
        </>
      )}
      {p.albums?.map((a, i) => (
        <div key={i}>
          <h4>{a.title}</h4>
          <div className="obRail">{a.posts.map(tile)}</div>
        </div>
      ))}
      {qr && (
        <Sheet title={"@" + name} close={() => open(false)}>
          <div className="obStack">
            <QRCodeSVG className="obQR" value={url} size={238} marginSize={4} />
            <a href={url}>{url}</a>
          </div>
        </Sheet>
      )}
    </section>
  );
}
export function Studio() {
  const { data, error } = useData<Editor>("/studio");
  return data ? <Edit initial={data} /> : <State error={error} />;
}
function Edit({ initial }: { initial: Editor }) {
  const [info, set] = useState(initial.data);
  const [albums, update] = useState(info.albums || []);
  const [pins, pin] = useState(info.featured || []);
  const [message, tell] = useState("");
  const [busy, lock] = useState(false);
  const { person } = useMe();
  const { run, notice, pending } = useAction();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    tell("");
    lock(true);
    const d = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    try {
      await api("/studio", "PUT", {
        ...d,
        featured: pins,
        albums,
        links: d.links
          .split("\n")
          .map((v) => v.trim())
          .filter(Boolean),
        music: d.music || null,
        support: d.support || null,
      });
      await cache.invalidateQueries();
      tell("Profile saved.");
    } catch (e) {
      tell((e as Error).message);
    } finally {
      lock(false);
    }
  }
  function picker(ids: string[], save: (v: string[]) => void, photos = false) {
    return (
      <div className="obPicker">
        {initial.posts
          .filter((p) => !photos || p.photo)
          .map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={ids.includes(p.id)}
                disabled={
                  !ids.includes(p.id) && ids.length >= (photos ? 30 : 4)
                }
                onChange={(e) =>
                  save(
                    e.target.checked
                      ? [...ids, p.id]
                      : ids.filter((i) => i !== p.id),
                  )
                }
              />
              <span>
                {p.body || "Photo"}
                <small>{when(p.date)}</small>
              </span>
            </label>
          ))}
        {!initial.posts.some((p) => !photos || p.photo) && (
          <small>Publish a {photos ? "photo " : ""}post to get started.</small>
        )}
      </div>
    );
  }
  return (
    <div className="obStack">
      <section className="panel obStack">
        <div className="row spread">
          <h3>Profile studio</h3>
          <Link to={"/u/" + person.username}>View profile</Link>
        </div>
        <Link to="/settings">Customize colors and patterns</Link>
        <form className="obStack" onSubmit={submit}>
          <label>
            Profile mode
            <select name="mode" defaultValue={info.mode}>
              {["Personal", "Creator", "Professional"].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <Link to="/hub/creators">Creator analytics & support</Link>
          {(
            [
              "headline",
              "intro",
              "education",
              "workplace",
              "relationship",
              "music",
              "support",
            ] as const
          ).map((k) => (
            <label key={k}>
              {
                {
                  headline: "Intro card heading",
                  intro: "Introduction",
                  education: "Education",
                  workplace: "Workplace",
                  relationship: "Relationship",
                  music: "Profile music · direct audio URL",
                  support: "Creator support URL",
                }[k]
              }
              <input
                name={k}
                type={["music", "support"].includes(k) ? "url" : "text"}
                maxLength={
                  ["music", "support"].includes(k)
                    ? 2048
                    : k === "intro"
                      ? 320
                      : 90
                }
                defaultValue={info[k] || ""}
              />
            </label>
          ))}
          <small>
            Use audio you have permission to share. Visitors choose when to play
            it.
          </small>
          <label>
            Social links · up to six, one URL per line
            <textarea name="links" defaultValue={info.links?.join("\n")} />
          </label>
          <details>
            <summary>Pin featured posts & memories · {pins.length}/4</summary>
            {picker(pins, pin)}
          </details>
          <h4>Photo albums</h4>
          {albums.map((a, i) => (
            <div key={i} className="obBox">
              <div className="row">
                <input
                  aria-label="Album name"
                  required
                  placeholder="Album name"
                  value={a.title}
                  onChange={(e) =>
                    update(
                      albums.map((v, j) =>
                        i === j ? { ...v, title: e.target.value } : v,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => update(albums.filter((_, j) => i !== j))}
                >
                  Remove
                </button>
              </div>
              {picker(
                a.posts,
                (posts) =>
                  update(albums.map((v, j) => (i === j ? { ...v, posts } : v))),
                true,
              )}
            </div>
          ))}
          {albums.length < 10 && (
            <button
              type="button"
              onClick={() => update([...albums, { title: "", posts: [] }])}
            >
              <ImagePlus /> New album
            </button>
          )}
          <small>
            Only people who can see a post will see it in a collection.
          </small>
          <button className="accent" disabled={busy}>
            Save profile
          </button>
          {message && <p role="status">{message}</p>}
        </form>
      </section>
      <section className="panel obStack">
        <h4>Story highlights</h4>
        <p>
          Keep a copy after 24 hours with the original audience, subject to
          profile privacy. Photo copies use your regular photo host.
        </p>
        {initial.data.highlights?.map((h) => (
          <button
            disabled={pending}
            key={h.id}
            onClick={() => run("/studio/highlights/" + h.id, "DELETE")}
          >
            Remove · {h.caption || "Photo"}
          </button>
        ))}
        {initial.stories
          .filter((s) => !initial.data.highlights?.some((h) => h.id === s.id))
          .map((s) => (
            <button
              disabled={pending}
              key={s.id}
              onClick={() => run("/studio/highlights/" + s.id)}
            >
              Feature · {s.caption || "Photo"}
            </button>
          ))}
        {!initial.stories.length && (
          <small>Publish a story to feature it here.</small>
        )}
        {notice}
      </section>
    </div>
  );
}
