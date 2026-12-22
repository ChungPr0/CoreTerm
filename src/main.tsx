import React from "react";
import ReactDOM from "react-dom/client";
import App from "@/app/App";
import { AppProviders } from "@/app/AppProviders";
import { McpApprovalPopupApp } from "@/modules/mcp";
import "./index.css";

const isApprovalPopup =
  new URLSearchParams(window.location.search).get("window") === "mcp-approval";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppProviders>{isApprovalPopup ? <McpApprovalPopupApp /> : <App />}</AppProviders>
  </React.StrictMode>
);
