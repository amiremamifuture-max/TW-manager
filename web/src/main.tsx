import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";

/**
 * A crash anywhere in the tree used to leave Telegram's webview on a blank page.
 * Show a message and a reload button instead so the Mini App is always recoverable.
 */
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="app">
          <div className="app-col" style={{ paddingTop: 90 }}>
            <div className="card error-box" role="alert">
              <div style={{ fontSize: "var(--fs-sm)", fontWeight: 700 }}>خطایی رخ داد · Something went wrong</div>
              <p className="sheet-note">برنامه را دوباره باز کنید. · Reopen the app or reload this page.</p>
              <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
                تلاش دوباره · Reload
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
