import { afterEach, expect, it, vi } from "vitest";
import { PeerTransport } from "./transport";

class Socket {
  static OPEN = 1;
  static instances: Socket[] = [];
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onmessage?: (event: { data: string }) => void;
  onopen?: () => void;
  constructor() {
    Socket.instances.push(this);
  }
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
  close() {
    this.readyState = 3;
  }
  receive(message: unknown) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}
const candidate = {
  candidate: "candidate:1 1 udp 1 127.0.0.1 1234 typ host",
  sdpMid: "0",
  sdpMLineIndex: 0,
  usernameFragment: "fresh",
};
class Connection {
  static instances: Connection[] = [];
  ondatachannel?: (event: { channel: RTCDataChannel }) => void;
  onicecandidate?: (event: {
    candidate: { toJSON: () => typeof candidate };
  }) => void;
  localDescription?: { type: string; sdp: string };
  finishDescription?: () => void;
  constructor() {
    Connection.instances.push(this);
  }
  createDataChannel() {
    return { close() {} };
  }
  async createOffer() {
    return { type: "offer", sdp: "offer without gathered candidates" };
  }
  async createAnswer() {
    return { type: "answer", sdp: "answer without gathered candidates" };
  }
  async setRemoteDescription() {}
  async setLocalDescription(description: { type: string; sdp: string }) {
    // Gathering can begin before the setLocalDescription promise resolves.
    this.onicecandidate?.({ candidate: { toJSON: () => candidate } });
    await new Promise<void>((resolve) => {
      this.finishDescription = () => {
        this.localDescription = description;
        resolve();
      };
    });
  }
  close() {}
}
let transport: PeerTransport | undefined;
afterEach(() => {
  transport?.stop();
  transport = undefined;
  Socket.instances = [];
  Connection.instances = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function start(role: "host" | "guest", onOpen = (_peer: string) => {}) {
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ iceServers: [] }) }),
  );
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("RTCPeerConnection", Connection);
  transport = new PeerTransport({
    endpoint: "http://signaling.test",
    room: "room",
    role,
    secret: "secret",
    peer: "local",
    open: onOpen,
    message() {},
    close() {},
    status() {},
    peerError() {},
  });
  await transport.start();
  return Socket.instances[0];
}
it.each(["host", "guest"] as const)(
  "%s sends its description before early ICE candidates",
  async (role) => {
    const socket = await start(role);
    socket.receive(
      role === "host"
        ? { type: "peer", peer: "remote" }
        : {
            type: "signal",
            from: "remote",
            description: { type: "offer", sdp: "remote offer" },
          },
    );
    await vi.waitFor(() =>
      expect(Connection.instances[0]?.finishDescription).toBeDefined(),
    );
    expect(socket.sent).toEqual([]);
    Connection.instances[0].finishDescription!();
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    expect(socket.sent[0]).toMatchObject({
      type: "signal",
      to: "remote",
      description: { type: role === "host" ? "offer" : "answer" },
    });
    expect(socket.sent[1]).toEqual({ type: "signal", to: "remote", candidate });
  },
);
it("a stopped negotiation cannot publish queued candidates or its description", async () => {
  const socket = await start("host");
  socket.receive({ type: "peer", peer: "remote" });
  await vi.waitFor(() =>
    expect(Connection.instances[0]?.finishDescription).toBeDefined(),
  );
  transport!.stop();
  Connection.instances[0].onicecandidate?.({
    candidate: { toJSON: () => candidate },
  });
  Connection.instances[0].finishDescription!();
  // Drain the serialized signaling queue after the canceled description resolves.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(socket.sent).toEqual([]);
});

it.each(["open", "connecting"] as const)(
  "a remote channel arriving %s starts its handshake exactly once",
  async (initialState) => {
    const onOpen = vi.fn();
    const socket = await start("guest", onOpen);
    socket.receive({
      type: "signal",
      from: "remote",
      description: { type: "offer", sdp: "remote offer" },
    });
    await vi.waitFor(() =>
      expect(Connection.instances[0]?.finishDescription).toBeDefined(),
    );
    Connection.instances[0].finishDescription!();
    await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
    const channel = {
      readyState: initialState as RTCDataChannelState,
      onopen: undefined as (() => void) | undefined,
      onmessage: undefined as ((event: MessageEvent) => void) | undefined,
      close() {
        this.readyState = "closed";
      },
    };
    Connection.instances[0].ondatachannel!({
      channel: channel as unknown as RTCDataChannel,
    });
    expect(channel.onmessage).toBeDefined();
    expect(onOpen).toHaveBeenCalledTimes(initialState === "open" ? 1 : 0);
    channel.readyState = "open";
    channel.onopen!();
    channel.onopen!();
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("remote");
  },
);

it("retries a lost guest handshake until the host responds, then stops", async () => {
  const hello = {
    type: "hello" as const,
    version: 1 as const,
    credential: "a".repeat(43),
    name: "Oakkar",
  };
  const socket = await start("guest", () => transport!.sendHost(hello));
  socket.receive({
    type: "signal",
    from: "remote",
    description: { type: "offer", sdp: "remote offer" },
  });
  await vi.waitFor(() =>
    expect(Connection.instances[0]?.finishDescription).toBeDefined(),
  );
  Connection.instances[0].finishDescription!();
  await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
  vi.useFakeTimers();
  let attempts = 0;
  const delivered: unknown[] = [];
  const channel = {
    readyState: "open",
    bufferedAmount: 0,
    onmessage: undefined as ((event: MessageEvent) => void) | undefined,
    send(data: string) {
      // Reproduce CI's open channel with no hello received by the host.
      if (++attempts > 1) delivered.push(JSON.parse(JSON.parse(data).text));
    },
    close() {},
  };
  Connection.instances[0].ondatachannel!({
    channel: channel as unknown as RTCDataChannel,
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(attempts).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(delivered).toEqual([hello]);
  channel.onmessage!({
    data: JSON.stringify({
      type: "chunk",
      index: 0,
      count: 1,
      text: JSON.stringify({ type: "welcome", version: 1, seats: [] }),
    }),
  } as MessageEvent);
  await vi.advanceTimersByTimeAsync(5000);
  expect(attempts).toBe(2);
});

it("stops handshake retries when an open channel never receives a host reply", async () => {
  vi.useFakeTimers();
  const onOpen = vi.fn();
  const socket = await start("guest", onOpen);
  socket.receive({
    type: "signal",
    from: "remote",
    description: { type: "offer", sdp: "remote offer" },
  });
  await vi.waitFor(() =>
    expect(Connection.instances[0]?.finishDescription).toBeDefined(),
  );
  Connection.instances[0].finishDescription!();
  await vi.waitFor(() => expect(socket.sent).toHaveLength(2));
  const channel = { readyState: "open", close: vi.fn() };
  Connection.instances[0].ondatachannel!({
    channel: channel as unknown as RTCDataChannel,
  });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(channel.close).toHaveBeenCalledOnce();
  const attempts = onOpen.mock.calls.length;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(onOpen).toHaveBeenCalledTimes(attempts);
});
