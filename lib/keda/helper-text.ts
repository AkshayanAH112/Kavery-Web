/**
 * The words of a class-helper notification, in Tamil and in English. Client-safe:
 * the push notification, the WhatsApp message staff send, the console's preview and
 * the parent page all use these, so a family reads the same thing wherever it
 * reaches them.
 */
import { nextMeetingText } from "@/lib/keda/meeting-text";

export const HELPER_KINDS = ["invite", "reminder"] as const;
export type HelperKind = (typeof HELPER_KINDS)[number];
export const HELPER_KIND_LABELS: Record<HelperKind, string> = { invite: "Invitation", reminder: "Reminder" };

export const HELPER_TITLE = "வகுப்பு உதவி · Class helper";

/** The class a duty is for: its day (any time on it), the "HH:MM" it starts, its grade. */
export type Duty = { name: string; grade: number; date: string; time: string | null };

/** "Saturday 12 December at 8:00 am" / "டிசம்பர் 12 (சனி), காலை 8:00 மணிக்கு" */
const when = (duty: Duty, locale: "ta" | "en") => nextMeetingText({ date: duty.date, time: duty.time, venue: null }, locale);

export function helperText(kind: HelperKind, duty: Duty) {
  if (kind === "reminder")
    return {
      ta: `நினைவூட்டல்: ${when(duty, "ta")} நடைபெறும் தரம் ${duty.grade} வகுப்பில் உதவுவதற்காக உங்களை எதிர்பார்க்கிறோம். வர இயலாவிட்டால் தயவுசெய்து KEDA நிர்வாகத்துக்குத் தெரிவியுங்கள்.`,
      en: `Reminder: we are expecting you to help at the Grade ${duty.grade} class on ${when(duty, "en")}. If you cannot come, please let the KEDA staff know.`,
    };
  return {
    ta: `அன்புள்ள பெற்றோரே, ${when(duty, "ta")} நடைபெறும் தரம் ${duty.grade} வகுப்பின் மேற்பார்வைக்கும் ஏற்பாடுகளுக்கும் உதவுமாறு ${duty.name} இன் பெற்றோராகிய உங்களை அன்புடன் அழைக்கிறோம். ஏதேனும் தேவைப்பட்டால் KEDA நிர்வாகத்தைத் தொடர்புகொள்ளுங்கள்.`,
    en: `Dear parent of ${duty.name}, you are invited to help with supervision and arrangements at the Grade ${duty.grade} class on ${when(duty, "en")}. If you need anything, please contact the KEDA staff.`,
  };
}

/** Sent once, when a family has now been invited to two or more classes in a row and came to none of them. */
export function missedText({ name, missed }: { name: string; missed: number }) {
  return {
    ta: `அன்புள்ள பெற்றோரே, உதவிக்காக அழைக்கப்பட்ட கடந்த ${missed} வகுப்புகளுக்கும் நீங்கள் வரவில்லை. அடுத்த முறை வர இயலாவிட்டால் தயவுசெய்து KEDA நிர்வாகத்துக்கு முன்கூட்டியே தெரிவியுங்கள்.`,
    en: `Dear parent of ${name}, you were invited to help at the last ${missed} classes and did not come. If you cannot come next time, please let the KEDA staff know beforehand.`,
  };
}
