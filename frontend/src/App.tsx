import { useFeedPosition } from "./Experience";
import { useLayoutEffect } from "react";
import { useDevice } from "./device";
import { Route, Routes, useLocation } from "react-router-dom";
import { Auth, Legal } from "./Auth";
import { Social } from "./Social";

export function App() {
  const path = useLocation().pathname;
  useFeedPosition(path);
  const language = useDevice("language");
  useLayoutEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return (
    <Routes>
      {["", "login", "register", "forgot", "reset", "resend", "verify"].map(
        (p) => (
          <Route path={"/" + p} key={p} element={<Auth key={p} />} />
        ),
      )}
      <Route path="/terms" element={<Legal privacy={false} />} />
      <Route path="/privacy" element={<Legal privacy />} />
      <Route path="/*" element={<Social />} />
    </Routes>
  );
}
