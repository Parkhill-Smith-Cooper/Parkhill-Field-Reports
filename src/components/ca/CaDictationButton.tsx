"use client";

import { IconButton } from "@chakra-ui/react";
import { LuMic, LuSquare } from "react-icons/lu";

/**
 * The mic for voice typing: tap to start, tap again to stop. Rendered only
 * where the browser supports it; disabled with no signal.
 */
export function CaDictationButton(props: {
  supported: boolean;
  listening: boolean;
  online: boolean;
  onStart: () => void;
  onStop: () => void;
  testId?: string;
}) {
  if (!props.supported) return null;
  return (
    <IconButton
      data-testid={props.testId}
      aria-label={props.listening ? "Stop voice typing" : "Start voice typing"}
      aria-pressed={props.listening}
      title={props.online ? undefined : "Voice typing needs a signal"}
      size="lg"
      variant={props.listening ? "solid" : "outline"}
      colorPalette={props.listening ? "red" : "gray"}
      animation={props.listening ? "pulse" : undefined}
      disabled={!props.online && !props.listening}
      onClick={props.listening ? props.onStop : props.onStart}
    >
      {props.listening ? <LuSquare /> : <LuMic />}
    </IconButton>
  );
}
