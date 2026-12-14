import { useLayoutEffect } from "react";
import { Social } from "./Social";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/plus-jakarta-sans/index.css";
import "./style.css";
import { Auth, Legal } from "./Auth";
import { cache } from "./api";
function App() {
  const path = useLocation().pathname;
  useLayoutEffect(() => window.scrollTo(0, 0), [path]);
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
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <QueryClientProvider client={cache}>
      <App />
    </QueryClientProvider>
  </BrowserRouter>,
);
