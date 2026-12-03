"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { notifyError } from "@/components/ui/toaster";
import { createDictation, speechRecognitionCtor } from "@/lib/ca/dictation";

const noSubscribe = () => () => {};

/** Whether this browser offers voice typing. False while rendering on the server. */
export function useSpeechSupported(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => speechRecognitionCtor() !== null,
    () => false,
  );
}

/**
 * Voice typing: `start(onFinal)` listens and passes each finished phrase to
 * `onFinal`; `interim` is the phrase being spoken. Listening stops when the
 * component unmounts.
 */
export function useSpeechToText() {
  const supported = useSpeechSupported();
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const controller = useRef<ReturnType<typeof createDictation> | null>(null);

  useEffect(() => () => controller.current?.cancel(), []);

  function start(onFinal: (text: string) => void) {
    const Ctor = speechRecognitionCtor();
    if (!Ctor) return;
    controller.current?.cancel();
    controller.current = createDictation(
      Ctor,
      {
        onFinal,
        onInterim: setInterim,
        onListeningChange: setListening,
        onError: (message) => notifyError(message),
      },
      navigator.language || "en-US",
    );
    controller.current.start();
  }

  function stop() {
    controller.current?.stop();
  }

  function cancel() {
    controller.current?.cancel();
    setListening(false);
    setInterim("");
  }

  return { supported, listening, interim, start, stop, cancel };
}
