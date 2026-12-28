/**
 * Unit tests for the bundled Kannada vocabulary clips (frontend/src/services/knClips).
 *
 * These run in Node with a fake `Audio`, so they prove ordering, missing-word
 * handling and language gating without a sound card or the real models. They
 * do NOT prove a human hears correct Kannada.
 */

import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import {
  clipUrl,
  KANNADA_CLIP_IDS,
  playClipsInOrder,
  speakKnSentence,
} from '../src/services/knClips.ts'
import type { SignId } from '../src/services/translation.ts'

const SPEAKABLE: SignId[] = [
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
]

/** One fake <audio> per URL. The test drives `ended` itself. */
interface FakeAudio {
  src: string
  playCalls: number
  events: string[]
  play(): Promise<void>
  addEventListener(): void
  removeEventListener(): void
  /** Simulate the clip finishing. */
  triggerEnded(): void
  /** Make the next `play()` reject. */
  failNext(): void
}

function createFakeAudio(): FakeAudio {
  let src = ''
  let playCalls = 0
  const events: string[] = []
  let failNext = false
  const endedHandlers: (() => void)[] = []

  const audio: any = {
    playCalls: 0,
    events: [] as string[],
    _failNext: false,
    _endedHandlers: [] as (() => void)[],
    get src() {
      return src
    },
    set src(value: string) {
      src = value
    },
  }
  audio.play = function () {
    audio.playCalls++
    audio.events.push(`play:${src}`)
    if (audio._failNext) {
      audio._failNext = false
      return Promise.reject(new Error('clip failed'))
    }
    return Promise.resolve()
  }
  audio.addEventListener = function (type: string, handler: () => void) {
    if (type === 'ended') audio._endedHandlers.push(handler)
  }
  audio.removeEventListener = function () {}
  audio.triggerEnded = function () {
    audio._endedHandlers.slice().forEach((h: () => void) => h())
  }
  audio.failNext = function () {
    audio._failNext = true
  }

  return audio as FakeAudio
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('clipUrl', () => {
  it('maps every speakable sign to its bundled Kannada clip', () => {
    for (const id of SPEAKABLE) {
      assert.equal(clipUrl(id, 'kn'), `/audio/kn/${id}.wav`)
    }
  })

  it('returns null for other languages and for non-speakable signs', () => {
    assert.equal(clipUrl('HELLO', 'en'), null)
    assert.equal(clipUrl('HELLO', 'hi'), null)
    assert.equal(clipUrl('STILL', 'kn'), null)
    assert.equal(clipUrl('SPACE', 'kn'), null)
    assert.equal(clipUrl('NOT_A_SIGN' as SignId, 'kn'), null)
  })

  it('lists exactly the speakable sign classes (no STILL, no SPACE)', () => {
    assert.ok(!KANNADA_CLIP_IDS.includes('STILL'))
    assert.ok(!KANNADA_CLIP_IDS.includes('SPACE'))
    assert.equal(KANNADA_CLIP_IDS.length, SPEAKABLE.length)
    for (const id of SPEAKABLE) assert.ok(KANNADA_CLIP_IDS.includes(id))
  })
})

describe('playClipsInOrder - ordered playback', () => {
  it('plays each clip once, in order, waiting for `ended` between clips', async () => {
    const a1 = createFakeAudio()
    const a2 = createFakeAudio()
    let factoryCall = 0
    const factory = () => (factoryCall++ === 0 ? a1 : a2)

    const p = playClipsInOrder(
      ['/audio/kn/HELLO.wav', '/audio/kn/TEA.wav'],
      { audioFactory: factory },
    )

    // First clip started synchronously; second has not been touched yet.
    assert.equal(a1.playCalls, 1)
    assert.equal(a1.events.length, 1)
    assert.equal(a1.events[0], 'play:/audio/kn/HELLO.wav')
    assert.equal(a2.playCalls, 0)

    // Finishing the first clip starts the second.
    a1.triggerEnded()
    await flush()
    assert.equal(a2.playCalls, 1)
    assert.equal(a2.events[0], 'play:/audio/kn/TEA.wav')

    // Finishing the second completes playback.
    a2.triggerEnded()
    const result = await p
    assert.deepEqual(result.played, [
      '/audio/kn/HELLO.wav',
      '/audio/kn/TEA.wav',
    ])
    assert.deepEqual(result.skipped, [])
  })

  it('skips a clip that cannot play and continues with the rest', async () => {
    const a1 = createFakeAudio()
    a1.failNext()
    const a2 = createFakeAudio()
    let factoryCall = 0
    const factory = () => (factoryCall++ === 0 ? a1 : a2)

    const p = playClipsInOrder(
      ['/audio/kn/HELLO.wav', '/audio/kn/TEA.wav'],
      { audioFactory: factory },
    )
    // a1 fails, a2 plays successfully: simulate a2 finishing so the promise resolves.
    await flush()
    a2.triggerEnded()
    const result = await p

    assert.deepEqual(result.played, ['/audio/kn/TEA.wav'])
    assert.deepEqual(result.skipped, ['/audio/kn/HELLO.wav'])
    assert.equal(a1.playCalls, 1)
    assert.equal(a2.playCalls, 1)
  })

  it('plays nothing and skips nothing for an empty list', async () => {
    const factory = () => createFakeAudio()
    const result = await playClipsInOrder([], { audioFactory: factory })
    assert.deepEqual(result.played, [])
    assert.deepEqual(result.skipped, [])
  })
})

describe('speakKnSentence - sentence playback with missing-word handling', () => {
  it('plays every speakable sign in sentence order, one at a time', async () => {
    const audios: FakeAudio[] = []
    const factory = () => {
      const audio = createFakeAudio()
      audios.push(audio)
      return audio
    }

    const p = speakKnSentence(['HELLO', 'TEA', 'COME'], 'kn', { audioFactory: factory })
    await flush()
    // Sequential: only the first clip is created and started so far.
    assert.equal(audios.length, 1)
    assert.equal(audios[0].events[0], 'play:/audio/kn/HELLO.wav')

    audios[0].triggerEnded()
    await flush()
    assert.equal(audios.length, 2)
    assert.equal(audios[1].events[0], 'play:/audio/kn/TEA.wav')

    audios[1].triggerEnded()
    await flush()
    assert.equal(audios.length, 3)
    assert.equal(audios[2].events[0], 'play:/audio/kn/COME.wav')

    audios[2].triggerEnded()
    const result = await p
    assert.deepEqual(result.played, ['HELLO', 'TEA', 'COME'])
    assert.deepEqual(result.missing, [])
  })

  it('skips STILL and SPACE without reporting them as missing', async () => {
    const audios: FakeAudio[] = []
    const factory = () => {
      const audio = createFakeAudio()
      audios.push(audio)
      return audio
    }

    const p = speakKnSentence(['HELLO', 'SPACE', 'STILL', 'TEA'], 'kn', {
      audioFactory: factory,
    })
    await flush()
    assert.equal(audios.length, 1)
    assert.equal(audios[0].events[0], 'play:/audio/kn/HELLO.wav')

    audios[0].triggerEnded()
    await flush()
    assert.equal(audios.length, 2)
    assert.equal(audios[1].events[0], 'play:/audio/kn/TEA.wav')

    audios[1].triggerEnded()
    const result = await p
    assert.deepEqual(result.played, ['HELLO', 'TEA'])
    assert.deepEqual(result.missing, [])
  })

  it('reports signs without a clip as missing and does not play them', async () => {
    const audios: FakeAudio[] = []
    const factory = () => {
      const audio = createFakeAudio()
      audios.push(audio)
      return audio
    }

    const p = speakKnSentence(['HELLO', 'NOT_A_SIGN' as SignId, 'TEA'], 'kn', {
      audioFactory: factory,
    })
    await flush()
    assert.equal(audios.length, 1)
    assert.equal(audios[0].events[0], 'play:/audio/kn/HELLO.wav')

    audios[0].triggerEnded()
    await flush()
    // NOT_A_SIGN is skipped (no clip); TEA plays.
    assert.equal(audios.length, 2)
    assert.equal(audios[1].events[0], 'play:/audio/kn/TEA.wav')

    audios[1].triggerEnded()
    const result = await p
    assert.deepEqual(result.played, ['HELLO', 'TEA'])
    assert.deepEqual(result.missing, ['NOT_A_SIGN'])
  })

  it('does not use clips for non-Kannada languages', async () => {
    const factory = () => createFakeAudio()
    const result = await speakKnSentence(['HELLO', 'TEA'], 'en', { audioFactory: factory })
    assert.deepEqual(result.played, [])
    assert.deepEqual(result.missing, ['HELLO', 'TEA'])
  })

  it('plays nothing for an empty sentence', async () => {
    const result = await speakKnSentence([], 'kn')
    assert.deepEqual(result.played, [])
    assert.deepEqual(result.missing, [])
  })
})
