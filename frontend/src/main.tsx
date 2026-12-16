import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/plus-jakarta-sans/index.css";
import "./style.css";
import { App } from "./App";
import { cache } from "./api";
import { setupApp } from "./DeviceAlerts";
import "./mobile.css";
import "./stories.css";
import "./theme.css";
import "./onboarding.css";
import "./reactions.css";
import "./discussion.css";
import "./postMedia.css";
import "./profileMedia.css";
import "./creation.css";
import "./spaces.css";
import "./experience.css";
setupApp();
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <QueryClientProvider client={cache}>
      <App />
    </QueryClientProvider>
  </BrowserRouter>,
);
