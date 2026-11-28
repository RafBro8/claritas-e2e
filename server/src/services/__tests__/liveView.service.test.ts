import { createServer, type Server as HttpServer } from "http";
import type { AddressInfo } from "net";
import { describe, it, expect, afterEach } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { watchTestBrowser, type LiveFrame } from "../liveView.service";

/**
 * A stand-in for Chromium's DevTools port: /json/list returns whatever pages
 * the test says are open, and each page's websocket answers startScreencast
 * with a frame, like the real browser does. The server CI runs has no
 * browser, so this is what the service is tested against.
 */
interface FakePage {
  id: string;
  url: string;
}
class FakeBrowser {
  pages: FakePage[] = [];
  started: string[] = [];
  acks: string[] = [];
  sockets: WebSocket[] = [];
  private http: HttpServer;
  private wss = new WebSocketServer({ noServer: true });
  port = 0;

  constructor() {
    this.http = createServer((req, res) => {
      if (req.url !== "/json/list") return void res.writeHead(404).end();
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(this.pages.map((p) => ({ ...p, type: "page", webSocketDebuggerUrl: `ws://127.0.0.1:${this.port}/devtools/page/${p.id}` }))));
    });
    this.http.on("upgrade", (req, socket, head) => {
      const id = req.url!.split("/").pop()!;
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.sockets.push(ws);
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.method === "Page.startScreencast") {
            this.started.push(id);
            ws.send(JSON.stringify({ method: "Page.screencastFrame", params: { data: `frame-of-${id}`, sessionId: 1 } }));
          }
          if (msg.method === "Page.screencastFrameAck") this.acks.push(id);
        });
      });
    });
  }
  listen(port = 0): Promise<number> {
    return new Promise((resolve) => this.http.listen(port, "127.0.0.1", () => resolve((this.port = (this.http.address() as AddressInfo).port))));
  }
  close(): Promise<void> {
    for (const s of this.sockets) s.terminate();
    this.wss.close();
    return new Promise((resolve) => this.http.close(() => resolve()));
  }
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const { port } = s.address() as AddressInfo;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
};

let browser: FakeBrowser | null = null;
let stop: (() => void) | null = null;
afterEach(async () => {
  stop?.();
  stop = null;
  await browser?.close();
  browser = null;
});

describe("watchTestBrowser", () => {
  it("streams the page's frames with its address, and acknowledges each one", async () => {
    browser = new FakeBrowser();
    const port = await browser.listen();
    browser.pages = [{ id: "p1", url: "https://provisio.example/login" }];
    const frames: LiveFrame[] = [];
    stop = watchTestBrowser({ port, pollMs: 30, minFrameMs: 5, onFrame: (f) => frames.push(f) });

    await until(() => frames.length > 0 && browser!.acks.length > 0);
    expect(frames[0]).toEqual({ data: "frame-of-p1", url: "https://provisio.example/login" });
    expect(browser.acks).toContain("p1");
  });

  it("follows the next test's page when it opens", async () => {
    browser = new FakeBrowser();
    const port = await browser.listen();
    browser.pages = [{ id: "p1", url: "https://provisio.example/" }];
    const frames: LiveFrame[] = [];
    stop = watchTestBrowser({ port, pollMs: 30, minFrameMs: 5, onFrame: (f) => frames.push(f) });
    await until(() => browser!.started.includes("p1"));

    browser.pages = [{ id: "p2", url: "https://provisio.example/bookings" }, ...browser.pages];
    await until(() => frames.some((f) => f.data === "frame-of-p2"));
    expect(frames.at(-1)).toEqual({ data: "frame-of-p2", url: "https://provisio.example/bookings" });
  });

  it("waits quietly until the browser starts, then picks it up", async () => {
    const port = await freePort();
    const frames: LiveFrame[] = [];
    stop = watchTestBrowser({ port, pollMs: 30, minFrameMs: 5, onFrame: (f) => frames.push(f) });
    await new Promise((r) => setTimeout(r, 150)); // nothing listening yet: no errors, no frames
    expect(frames).toHaveLength(0);

    browser = new FakeBrowser();
    await browser.listen(port);
    browser.pages = [{ id: "p1", url: "https://provisio.example/" }];
    await until(() => frames.length > 0);
  });

  it("lets go of the page once stopped", async () => {
    browser = new FakeBrowser();
    const port = await browser.listen();
    browser.pages = [{ id: "p1", url: "https://provisio.example/" }];
    stop = watchTestBrowser({ port, pollMs: 30, minFrameMs: 5, onFrame: () => {} });
    await until(() => browser!.started.length === 1);

    stop();
    stop = null;
    await until(() => browser!.sockets.every((s) => s.readyState === s.CLOSED || s.readyState === s.CLOSING));
    browser.pages = [{ id: "p2", url: "https://provisio.example/" }];
    await new Promise((r) => setTimeout(r, 150));
    expect(browser.started).toEqual(["p1"]);
  });
});
