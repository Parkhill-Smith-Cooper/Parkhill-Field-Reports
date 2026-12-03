import { describe, expect, it, vi } from "vitest";

import {
  appendDictation,
  createDictation,
  DICTATION_NEEDS_SIGNAL,
  dictationErrorMessage,
  speechRecognitionCtor,
  type SpeechRecognitionLike,
  type SpeechResultEventLike,
} from "@/lib/ca/dictation";

class FakeRecognition implements SpeechRecognitionLike {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((event: SpeechResultEventLike) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
  abort() {
    this.aborted = true;
  }
  emit(results: Array<[string, boolean]>, resultIndex = 0) {
    this.onresult?.({
      resultIndex,
      results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })),
    });
  }
}

function setup() {
  const callbacks = {
    onFinal: vi.fn(),
    onInterim: vi.fn(),
    onListeningChange: vi.fn(),
    onError: vi.fn(),
  };
  const dictation = createDictation(FakeRecognition, callbacks, "en-US");
  return { dictation, callbacks };
}

describe("appendDictation", () => {
  it("capitalises the first phrase", () => {
    expect(appendDictation("", "duct leak at the ceiling", 2000)).toBe("Duct leak at the ceiling");
  });

  it("joins with a space mid-sentence and capitalises after a full stop", () => {
    expect(appendDictation("Duct leak", "at the ceiling", 2000)).toBe("Duct leak at the ceiling");
    expect(appendDictation("Duct leak.", "insulation torn", 2000)).toBe("Duct leak. Insulation torn");
    expect(appendDictation("Duct leak.  ", " insulation  torn ", 2000)).toBe("Duct leak. Insulation torn");
  });

  it("starts a new line without a leading space", () => {
    expect(appendDictation("Line one\n", "line two", 2000)).toBe("Line one\nLine two");
  });

  it("ignores an empty phrase and never exceeds the limit", () => {
    expect(appendDictation("Note", "   ", 2000)).toBe("Note");
    expect(appendDictation("12345", "abcdef", 8)).toBe("12345 ab");
  });
});

describe("dictationErrorMessage", () => {
  it("stays quiet for silence and aborts, and explains the rest", () => {
    expect(dictationErrorMessage("no-speech")).toBeNull();
    expect(dictationErrorMessage("aborted")).toBeNull();
    expect(dictationErrorMessage("network")).toBe(DICTATION_NEEDS_SIGNAL);
    expect(dictationErrorMessage("not-allowed")).toMatch(/Microphone access is blocked/);
    expect(dictationErrorMessage("something-new")).toBeTruthy();
  });
});

describe("speechRecognitionCtor", () => {
  it("finds the standard or webkit recognizer, or none", () => {
    expect(speechRecognitionCtor({})).toBeNull();
    expect(speechRecognitionCtor(undefined)).toBeNull();
    expect(speechRecognitionCtor({ webkitSpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
    expect(speechRecognitionCtor({ SpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
  });
});

describe("createDictation", () => {
  it("configures and starts a continuous session with interim results", () => {
    const { dictation, callbacks } = setup();
    dictation.start();
    const r = FakeRecognition.last!;
    expect(r.started).toBe(true);
    expect(r.continuous).toBe(true);
    expect(r.interimResults).toBe(true);
    expect(r.lang).toBe("en-US");
    expect(callbacks.onListeningChange).toHaveBeenLastCalledWith(true);
  });

  it("commits only final results and reports the interim phrase", () => {
    const { dictation, callbacks } = setup();
    dictation.start();
    const r = FakeRecognition.last!;
    r.emit([["duct leak", false]]);
    expect(callbacks.onFinal).not.toHaveBeenCalled();
    expect(callbacks.onInterim).toHaveBeenLastCalledWith("duct leak");
    r.emit([["duct leak at the ceiling", true], [" near", false]]);
    expect(callbacks.onFinal).toHaveBeenCalledWith("duct leak at the ceiling");
    expect(callbacks.onInterim).toHaveBeenLastCalledWith("near");
    // Earlier results are not repeated.
    r.emit([["duct leak at the ceiling", true], ["near the grille", true]], 1);
    expect(callbacks.onFinal).toHaveBeenCalledTimes(2);
    expect(callbacks.onFinal).toHaveBeenLastCalledWith("near the grille");
  });

  it("keeps the last phrase after stop and ends on onend", () => {
    const { dictation, callbacks } = setup();
    dictation.start();
    const r = FakeRecognition.last!;
    dictation.stop();
    expect(r.stopped).toBe(true);
    expect(callbacks.onListeningChange).toHaveBeenLastCalledWith(false);
    r.emit([["last words", true]]);
    expect(callbacks.onFinal).toHaveBeenCalledWith("last words");
    r.onend?.();
    expect(callbacks.onInterim).toHaveBeenLastCalledWith("");
  });

  it("drops everything on cancel", () => {
    const { dictation } = setup();
    dictation.start();
    const r = FakeRecognition.last!;
    dictation.cancel();
    expect(r.aborted).toBe(true);
    expect(r.onresult).toBeNull();
    expect(r.onerror).toBeNull();
    expect(r.onend).toBeNull();
  });

  it("reports errors worth showing and ends when the browser does", () => {
    const { dictation, callbacks } = setup();
    dictation.start();
    const r = FakeRecognition.last!;
    r.onerror?.({ error: "no-speech" });
    expect(callbacks.onError).not.toHaveBeenCalled();
    r.onerror?.({ error: "network" });
    expect(callbacks.onError).toHaveBeenCalledWith(DICTATION_NEEDS_SIGNAL);
    r.onend?.();
    expect(callbacks.onListeningChange).toHaveBeenLastCalledWith(false);
  });

  it("reports a recognizer that refuses to start", () => {
    const callbacks = { onFinal: vi.fn(), onInterim: vi.fn(), onListeningChange: vi.fn(), onError: vi.fn() };
    class Broken extends FakeRecognition {
      start() {
        throw new Error("InvalidStateError");
      }
    }
    createDictation(Broken, callbacks, "en-US").start();
    expect(callbacks.onError).toHaveBeenCalledWith("Voice typing could not start.");
    expect(callbacks.onListeningChange).toHaveBeenLastCalledWith(false);
  });
});
