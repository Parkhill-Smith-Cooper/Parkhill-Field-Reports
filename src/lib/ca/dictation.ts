/**
 * Voice typing with the browser's own speech recognition (Web Speech API):
 * Chrome on Android, Safari on iPhone and iPad. Nothing is uploaded by this
 * app; the browser hands audio to its own dictation service (Google or Apple),
 * so most devices need a signal. Framework-free so it can be unit tested with a
 * fake recognizer.
 */

/** The part of `SpeechRecognition` used here (not in TypeScript's DOM lib). */
export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface SpeechResultEventLike {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** The browser's recognizer, or null where voice typing isn't available. */
export function speechRecognitionCtor(scope: unknown = typeof window === "undefined" ? undefined : window): SpeechRecognitionCtor | null {
  if (!scope) return null;
  const w = scope as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const DICTATION_NEEDS_SIGNAL = "Voice typing needs a signal. Use your keyboard's mic, or type.";

/** A user-facing message for a recognizer error, or null when it isn't worth one. */
export function dictationErrorMessage(code: string): string | null {
  switch (code) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone access is blocked. Allow it in your browser settings to use voice typing.";
    case "audio-capture":
      return "The browser can't hear a microphone. Check one is connected and that your device's privacy settings let the browser use it.";
    case "network":
      return DICTATION_NEEDS_SIGNAL;
    default:
      return "Voice typing stopped unexpectedly.";
  }
}

/**
 * Adds a dictated phrase to the end of existing text: a space between them,
 * a capital letter when it starts a sentence, and never past `maxLength`.
 */
export function appendDictation(existing: string, spoken: string, maxLength: number): string {
  const phrase = spoken.trim().replace(/\s+/g, " ");
  if (!phrase) return existing;
  const before = existing.replace(/[ \t]+$/, "");
  const startsSentence = before === "" || /[.!?\n]$/.test(before);
  const text = startsSentence ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : phrase;
  const joiner = before === "" || before.endsWith("\n") ? "" : " ";
  return (before + joiner + text).slice(0, maxLength);
}

export interface DictationCallbacks {
  /** A finished phrase. */
  onFinal: (text: string) => void;
  /** The phrase being spoken now; "" when there is none. */
  onInterim: (text: string) => void;
  onListeningChange: (listening: boolean) => void;
  onError: (message: string) => void;
}

/** One dictation session at a time on a recognizer, with start / stop. */
export function createDictation(Ctor: SpeechRecognitionCtor, callbacks: DictationCallbacks, lang: string) {
  let recognition: SpeechRecognitionLike | null = null;

  function finish() {
    recognition = null;
    callbacks.onInterim("");
    callbacks.onListeningChange(false);
  }

  const controller = {
    start() {
      // A session still winding down after stop() makes way for the new one.
      controller.cancel();
      const r = new Ctor();
      r.lang = lang;
      r.continuous = true;
      r.interimResults = true;
      r.onresult = (event) => {
        let interim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0]?.transcript ?? "";
          if (result.isFinal) callbacks.onFinal(transcript);
          else interim += transcript;
        }
        callbacks.onInterim(interim.trim());
      };
      r.onerror = (event) => {
        const message = dictationErrorMessage(event.error);
        if (message) callbacks.onError(message);
      };
      // Fires after stop(), after an error, and when iOS ends a session itself.
      r.onend = () => {
        if (recognition === r) finish();
      };
      recognition = r;
      try {
        r.start();
        callbacks.onListeningChange(true);
      } catch {
        finish();
        callbacks.onError("Voice typing could not start.");
      }
    },
    /** Stops listening; the phrase in progress still arrives as a final result. */
    stop() {
      const r = recognition;
      if (!r) return;
      callbacks.onListeningChange(false);
      try {
        r.stop();
      } catch {
        finish();
      }
    },
    /** Stops at once and drops anything not yet final (the sheet is closing). */
    cancel() {
      const r = recognition;
      if (!r) return;
      r.onresult = null;
      r.onerror = null;
      r.onend = null;
      recognition = null;
      try {
        r.abort();
      } catch {
        // Already stopped.
      }
    },
  };
  return controller;
}
