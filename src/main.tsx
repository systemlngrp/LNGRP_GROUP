import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { AuthProvider } from "./auth/AuthContext";
import { AppErrorBoundary } from "./components/AppErrorBoundary";

// Owner, 15-Dec-2026: links typed without "#" (e.g. /driver-status) open the right page.
{
  const path = window.location.pathname.replace(/\/+$/, "");
  if (path && path !== "/index.html" && !window.location.hash) {
    window.location.replace(`/#${path}${window.location.search}`);
  }
}

// Mouse-wheel over a focused number box must not change its value (it used to
// step qty/rate up or down by accident). The box loses focus instead, so the
// page scrolls normally and the number changes only by typing.
document.addEventListener(
  "wheel",
  (event) => {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLInputElement && target.type === "number" && document.activeElement === target) {
      target.blur();
    }
  },
  { passive: true, capture: true },
);

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <StrictMode>
      <AuthProvider>
        <App />
      </AuthProvider>
    </StrictMode>
  </AppErrorBoundary>,
);
