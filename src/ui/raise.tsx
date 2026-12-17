import { useState } from "react";
import { legalActions } from "../poker/engine";
import { type Core } from "../poker/model";
import { submit } from "../sync/controller";
import { useSession } from "./use-session";
import {
  field,
  Modal,
  number,
  NumberInput,
  primary,
  secondary,
} from "./primitives";

export function Raise({ core, close }: { core: Core; close: () => void }) {
  const a = legalActions(core)!;
  const { busy, current } = useSession();
  const [revision] = useState(current!.revision);
  const stale = current?.revision !== revision;
  const [to, setTo] = useState(Math.min(a.minimum, a.maximum));
  const [error, setError] = useState("");
  const minimum = Math.min(a.minimum, a.maximum);
  const action = core.currentBet ? "raise" : "bet";
  const [empty, setEmpty] = useState(false);
  const invalid = empty
    ? "Enter a chip amount"
    : !Number.isSafeInteger(to)
      ? "Enter a whole number of chips."
      : to < minimum
        ? `Minimum ${action} is ${number(minimum)}.`
        : to > a.maximum
          ? `Maximum ${action} is ${number(a.maximum)}.`
          : "";
  return (
    <Modal
      title={`${a.player.name}: ${core.currentBet ? "raise" : "bet"}`}
      close={close}
    >
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (invalid) return;
          try {
            await submit(
              {
                type: "action",
                playerId: a.player.id,
                kind: "raise",
                to,
              },
              revision,
            );
            close();
          } catch (err) {
            setError(
              err instanceof Error ? err.message : "Could not record the bet.",
            );
          }
        }}
      >
        <label className="block font-bold">
          Total bet on this street
          <NumberInput
            aria-invalid={!!invalid}
            aria-describedby={invalid ? "raise-error" : undefined}
            autoFocus
            className={`${field} mt-2`}
            inputMode="numeric"
            step={1}
            min={minimum}
            max={a.maximum}
            value={to}
            onValueChange={(value, blank) => {
              setTo(value);
              setEmpty(blank);
            }}
            required
          />
        </label>
        {invalid && (
          <p
            id="raise-error"
            role="alert"
            className="mt-2 font-bold text-red-700"
          >
            {invalid}
          </p>
        )}
        <p className="my-3 text-sm text-slate-500">
          Add {number(Math.max(0, to - a.player.streetBet))} chips.{" "}
          {a.maximum < a.minimum
            ? "Only a short all-in is available."
            : `Minimum total ${number(a.minimum)} · maximum ${number(a.maximum)}.`}
        </p>
        {stale && (
          <p role="alert" className="mb-4 text-red-700">
            The table changed. Close this action and review the updated turn.
          </p>
        )}
        {error && (
          <p role="alert" className="mb-4 text-red-600">
            {error}
          </p>
        )}
        <div className="mb-5 flex gap-2">
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setEmpty(false);
              setTo(minimum);
            }}
          >
            Minimum
          </button>
          <button
            type="button"
            className={secondary}
            onClick={() => {
              setEmpty(false);
              setTo(a.maximum);
            }}
          >
            All-in
          </button>
        </div>
        <button className={`${primary} w-full`} disabled={busy || stale}>
          {to === a.maximum ? "Confirm all-in" : `Record ${action}`} to{" "}
          {number(to)}
        </button>
      </form>
    </Modal>
  );
}
