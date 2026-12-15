import { useEffect, useRef } from "react";

const API = import.meta.env.VITE_API_BASE_URL || "/api";
const subscribers = new Set();
const handledEventIds = new Set();

function createClientId() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `nkj-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const CLIENT_ID = createClientId();

export function getRealtimeClientId() {
  return CLIENT_ID;
}

export function subscribeRealtime(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function rememberEvent(eventId) {
  if (!eventId) return true;
  if (handledEventIds.has(eventId)) return false;
  handledEventIds.add(eventId);
  if (handledEventIds.size > 200) {
    const oldest = handledEventIds.values().next().value;
    handledEventIds.delete(oldest);
  }
  return true;
}

function emitRealtime(event) {
  for (const listener of subscribers) {
    try {
      listener(event);
    } catch (error) {
      console.error("ERP real-time subscriber failed:", error);
    }
  }
}


/**
 * Re-fetches only the active page's data when a remote mutation affects one of
 * its topics. The originating tab is skipped because its mutation handler is
 * already responsible for updating its own local form/list state.
 */
export function useRealtimeRefresh(load, topics = ["*"]) {
  const loadRef = useRef(load);
  loadRef.current = load;
  const topicKey = Array.isArray(topics) ? topics.join("|") : String(topics || "*");

  useEffect(() => {
    let timer = null;
    let refreshInFlight = false;
    let refreshPending = false;
    const acceptedTopics = topicKey.split("|").filter(Boolean);

    const runRefresh = async () => {
      if (refreshInFlight) {
        refreshPending = true;
        return;
      }

      refreshInFlight = true;
      try {
        do {
          refreshPending = false;
          await loadRef.current();
        } while (refreshPending);
      } catch (error) {
        console.error("ERP real-time data refresh failed:", error);
      } finally {
        refreshInFlight = false;
      }
    };

    const unsubscribe = subscribeRealtime((event) => {
      if (event?.originClientId && event.originClientId === CLIENT_ID) return;

      const changedTopics = Array.isArray(event?.topics) && event.topics.length
        ? event.topics
        : ["*"];
      const shouldRefresh = acceptedTopics.includes("*")
        || changedTopics.includes("*")
        || changedTopics.some((topic) => acceptedTopics.includes(topic));

      if (!shouldRefresh || document.visibilityState === "hidden") return;

      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        runRefresh();
      }, 160);
    });

    return () => {
      if (timer) window.clearTimeout(timer);
      unsubscribe();
    };
  }, [topicKey]);
}

/**
 * Authenticated fetch-based SSE client. Fetch is used instead of native
 * EventSource so the HttpOnly session cookie can be attached without exposing
 * any authentication credential to JavaScript or a URL query parameter.
 */
export function connectRealtimeStream(publicOnly = false) {
  let stopped = false;
  let activeController = null;
  let retryTimer = null;
  let retryDelay = 1000;
  let connectedOnce = false;

  const scheduleReconnect = () => {
    if (stopped || retryTimer) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      connect();
    }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30000);
  };

  const processFrame = (frame) => {
    let eventName = "message";
    const dataLines = [];

    for (const rawLine of frame.split(/\r?\n/)) {
      if (rawLine.startsWith("event:")) eventName = rawLine.slice(6).trim();
      if (rawLine.startsWith("data:")) dataLines.push(rawLine.slice(5).trimStart());
    }

    if (eventName !== "data-changed" || dataLines.length === 0) return;
    try {
      const event = JSON.parse(dataLines.join("\n"));
      if (!rememberEvent(event.eventId)) return;
      emitRealtime(event);
    } catch (error) {
      console.error("Could not parse ERP real-time event:", error);
    }
  };

  const connect = async () => {
    if (stopped) return;
    const authenticated = window.localStorage.getItem("nkj_auth_active") === "1";
    if (!publicOnly && !authenticated) return;

    const controller = new AbortController();
    activeController = controller;

    try {
      const headers = { Accept: "text/event-stream" };
      const endpoint = publicOnly ? "/events/public" : "/events";
      const response = await fetch(`${API}${endpoint}`, {
        method: "GET",
        headers,
        credentials: "include",
        cache: "no-store",
        signal: controller.signal,
      });

      if (!publicOnly && response.status === 401) {
        window.dispatchEvent(new Event("nkj:session-expired"));
        return;
      }
      if (!response.ok || !response.body) {
        throw new Error(`Real-time connection failed (${response.status}).`);
      }

      retryDelay = 1000;
      if (connectedOnce) {
        emitRealtime({ topics: publicOnly ? ["rates", "designs"] : ["*"], reason: "reconnected", originClientId: "" });
      }
      connectedOnce = true;

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (!stopped && !controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let boundaryMatch = /\r?\n\r?\n/.exec(buffer);
        while (boundaryMatch) {
          const frame = buffer.slice(0, boundaryMatch.index);
          buffer = buffer.slice(boundaryMatch.index + boundaryMatch[0].length);
          processFrame(frame);
          boundaryMatch = /\r?\n\r?\n/.exec(buffer);
        }
      }

      if (!stopped && !controller.signal.aborted) {
        throw new Error("Real-time connection closed.");
      }
    } catch (error) {
      if (!stopped && error?.name !== "AbortError") {
        scheduleReconnect();
      }
    }
  };

  const onOnline = () => {
    if (stopped) return;
    if (retryTimer) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    activeController?.abort();
    connect();
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      emitRealtime({ topics: publicOnly ? ["rates", "designs"] : ["*"], reason: "tab-visible", originClientId: "" });
    }
  };

  window.addEventListener("online", onOnline);
  document.addEventListener("visibilitychange", onVisibilityChange);
  connect();

  return () => {
    stopped = true;
    if (retryTimer) window.clearTimeout(retryTimer);
    activeController?.abort();
    window.removeEventListener("online", onOnline);
    document.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
