import { z } from "zod";
import { fromColomboInput } from "@/lib/dates";

/** A time a few minutes gone is still "now" (a form left open); anything earlier is a mistake. */
const PAST_GRACE_MS = 5 * 60 * 1000;

export const SendAt = z.string().max(20);

/** A `datetime-local` value in Sri Lanka time, read and checked; or the error to show. */
export function readSendAt(value: string): { at: Date } | { error: string } {
  const at = fromColomboInput(value);
  if (!at) return { error: "Choose the date and time to send it." };
  if (at.getTime() < Date.now() - PAST_GRACE_MS) return { error: "That time has already passed. Choose a later time, or send it now." };
  return { at };
}
