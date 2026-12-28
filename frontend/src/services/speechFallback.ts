/**
 * Auto-speak dispatch for one accepted sign.
 *
 * `playClipsInOrder()` resolves - it does not reject - with the URLs it could
 * not play in `skipped`. A `.catch()` therefore never runs for a missing or
 * broken bundled clip, which used to drop the word silently. This helper owns
 * that decision so it can be tested without a browser, a sound card or the
 * speech service:
 *
 *   1. Kannada with a bundled clip: play it.
 *   2. Clip played: done, no speech engine is involved.
 *   3. Clip skipped/failed (or no clip URL exists): fall back to the normal
 *      speech pipeline with the SAME dedupe key as before.
 *   4. Both failed: return a clear TtsError. The caller keeps the recognised
 *      text on screen; this helper never mutates it.
 *
 * English and Hindi never look for a clip and go straight to the speech
 * pipeline, preserving their existing behaviour.
 */

import { clipUrl, playClipsInOrder, type ClipPlayResult } from './knClips.ts'
import { LANGUAGE_LABELS } from './speech/bcp47.ts'
import type { SpeakOutcome, TtsError } from './speech/types.ts'
import { speechPlanForSign, type Language, type SignId } from './translation.ts'

/** Shape of the existing speech hook's `speak` (now returns the real outcome). */
export interface SpeakText {
  (
    text: string,
    language: Language,
    overrides?: { rate?: number; pitch?: number; dedupeKey?: string; force?: boolean },
  ): Promise<SpeakOutcome>
}

export type ClipPlayback = ClipPlayResult

export type ClipPlaybackRunner = (urls: string[]) => Promise<ClipPlayback>

export interface SpeakSignWithClipOptions {
  /** Injected for tests; defaults to the real ordered clip player. */
  playClips?: ClipPlaybackRunner
}

export interface SpeakSignWithClipResult {
  /** True when the word was actually produced (clip or speech). */
  spoken: boolean
  /** Where the audio came from, for logging and tests. */
  source: 'clip' | 'speech' | 'none'
  /** Bundled clip URL, or null when this language/sign has no clip. */
  clipUrl: string | null
  /** Clip URLs that could not be played (empty when the clip played). */
  skippedClips: string[]
  /** Non-null only when both the clip and the speech fallback failed. */
  error: TtsError | null
}

function failedOutcome(text: string, language: Language, error: unknown): SpeakOutcome {
  return {
    ok: false,
    provider: null,
    text,
    language,
    lang: '',
    voiceName: null,
    voiceLang: null,
    voiceMatch: 'unavailable',
    missingVoice: true,
    error: {
      kind: 'request-failed',
      message: error instanceof Error ? error.message : 'The speech provider failed.',
      retryable: true,
    },
  }
}

function failureError(
  planText: string,
  language: Language,
  skippedClips: string[],
  fallbackError: TtsError | null,
): TtsError {
  const label = LANGUAGE_LABELS[language]
  const reasons: string[] = []
  if (skippedClips.length > 0) reasons.push('the bundled Kannada clip could not be played')
  reasons.push(fallbackError?.message ?? 'no speech engine produced audio')

  return {
    kind: skippedClips.length > 0 ? 'playback-failed' : (fallbackError?.kind ?? 'request-failed'),
    message: `Could not speak "${planText}" in ${label}: ${reasons.join('; ')}. The ${label} translation remains on screen.`,
    action: fallbackError?.action,
    retryable: fallbackError?.retryable ?? true,
    needsNetwork: fallbackError?.needsNetwork,
  }
}

/**
 * Speak one accepted sign, preferring the bundled Kannada clip and falling
 * back to the normal speech pipeline when the clip is missing or cannot play.
 *
 * The recognised text itself is never modified; on total failure the returned
 * TtsError is the only thing the caller needs to display.
 */
export async function speakSignWithClip(
  signId: string,
  language: Language,
  speakText: SpeakText,
  options: SpeakSignWithClipOptions = {},
): Promise<SpeakSignWithClipResult> {
  const plan = speechPlanForSign(signId, language)
  if (!plan.text.trim()) {
    // STILL / SPACE and unknown classes have nothing to say; there is no word
    // to lose and no error to show.
    return { spoken: false, source: 'none', clipUrl: null, skippedClips: [], error: null }
  }

  const playClips = options.playClips ?? playClipsInOrder
  const clip = language === 'kn' ? clipUrl(signId as SignId, 'kn') : null

  // English and Hindi have no bundled clips: keep their existing direct path.
  if (!clip) {
    let outcome: SpeakOutcome
    try {
      outcome = await speakText(plan.text, language, { dedupeKey: `${language}:${signId}` })
    } catch (error) {
      outcome = failedOutcome(plan.text, language, error)
    }
    if (outcome.ok) {
      return { spoken: true, source: 'speech', clipUrl: null, skippedClips: [], error: null }
    }
    return {
      spoken: false,
      source: 'none',
      clipUrl: null,
      skippedClips: [],
      error: failureError(plan.text, language, [], outcome.error),
    }
  }

  let playback: ClipPlayback
  try {
    playback = await playClips([clip])
  } catch {
    // playClipsInOrder is documented not to reject, but a throwing audio
    // factory (or a future change) must not leave the word unsaid.
    playback = { played: [], skipped: [clip] }
  }

  if (playback.played.includes(clip)) {
    return { spoken: true, source: 'clip', clipUrl: clip, skippedClips: [], error: null }
  }

  // The clip did not play. This is the branch the old .catch() never reached.
  // Normalise the report so the error always names the URL that failed.
  const skippedClips = playback.skipped.includes(clip) ? playback.skipped : [clip]
  let outcome: SpeakOutcome
  try {
    outcome = await speakText(plan.text, language, { dedupeKey: `${language}:${signId}` })
  } catch (error) {
    outcome = failedOutcome(plan.text, language, error)
  }

  if (outcome.ok) {
    return {
      spoken: true,
      source: 'speech',
      clipUrl: clip,
      skippedClips,
      error: null,
    }
  }

  return {
    spoken: false,
    source: 'none',
    clipUrl: clip,
    skippedClips,
    error: failureError(plan.text, language, skippedClips, outcome.error),
  }
}