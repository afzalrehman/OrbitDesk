import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import PinnedTaskCard from "./components/PinnedTaskCard";
import "./index.css";
import "./workspace.css";
import "./themes.css";
import "./gallery.css";
import "./project-work.css";
import "./task-breakdown.css";
import "./my-tasks.css";
import "./overview.css";
import "./polish.css";
import "./collaboration.css";
import "./git-team.css";
import { applyTheme, readTheme } from "./utils/theme";

applyTheme(readTheme());
const pinnedView = new URLSearchParams(window.location.search).get("view") === "pinned-task";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {pinnedView ? <PinnedTaskCard /> : <App />}
  </React.StrictMode>
);
