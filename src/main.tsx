import { createRoot } from "react-dom/client";
import "@fontsource-variable/onest";
import "@fontsource-variable/unbounded";
import "./styles/app.css";
import { windowLabel } from "./lib/platform";
import { applyCachedTheme } from "./themes";
import App from "./App";
import { FocusWidget, QuickWindow } from "./windows/Satellites";

applyCachedTheme();

// Одна сборка на три окна: главное, быстрый ввод и мини-таймер.
const root = windowLabel === "quick" ? <QuickWindow /> : windowLabel === "focus" ? <FocusWidget /> : <App />;
createRoot(document.getElementById("root")!).render(root);
