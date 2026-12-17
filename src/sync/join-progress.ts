import { createId } from "../id";

export type JoinPhase =
  | "connecting"
  | "choosing"
  | "sending"
  | "delivered"
  | "delivery-timeout"
  | "approval-timeout";

/** Only a matching host receipt starts the approval deadline. */
export class JoinProgress {
  private timer?: ReturnType<typeof setTimeout>;
  private request?: string;
  private delivered = false;
  constructor(private publish: (phase: JoinPhase) => void) {}

  reset() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.request = undefined;
    this.delivered = false;
  }
  connect() {
    this.reset();
    this.publish("connecting");
    this.timer = setTimeout(() => this.publish("delivery-timeout"), 30_000);
  }
  disconnected() {
    // Keep an outstanding delivery deadline even if negotiation repeatedly fails.
    if (this.delivered || !this.timer) this.connect();
  }
  roster(resetRequest = false) {
    if (this.request && !resetRequest) return;
    this.reset();
    this.publish("choosing");
  }
  send() {
    this.reset();
    this.request = createId();
    this.publish("sending");
    this.timer = setTimeout(() => this.publish("delivery-timeout"), 15_000);
    return this.request;
  }
  // Transport retries hello until the first reply. Replaying the same request
  // must not move the deadline or invalidate a receipt already in flight.
  replay() {
    return this.request ?? this.send();
  }
  receipt(id: string) {
    if (id !== this.request || this.delivered) return;
    this.delivered = true;
    clearTimeout(this.timer);
    this.publish("delivered");
    this.timer = setTimeout(() => this.publish("approval-timeout"), 60_000);
  }
}

export const seatTaken =
  "That seat was taken. Choose another seat and request approval.";
export const seatRevoked =
  "The host disconnected your seat. Choose a seat to request approval again.";
