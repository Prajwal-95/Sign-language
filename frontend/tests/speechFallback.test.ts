/**
 * Regression tests for the auto-speak clip -> speech fallback.
 *
 * The bug: `playClipsInOrder()` resolves with failed URLs in `skipped` instead
 * of rejecting, so a `.catch()` fallback never ran and a broken bundled clip
 * silently dropped the word. These tests drive the REAL `playClipsInOrder`
 * (with a fake Audio) and a fake speech function, so they prove the fallback
 * is chosen from the playback result, not from a rejection.
 *
 * No sound card, camera or Kannada voice is involved; nothing here proves a
 * human hears correct Kannada.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { playClipsInOrder } from '../src/services/knClips.ts'
import { speakSignWithClip } from '../src/services/speechFallback.ts'
import type { SpeakOutcome } from '../src/services/speech/types.ts'
import type { Language } from '../src/services/translation.ts'
import { createFakeAudio } from './helpers/browser.ts'

interface SpeakCall {
  text: string
  language: Language
  overrides?: { rate?: number; pitch?: number; dedupeKey?: string; force?: boolean }
}

function okOutcome(text: string, language: Language): SpeakOutcome {
  return {
    ok: true,
    provider: 'local',
    text,
    language,
    lang: language === 'en' ? 'en-US' : language === 'hi' ? 'hi-IN' : 'kn-IN',
    voiceName: null,
    voiceLang: null,
    voiceMatch: 'exact',
    missingVoice: false,
    error: null,
  }
}

function failOutcome(message: string): SpeakOutcome {
  return {
    ok: false,
    provider: 'local',
    text: '',
    language: 'kn',
    lang: 'kn-IN',
    voiceName: null,
    voiceLang: null,
    voiceMatch: 'unavailable',
    missingVoice: true,
    error: {
      kind: 'service-offline',
      message,
      retryable: true,
    },
  }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Real ordered playback whose single clip rejects on `play()` - the same
 * "clip exists but cannot play" condition as a missing/corrupt WAV.
 */
function failingClipPlayback() {
  const audio = createFakeAudio(() => Promise.reject(new Error('clip failed')))
  return {
    playClips: (urls: string[]) =>
      playClipsInOrder(urls, { audioFactory: () => audio as unknown as HTMLAudioElement }),
  }
}

/**
 * Real ordered playback that finishes the first clip. Used only for the
 * single-URL cases here; the production player still handles lists.
 */
function succeedingClipPlayback() {
  const audio = createFakeAudio()
  return {
    playClips: async (urls: string[]) => {
      const playing = playClipsInOrder(urls, {
        audioFactory: () => audio as unknown as HTMLAudioElement,
      })
      await flush()
      audio.fire('ended')
      return playing
    },
  }
}

describe('speakSignWithClip - auto-speak fallback', () => {
  it('plays a successful clip and does not invoke speech', async () => {
    let speechCalls = 0
    const result = await speakSignWithClip(
      'HELLO',
      'kn',
      async (text, language) => {
        speechCalls += 1
        return okOutcome(text, language)
      },
      { playClips: succeedingClipPlayback().playClips },
    )

    assert.equal(result.spoken, true)
    assert.equal(result.source, 'clip')
    assert.equal(result.clipUrl, '/audio/kn/HELLO.wav')
    assert.deepEqual(result.skippedClips, [])
    assert.equal(result.error, null)
    assert.equal(speechCalls, 0)
  })

  it('falls back to speech when the clip cannot play', async () => {
    const calls: SpeakCall[] = []
    const result = await speakSignWithClip(
      'HELLO',
      'kn',
      async (text, language, overrides) => {
        calls.push({ text, language, overrides })
        return okOutcome(text, language)
      },
      { playClips: failingClipPlayback().playClips },
    )

    assert.equal(result.spoken, true)
    assert.equal(result.source, 'speech')
    assert.deepEqual(result.skippedClips, ['/audio/kn/HELLO.wav'])
    assert.equal(result.error, null)

    // The fallback used the translated Kannada text and the existing dedupe key.
    assert.equal(calls.length, 1)
    assert.equal(calls[0].text, 'ನಮಸ್ಕಾರ')
    assert.equal(calls[0].language, 'kn')
    assert.equal(calls[0].overrides?.dedupeKey, 'kn:HELLO')
  })

  it('reports a clear error when both the clip and the fallback fail', async () => {
    const result = await speakSignWithClip(
      'HELLO',
      'kn',
      async () => failOutcome('The local speech service is not running.'),
      { playClips: failingClipPlayback().playClips },
    )

    assert.equal(result.spoken, false)
    assert.equal(result.source, 'none')
    assert.deepEqual(result.skippedClips, ['/audio/kn/HELLO.wav'])
    assert.equal(result.error?.kind, 'playback-failed')
    assert.match(result.error?.message ?? '', /Could not speak "ನಮಸ್ಕಾರ" in Kannada/)
    assert.match(result.error?.message ?? '', /bundled Kannada clip could not be played/)
    assert.match(result.error?.message ?? '', /The local speech service is not running/)
    assert.match(result.error?.message ?? '', /translation remains on screen/)
    assert.equal(result.error?.retryable, true)
  })

  it('uses speech when there is no clip URL (English and Hindi)', async () => {
    let playCalls = 0
    for (const language of ['en', 'hi'] as const) {
      const calls: SpeakCall[] = []
      const result = await speakSignWithClip(
        'HELLO',
        language,
        async (text, lang, overrides) => {
          calls.push({ text, language: lang, overrides })
          return okOutcome(text, lang)
        },
        {
          playClips: async () => {
            playCalls += 1
            return { played: [], skipped: [] }
          },
        },
      )

      assert.equal(result.spoken, true)
      assert.equal(result.source, 'speech')
      assert.equal(result.clipUrl, null)
      assert.deepEqual(result.skippedClips, [])
      assert.equal(calls.length, 1)
      assert.equal(calls[0].language, language)
      assert.equal(calls[0].overrides?.dedupeKey, `${language}:HELLO`)
      assert.notEqual(calls[0].text, 'HELLO')
    }
    // No clip was ever requested for either language.
    assert.equal(playCalls, 0)
  })
})