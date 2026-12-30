import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./styles.css";
import { App } from "./app.js";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;
    // Fonts can finish after the load event
    await document.fonts.ready;
    const used = performance
      .getEntriesByType("resource")
      .map((r) => r.name)
      .filter((url) => url.startsWith(location.origin) && !url.endsWith("/sw.js"));
    active?.postMessage({ type: "keep", urls: [...new Set(["/", "/archive-embeddings.json", "/favicon.svg", ...used])] });
  });
}
