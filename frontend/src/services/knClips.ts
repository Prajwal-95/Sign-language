/**
 * Pre-generated Kannada audio clips for the fixed ISL vocabulary.
 *
 * One 16 kHz mono WAV clip per speakable model sign class, synthesised
 * offline with Meta's `facebook/mms-tts-kan` (Massively Multilingual Speech,
 * VITS). Licence: CC-BY-NC-4.0 - attribution required, non-commercial use only.
 * See AUDIO_LICENSE.md in the repository root for the exact terms and sources.
 *
 * These clips ship with the app bundle (public/audio/kn/<SIGN_ID>.wav), so
 * Kannada speech works for the fixed vocabulary without the local TTS service,
 * without a browser Kannada voice, and with nothing leaving the device.
 *
 * Words outside the fixed vocabulary have no clip; callers must handle that
 * explicitly (skip + clear message) instead of falling back to an English
 * voice or silent failure.
 */

import type { SignId, Language } from './translation.ts'

/** Every sign class that has a pre-generated Kannada clip: all speakable
 *  classes except STILL (hand-down pause, no text) and SPACE (separator). */
export const KANNADA_CLIP_IDS: readonly SignId[] = [
  'HELLO',
  'THANK_YOU',
  'GOOD_MORNING',
  'GOOD_AFTERNOON',
  'WHAT_IS_YOUR_NAME',
  'MAYBE',
  'COME',
  'DRINK',
  'GIVE',
  'CLEAN',
  'COOK',
  'CLOSE',
  'BREAK',
  'POUR',
  'CRY',
  'JUMP',
  'TEA',
  'KEY',
  'WIFE',
] as const

/** URL of the bundled clip for `signId` in `language`, or null when no clip
 *  exists (other languages, STILL, SPACE, or any unknown sign). */
export function clipUrl(signId: SignId, language: Language): string | null {
  if (language !== 'kn') return null
  return (KANNADA_CLIP_IDS as readonly string[]).includes(signId)
    ? `/audio/kn/${signId}.wav`
    : null
}

/** The result of playing a list of clips in order. */
export interface ClipPlayResult {
  /** URLs that finished playing, in playback order. */
  played: string[]
  /** URLs that failed to load or play, in encounter order. */
  skipped: string[]
}

function defaultAudioFactory(): HTMLAudioElement | null {
  return typeof Audio === 'undefined' ? null : new Audio()
}

/**
 * Play clip URLs one at a time, in order - the next clip starts only after the
 * previous one has finished. A clip that fails to load or play is skipped and
 * reported; the rest of the list still plays. Resolves when every clip has
 * either finished or been skipped.
 */
export async function playClipsInOrder(
  urls: string[],
  options: { audioFactory?: () => HTMLAudioElement | null } = {},
): Promise<ClipPlayResult> {
  const { audioFactory = defaultAudioFactory } = options
  const played: string[] = []
  const skipped: string[] = []

  for (const url of urls) {
    const audio = audioFactory()
    if (!audio) {
      skipped.push(url)
      continue
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        audio.removeEventListener('ended', onEnded)
        audio.removeEventListener('error', onError)
        audio.src = ''
      }
      const onEnded = () => {
        if (settled) return
        settled = true
        cleanup()
        resolve()
      }
      const onError = () => {
        if (settled) return
        settled = true
        cleanup()
        reject(new Error(`clip failed: ${url}`))
      }
      audio.addEventListener('ended', onEnded, { once: true })
      audio.addEventListener('error', onError, { once: true })
      audio.src = url
      const playedPromise = audio.play()
      if (playedPromise !== undefined && typeof playedPromise.then === 'function') {
        playedPromise.catch(onError)
      }
    }).then(
      () => played.push(url),
      () => skipped.push(url),
    )
  }

  return { played, skipped }
}

/**
 * Speak a sentence (list of internal sign IDs) in Kannada by playing the
 * bundled clips word by word, in sentence order. Signs without a clip are
 * reported as `missing` and are skipped - nothing is spoken for them.
 *
 * Returns the IDs that were spoken (in order) and the IDs that were missing.
 */
export interface KnSpeechResult {
  played: SignId[]
  missing: SignId[]
}

export async function speakKnSentence(
  signIds: readonly string[],
  language: Language,
  options: { audioFactory?: () => HTMLAudioElement | null } = {},
): Promise<KnSpeechResult> {
  const speakable = signIds.filter((id) => id !== 'STILL' && id !== 'SPACE')

  const urlBySign = new Map<string, string>()
  for (const id of speakable) {
    const url = clipUrl(id as SignId, language)
    if (url) urlBySign.set(id, url)
  }

  const { played } = await playClipsInOrder([...urlBySign.values()], options)
  const playedSet = new Set(played)

  const playedIds: SignId[] = []
  const missingIds: SignId[] = []
  for (const id of speakable) {
    const url = urlBySign.get(id)
    if (url && playedSet.has(url)) playedIds.push(id as SignId)
    else missingIds.push(id as SignId)
  }

  return { played: playedIds, missing: missingIds }
}
