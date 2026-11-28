import { useEffect, useState } from "react";
import { useSocket } from "../context/SocketContext";
import type { RunFrameEvent } from "../types";

export interface LiveFrame {
  /** A data: URL, ready for an <img>. */
  src: string;
  url: string;
}

/**
 * The latest frame of the given run's test browser, or null before the
 * first one arrives. Kept apart from useRunStream on purpose: frames come
 * several times a second, and only the live browser panel needs to redraw
 * for them, not the whole Dashboard. Switching to a new run clears it.
 */
export function useRunFrame(runId: string | null): LiveFrame | null {
  const { socket } = useSocket();
  const [frame, setFrame] = useState<LiveFrame | null>(null);

  useEffect(() => {
    setFrame(null);
    if (!runId) return;
    function handleFrame(evt: RunFrameEvent): void {
      if (evt.runId !== runId) return;
      setFrame({ src: `data:image/jpeg;base64,${evt.data}`, url: evt.url });
    }
    socket.on("run:frame", handleFrame);
    return () => {
      socket.off("run:frame", handleFrame);
    };
  }, [socket, runId]);

  return frame;
}
