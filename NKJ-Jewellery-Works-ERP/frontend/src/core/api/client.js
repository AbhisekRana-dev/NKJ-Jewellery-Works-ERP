import { getRealtimeClientId } from "../realtime/realtime";

const API = import.meta.env.VITE_API_BASE_URL || "/api";
let pendingActivityRequest = Promise.resolve();

function readCookie(name) {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  const entry = document.cookie.split("; ").find((value) => value.startsWith(prefix));
  return entry ? decodeURIComponent(entry.slice(prefix.length)) : "";
}

export function recordAuthenticatedActivity() {
  const authenticated = localStorage.getItem("nkj_auth_active") === "1";
  if (!authenticated) return Promise.resolve();
  const activity = request("/auth/activity", {
    method: "POST",
    skipActivityBarrier: true,
  });
  pendingActivityRequest = activity.then(() => undefined, () => undefined);
  return activity;
}

export async function request(path, options = {}) {
  const {
    publicRequest = false,
    suppressSessionExpiry = false,
    skipActivityBarrier = false,
    ...fetchOptions
  } = options;
  const authenticated = localStorage.getItem("nkj_auth_active") === "1";
  const headers = {
    Accept: "application/json",
    ...(options.body && !(typeof FormData !== "undefined" && options.body instanceof FormData)
      ? { "Content-Type": "application/json" }
      : {}),
    ...(options.headers || {}),
  };
  const method = String(fetchOptions.method || "GET").toUpperCase();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    headers["X-NKJ-Client-Id"] = getRealtimeClientId();
    const csrfToken = readCookie("nkj_csrf");
    if (csrfToken) headers["X-NKJ-CSRF"] = csrfToken;
  }

  // The HttpOnly owner session cookie is attached by the browser. Never read
  // or place the session credential in JavaScript storage or request headers.
  if (authenticated && !publicRequest && !skipActivityBarrier) {
    await pendingActivityRequest;
  }

  let response;
  try {
    response = await fetch(`${API}${path}`, {
      ...fetchOptions,
      headers,
      credentials: "include",
    });
  } catch (error) {
    throw new Error("Cannot connect to the server. Check that the backend is running.");
  }

  const raw = await response.text();
  let data = {};
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = { message: raw };
    }
  }

  if (response.status === 401 && !suppressSessionExpiry && authenticated) {
    const expiredUsername = localStorage.getItem("nkj_user") || "";
    localStorage.removeItem("nkj_auth_active");
    localStorage.removeItem("nkj_token"); // Remove legacy bearer credentials from previous versions.
    localStorage.removeItem("nkj_user");
    window.dispatchEvent(new CustomEvent("nkj:session-expired", {
      detail: {
        username: expiredUsername,
        reason: data.reason || "expired",
        message: data.message || "Your session expired. Please log in again.",
      },
    }));
  }

  if (!response.ok) {
    throw new Error(
      data.message ||
      data.error ||
      `Request failed (${response.status})`,
    );
  }

  return data;
}
