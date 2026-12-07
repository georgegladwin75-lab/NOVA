import assert from 'node:assert/strict'
import {
  takeSpeechChunks,
  MAX_FIRST_SPEECH_CHUNK,
  MAX_SPEECH_CHUNK,
} from '../src/services/speechChunks.ts'
import { commonOverlap, spokenResumeIndex } from '../src/services/speechProgress.ts'

// A finished sentence is released as soon as its terminator and a space arrive.
{
  const { chunks, rest } = takeSpeechChunks('Hello there. How are')
  assert.deepEqual(chunks, ['Hello there.'], 'a completed sentence must be spoken immediately')
  assert.equal(rest, ' How are', 'the unfinished sentence must stay buffered')
}

// A terminator with no trailing space is not a sentence end.
{
  const { chunks, rest } = takeSpeechChunks('Pi is 3.14 and version 1.2')
  assert.deepEqual(chunks, [], 'decimals and version numbers must not split the sentence')
  assert.equal(rest, 'Pi is 3.14 and version 1.2')
}

// A terminator at the very end of the buffer is speakable.
{
  const { chunks, rest } = takeSpeechChunks('Done.')
  assert.deepEqual(chunks, ['Done.'])
  assert.equal(rest, '')
}

// Newlines end a spoken paragraph.
{
  const { chunks, rest } = takeSpeechChunks('First line\nsecond line')
  assert.deepEqual(chunks, ['First line'])
  assert.equal(rest, 'second line')
}

// Multiple sentences are released in order, leaving the tail buffered.
{
  const { chunks, rest } = takeSpeechChunks('One. Two? Three! Four')
  assert.deepEqual(chunks, ['One.', 'Two?', 'Three!'])
  assert.equal(rest, ' Four')
}

// Malayalam replies split on the same punctuation.
{
  const { chunks, rest } = takeSpeechChunks('ഇത് ആദ്യ വാചകമാണ്. ഇത് രണ്ടാമത്തേത്')
  assert.deepEqual(chunks, ['ഇത് ആദ്യ വാചകമാണ്.'])
  assert.equal(rest, ' ഇത് രണ്ടാമത്തേത്')
}

// A long run without punctuation is split near the limit at a natural break.
{
  const text = 'alpha beta gamma delta epsilon zeta eta theta iota kappa'
  const { chunks, rest } = takeSpeechChunks(text, 24)
  assert.ok(chunks.length >= 1, 'a long sentence must be chunked')
  assert.ok(chunks[0].length <= 24, 'no chunk may exceed the length limit')
  assert.equal((chunks.join(' ') + ' ' + rest).replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim(), 'no text may be lost while chunking')
}

// The default limit is used when no limit is supplied.
{
  const text = 'word '.repeat(100)
  const { chunks } = takeSpeechChunks(text)
  assert.ok(chunks.length > 1)
  assert.ok(chunks.every(chunk => chunk.length <= MAX_SPEECH_CHUNK))
}

// Empty and whitespace-only buffers produce nothing to speak.
{
  assert.deepEqual(takeSpeechChunks('').chunks, [])
  assert.deepEqual(takeSpeechChunks('   ').chunks, [])
}

// A sliding stream window is recognised as a continuation, not a new answer.
{
  const tail = 'middle sentence here. '.repeat(6) + 'final line.'
  const previous = 'beginning of a very long answer. ' + tail
  const next = tail + ' Another sentence arrives later.'
  assert.equal(commonOverlap(previous, next), tail.length, 'a slid window must report its overlap')
  assert.ok(commonOverlap(previous, next) >= 40)
}

// Unrelated answers share no overlap, so nothing is skipped.
{
  assert.equal(commonOverlap('the first answer', 'a completely different reply'), 0)
  assert.equal(commonOverlap('', 'anything'), 0)
  assert.equal(commonOverlap('anything', ''), 0)
}

// A short accidental match is below the threshold and is treated as new text.
{
  assert.equal(commonOverlap('and so on', 'and then'), 0)
}

// Speech resumes right after the last spoken sentence, so nothing is read twice.
{
  const cleanedFinal = 'One. Two. Three. Four.'
  assert.equal(spokenResumeIndex(cleanedFinal, ['One.', 'Two.']), 9)
  assert.equal(cleanedFinal.slice(spokenResumeIndex(cleanedFinal, ['One.', 'Two.'])), ' Three. Four.')
}

// When nothing spoken is found in the final reply, resume at the beginning.
{
  assert.equal(spokenResumeIndex('Completely rewritten answer.', ['Old sentence.']), -1)
  assert.equal(spokenResumeIndex('Some answer.', []), -1)
}

const normalize = (text) => text.replace(/\s+/g, ' ').trim()

// The first chunk is cut short so audio can start before a long sentence ends.
{
  const long =
    'This is the first sentence and it keeps going, with a comma and enough words ' +
    'to pass the normal chunk limit before it finally ends. A second sentence follows.'
  const first = takeSpeechChunks(long, MAX_SPEECH_CHUNK, MAX_FIRST_SPEECH_CHUNK)

  assert.ok(first.chunks.length >= 1)
  assert.ok(first.chunks[0].length <= MAX_FIRST_SPEECH_CHUNK, 'the first chunk must be short')
  assert.ok(first.chunks[0].length > MAX_FIRST_SPEECH_CHUNK * 0.5, 'it must break near a word')
  assert.ok(!/\s$/.test(first.chunks[0]), 'the chunk must not keep trailing space')

  // Cutting the first piece must not lose or duplicate a word.
  const rest = takeSpeechChunks(first.rest, MAX_SPEECH_CHUNK)
  assert.equal(
    normalize([...first.chunks, ...rest.chunks, rest.rest].join(' ')),
    normalize(long),
    'the text must reassemble exactly'
  )
}

// A short first sentence is not stretched or split.
{
  const { chunks, rest } = takeSpeechChunks(
    'Hello there. A much longer second sentence ' + 'word '.repeat(40),
    MAX_SPEECH_CHUNK,
    MAX_FIRST_SPEECH_CHUNK
  )
  assert.equal(chunks[0], 'Hello there.', 'a complete short sentence stays whole')
  assert.ok(chunks[1].length <= MAX_SPEECH_CHUNK, 'later chunks use the normal limit')
  assert.ok(rest.startsWith('word'))
}

// Without a first-chunk limit a long sentence is still released whole.
{
  const sentence = 'word '.repeat(60).trim() + '.'
  const { chunks } = takeSpeechChunks(sentence)
  assert.deepEqual(chunks, [sentence], 'default chunking keeps long terminal sentences whole')
}

console.log('NOVA speech chunking tests passed.')
