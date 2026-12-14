import { useLayoutEffect } from "react";
import { Route, Routes, useLocation } from "react-router-dom";
import { Auth, Legal } from "./Auth";
import { Social } from "./Social";

export function App() {
  const path = useLocation().pathname;
  useLayoutEffect(() => {
    // Some browsers return a Promise. Only functions may be returned as cleanup.
    window.scrollTo(0, 0);
  }, [path]);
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
