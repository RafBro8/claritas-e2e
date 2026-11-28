import WebSocket from "ws";

/**
 * Live view: lets someone on the Dashboard watch the test browser click
 * through the app while a run is going, wherever the run happens (on a
 * developer's machine or on the hosted server, which has no screen).
 *
 * The run starts Playwright with CLARITAS_CDP_PORT set, and the suite's
 * config opens Chromium's DevTools port on 127.0.0.1 at that number. This
 * service polls that port for the browser's pages, attaches to the newest
 * one (each test opens its own), and asks Chromium to screencast it. Every
 * frame is a JPEG handed to onFrame, which the runner forwards over
 * Socket.io. Nothing here touches the tests themselves.
 */

export interface LiveFrame {
  /** Base64 JPEG of the page as the test browser sees it. */
  data: string;
  /** The address the page is on, for the Dashboard's address bar. */
  url: string;
}

export interface LiveViewOptions {
  port: number;
  onFrame: (frame: LiveFrame) => void;
  /** How often to look for the browser and its newest page. */
  pollMs?: number;
  /**
   * The least time between frames. Chromium sends the next frame only after
   * the last one is acknowledged, so delaying the acknowledgement caps the
   * frame rate (and the CPU spent encoding) without ever dropping a frame.
   */
  minFrameMs?: number;
}

interface CdpTarget {
  id: string;
  type: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

const SCREENCAST = { format: "jpeg", quality: 55, maxWidth: 960, maxHeight: 960 };

/** Starts watching. Returns a function that stops it and closes everything. */
export function watchTestBrowser({ port, onFrame, pollMs = 400, minFrameMs = 125 }: LiveViewOptions): () => void {
  let stopped = false;
  let polling = false;
  let current: { id: string; socket: WebSocket } | null = null;
  let currentUrl = "";
  const seen = new Set<string>();

  function detach(): void {
    if (!current) return;
    current.socket.removeAllListeners();
    current.socket.on("error", () => {});
    current.socket.close();
    current = null;
  }

  function attach(target: CdpTarget): void {
    detach();
    currentUrl = target.url;
    const socket = new WebSocket(target.webSocketDebuggerUrl!, { perMessageDeflate: false });
    let messageId = 0;
    const send = (method: string, params: object): void => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: ++messageId, method, params }));
    };

    socket.on("open", () => send("Page.startScreencast", SCREENCAST));
    socket.on("message", (raw) => {
      let msg: { method?: string; params?: { data: string; sessionId: number } };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.method !== "Page.screencastFrame" || !msg.params) return;
      const { data, sessionId } = msg.params;
      onFrame({ data, url: currentUrl });
      setTimeout(() => send("Page.screencastFrameAck", { sessionId }), minFrameMs);
    });
    // A page closing at the end of a test closes this socket too. Nothing to
    // do: the next poll finds the page the next test opens.
    socket.on("error", () => {});
    socket.on("close", () => {
      if (current?.socket === socket) current = null;
    });
    current = { id: target.id, socket };
  }

  async function poll(): Promise<void> {
    if (stopped || polling) return;
    polling = true;
    try {
      let targets: CdpTarget[];
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
        targets = (await res.json()) as CdpTarget[];
      } catch {
        return; // the browser isn't up yet, or a test just closed it
      }
      if (stopped) return;
      const pages = targets.filter((t) => t.type === "page" && t.webSocketDebuggerUrl);
      const fresh = pages.filter((p) => !seen.has(p.id));
      for (const p of fresh) seen.add(p.id);

      const stillOpen = current ? pages.find((p) => p.id === current!.id) : undefined;
      if (fresh.length > 0) {
        // A page we haven't seen: the next test has started. Follow it.
        attach(fresh[0]);
      } else if (stillOpen) {
        currentUrl = stillOpen.url;
      } else if (pages.length > 0) {
        attach(pages[0]);
      } else {
        detach();
      }
    } finally {
      polling = false;
    }
  }

  const timer = setInterval(() => void poll(), pollMs);
  void poll();

  return () => {
    stopped = true;
    clearInterval(timer);
    detach();
  };
}
