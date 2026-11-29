'use client';

import { useCallback, useEffect, useState } from 'react';
import { pickVoice, hasNigerianVoice, type Voice } from './voices';

/**
 * The app's own voice.
 *
 * READ THE HEADER OF voices.ts BEFORE CHANGING ANYTHING HERE. The
 * short version: this only ever speaks through a voice the phone
 * already holds, so it costs no airtime and works with no signal. If
 * the only voices available are remote ones, it reports unavailable
 * and the caller shows text.
 *
 * SAFETY PROPERTIES, the same shape as the dictation hook's:
 *   - Never speaks on its own. Every utterance follows a tap.
 *   - Cancels on unmount, so navigating away cannot leave the phone
 *     talking to an empty room.
 *   - One utterance at a time: a new one cancels the last rather than
 *     queueing, because a farmer who taps twice wants the second
 *     reading, not both.
 *   - Caps the text, so nothing can read a pasted essay aloud.
 *   - Reads only strings this app composed. Nothing from the API and
 *     nothing the recogniser produced is ever spoken verbatim, except
 *     the protocol's own dosage, which is ours to show anyway.
 */

const MAX_SPEECH = 400;

/** Slightly under natural pace: this is a figure being checked. */
const RATE = 0.95;

export interface Speech {
  /** True when there is an on-device voice to speak with. */
  readonly available: boolean;
  /** True while something is being read. */
  readonly speaking: boolean;
  /** The phone has no Nigerian voice installed, and could have one. */
  readonly couldSoundNigerian: boolean;
  readonly speak: (text: string) => void;
  readonly stop: () => void;
}

function synth(): SpeechSynthesis | null {
  if (typeof window === 'undefined') return null;
  const s = window.speechSynthesis;
  return s && typeof s.speak === 'function' ? s : null;
}

export function useSpeech(): Speech {
  const [voices, setVoices] = useState<readonly SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);

  // The voice list arrives asynchronously on most engines and is
  // empty on the first read, which is why this listens rather than
  // asking once.
  useEffect(() => {
    const s = synth();
    if (s === null) return;
    const load = () => setVoices(s.getVoices() ?? []);
    load();
    s.addEventListener?.('voiceschanged', load);
    return () => {
      s.removeEventListener?.('voiceschanged', load);
      // A phone left talking after the screen closes is the one
      // failure mode nobody forgives.
      s.cancel();
    };
  }, []);

  const chosen = pickVoice(voices as readonly Voice[] as SpeechSynthesisVoice[]);

  const stop = useCallback(() => {
    synth()?.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string) => {
      const s = synth();
      if (s === null || chosen === null) return;
      if (typeof text !== 'string') return;
      const body = text.trim().slice(0, MAX_SPEECH);
      if (body === '') return;

      // Replaces rather than queues.
      s.cancel();

      const u = new SpeechSynthesisUtterance(body);
      u.voice = chosen;
      // Follow the voice, not the document: the page is in English
      // and the sentence may be Pidgin, and the engine should use the
      // voice we picked either way.
      u.lang = chosen.lang;
      u.rate = RATE;
      u.onend = () => setSpeaking(false);
      u.onerror = () => setSpeaking(false);
      setSpeaking(true);
      s.speak(u);
    },
    [chosen],
  );

  return {
    available: chosen !== null,
    speaking,
    couldSoundNigerian:
      chosen !== null && !hasNigerianVoice(voices as readonly Voice[]),
    speak,
    stop,
  };
}
