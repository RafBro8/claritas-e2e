import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { LiveBrowser } from "../LiveBrowser";
import type { RunFrameEvent } from "../../../types";

// Same no-network stand-in for socket.io as the useRunStream tests use.
const { fakeSocket } = vi.hoisted(() => {
  class FakeSocket {
    listeners: Record<string, Array<(payload: unknown) => void>> = {};
    on(event: string, handler: (payload: unknown) => void): void {
      (this.listeners[event] ??= []).push(handler);
    }
    off(event: string, handler: (payload: unknown) => void): void {
      this.listeners[event] = (this.listeners[event] ?? []).filter((h) => h !== handler);
    }
    trigger(event: string, payload: unknown): void {
      for (const handler of [...(this.listeners[event] ?? [])]) handler(payload);
    }
  }
  return { fakeSocket: new FakeSocket() };
});

vi.mock("../../../context/SocketContext", () => ({
  useSocket: () => ({ socket: fakeSocket, connected: true }),
}));

const frame = (overrides: Partial<RunFrameEvent> = {}): RunFrameEvent => ({
  runId: "run_a",
  data: "AAAA",
  url: "https://provisio.example/login",
  ...overrides,
});

beforeEach(() => {
  fakeSocket.listeners = {};
});

describe("LiveBrowser", () => {
  it("invites a run before there is one", () => {
    render(<LiveBrowser runId={null} isRunning={false} />);
    expect(screen.getByText(/watch the test browser click through the app here/i)).toBeInTheDocument();
    expect(screen.getByTestId("live-browser-url")).toHaveTextContent("about:blank");
  });

  it("waits for the first page once a run starts", () => {
    render(<LiveBrowser runId="run_a" isRunning={true} />);
    expect(screen.getByText(/waiting for the test browser/i)).toBeInTheDocument();
  });

  it("shows the browser's latest frame and address while the run goes", () => {
    render(<LiveBrowser runId="run_a" isRunning={true} />);
    act(() => fakeSocket.trigger("run:frame", frame()));
    act(() => fakeSocket.trigger("run:frame", frame({ data: "BBBB", url: "https://provisio.example/bookings" })));

    const img = screen.getByRole("img", { name: /test browser/i });
    expect(img).toHaveAttribute("src", "data:image/jpeg;base64,BBBB");
    expect(screen.getByTestId("live-browser-url")).toHaveTextContent("https://provisio.example/bookings");
    expect(screen.getByText("Live")).toBeInTheDocument();
  });

  it("ignores frames from a different run", () => {
    render(<LiveBrowser runId="run_a" isRunning={true} />);
    act(() => fakeSocket.trigger("run:frame", frame({ runId: "run_other" })));
    expect(screen.queryByRole("img", { name: /test browser/i })).not.toBeInTheDocument();
  });

  it("keeps the last frame up once the run finishes", () => {
    const { rerender } = render(<LiveBrowser runId="run_a" isRunning={true} />);
    act(() => fakeSocket.trigger("run:frame", frame()));
    rerender(<LiveBrowser runId="run_a" isRunning={false} />);
    expect(screen.getByRole("img", { name: /test browser/i })).toBeInTheDocument();
    expect(screen.getByText("Run finished")).toBeInTheDocument();
  });

  it("starts clean for the next run", () => {
    const { rerender } = render(<LiveBrowser runId="run_a" isRunning={false} />);
    act(() => fakeSocket.trigger("run:frame", frame()));
    rerender(<LiveBrowser runId="run_b" isRunning={true} />);
    expect(screen.queryByRole("img", { name: /test browser/i })).not.toBeInTheDocument();
    expect(screen.getByText(/waiting for the test browser/i)).toBeInTheDocument();
  });
});
