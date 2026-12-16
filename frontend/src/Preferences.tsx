import { tr } from "./translate";
import { useState } from "react";
import { Check, Languages, Gauge, Palette } from "lucide-react";
import { useDevice, setDevice } from "./device";
import { useMe, useAction, Avatar } from "./common";
export function Language() {
  const language = useDevice("language");
  return (
    <label className="language">
      <Languages size={18} />
      <select
        aria-label={tr("Language")}
        value={language}
        onChange={(e) => setDevice("language", e.target.value)}
      >
        <option lang="en" value="en">
          English
        </option>
        <option lang="bn" value="bn">
          বাংলা
        </option>
      </select>
    </label>
  );
}
export function Preferences() {
  const account = useMe(),
    d = account.details;
  const [pattern, set] = useState(d.profile_theme || "classic"),
    [color, choose] = useState(d.accent || "blue");
  const saver = useDevice("saver") === "on";
  const { run, pending, notice } = useAction();
  const [saved, show] = useState(false);
  return (
    <>
      <section className="panel preferences">
        <div className="row spread">
          <h4>{tr("Language")}</h4>
          <Language />
        </div>
        <div className="row spread">
          <h4>
            <Gauge />
            {tr("Data saver")}
          </h4>
          <button
            role="switch"
            className="economy"
            aria-label={tr("Data saver")}
            aria-checked={saver}
            onClick={() => setDevice("saver", saver ? "off" : "on")}
          >
            <span />
          </button>
        </div>
        <p>
          {tr(
            "Tap to load photos. Skip story previews, use initials and pause background feed updates on this device.",
          )}
        </p>
      </section>
      <section className="panel preferences">
        <h4>
          <Palette />
          {tr("Profile style")}
        </h4>
        <div
          className="profileSample styledProfile"
          data-accent={color}
          data-pattern={pattern}
        >
          <Avatar user={account.person} />
          <div>
            <strong>{account.person.name}</strong>
            <small>@{account.person.username}</small>
          </div>
        </div>
        <div className="patterns" role="group" aria-label={tr("Profile theme")}>
          {Object.entries({
            classic: tr("Classic"),
            aurora: tr("Aurora"),
            dots: tr("Dots"),
            stripes: tr("Stripes"),
          }).map(([value, label]) => (
            <button
              key={value}
              aria-pressed={value === pattern}
              onClick={() => {
                set(value);
                show(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div
          className="accentPicker"
          role="group"
          aria-label={tr("Accent color")}
        >
          {Object.entries({
            blue: tr("Blue"),
            teal: tr("Teal"),
            violet: tr("Violet"),
            rose: tr("Rose"),
            amber: tr("Amber"),
            indigo: tr("Indigo"),
          }).map(([value, label]) => (
            <button
              data-accent={value}
              key={value}
              aria-label={label}
              title={label}
              aria-pressed={value === color}
              onClick={() => {
                choose(value);
                show(false);
              }}
            >
              {color === value && <Check />}
            </button>
          ))}
        </div>
        {notice}
        <div className="row">
          <button
            className="accent"
            disabled={pending}
            onClick={() =>
              run(
                "/profile/style",
                "PUT",
                { profile_theme: pattern, accent: color },
                () => show(true),
              )
            }
          >
            {tr("Save profile style")}
          </button>
          {saved && <span role="status">{tr("Changes saved.")}</span>}
        </div>
      </section>
    </>
  );
}
