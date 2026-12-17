import { useState } from "react";
import type { JoinPhase } from "../sync/join-progress";
import { secondary, Tag } from "./primitives";

export function JoinStatus({ phase }: { phase: JoinPhase }) {
  return (
    <div role="status" className="font-bold">
      {phase === "connecting" ? (
        "Connecting…"
      ) : phase === "choosing" ? (
        "Connected · choose a seat"
      ) : phase === "sending" ? (
        "Sending request…"
      ) : phase === "delivered" ? (
        <>
          <span className="text-green-800">Request delivered</span> ·{" "}
          <span>Waiting for host</span>
        </>
      ) : (
        <>
          <p>
            {phase === "approval-timeout"
              ? "Request delivered, but host approval timed out."
              : "Connection timed out before delivery was confirmed."}
          </p>
          <p className="font-normal">
            Check that the host still has joining open, then retry or leave.
          </p>
        </>
      )}
    </div>
  );
}
export function HostStatus({
  connected,
  warning,
  count,
  reconnect,
  review,
}: {
  connected: boolean;
  warning: string | null;
  count: number;
  reconnect: () => Promise<void>;
  review: () => void;
}) {
  const [error, setError] = useState("");
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <Tag tone={connected ? "green" : "coral"}>
        {connected ? "Joining open" : "Joining disconnected"}
      </Tag>
      {warning && <p role="alert">{warning}</p>}
      {count > 0 && (
        <button className={secondary} onClick={review}>
          Review {count} seat {count === 1 ? "request" : "requests"}
        </button>
      )}
      {!connected && (
        <button
          className={secondary}
          onClick={async () => {
            setError("");
            try {
              await reconnect();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Could not reconnect.");
            }
          }}
        >
          Reconnect
        </button>
      )}
      {!connected && error && <p role="alert">{error}</p>}
    </div>
  );
}
