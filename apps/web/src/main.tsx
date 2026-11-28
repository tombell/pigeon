import { render } from "preact";

import { App } from "./App.tsx";

import "./index.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Missing #root mount element");
}

render(<App />, rootElement);
