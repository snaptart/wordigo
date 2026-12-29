/**
 * Sound and haptic feedback for answers.
 *
 * The sounds are two short, quiet tones made on the spot (no audio files):
 * a rising pair for a right answer, a single low note for a wrong one. On
 * phones that support it, a right answer gives one short buzz and a wrong one
 * a double buzz. Both follow the player's settings and fail silently where a
 * browser does not allow them.
 */

import { currentSettings } from './settings';

export type FeedbackKind = 'right' | 'wrong';

type AudioContextConstructor = typeof AudioContext;

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;

  const Constructor: AudioContextConstructor | undefined =
    window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextConstructor }).webkitAudioContext;
  if (!Constructor) return null;

  audioContext = new Constructor();
  return audioContext;
}

/** One soft note: fades in and out quickly so it never clicks. */
function playNote(context: AudioContext, frequency: number, startsIn: number, duration: number, type: OscillatorType) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const start = context.currentTime + startsIn;

  oscillator.type = type;
  oscillator.frequency.value = frequency;

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.06, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.02);
}

function playSound(kind: FeedbackKind) {
  const context = getAudioContext();
  if (!context) return;

  // Browsers keep audio suspended until the page has been interacted with;
  // an answer is a click or key press, so this is allowed by then
  if (context.state === 'suspended') {
    void context.resume();
  }

  if (kind === 'right') {
    playNote(context, 659.25, 0, 0.12, 'sine');     // E5
    playNote(context, 880, 0.09, 0.16, 'sine');     // A5
  } else {
    playNote(context, 196, 0, 0.22, 'triangle');    // G3
  }
}

function buzz(kind: FeedbackKind) {
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  navigator.vibrate(kind === 'right' ? 15 : [40, 60, 40]);
}

/** Give feedback for an answer, as far as the player's settings allow. */
export function giveFeedback(kind: FeedbackKind): void {
  const settings = currentSettings();

  try {
    if (settings.soundEnabled) playSound(kind);
    if (settings.hapticsEnabled) buzz(kind);
  } catch {
    // Feedback is a nicety; a browser that refuses it must not break the game
  }
}
