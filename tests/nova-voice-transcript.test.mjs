import assert from 'node:assert/strict'
import { selectSpeechTranscript } from '../src/services/voiceTranscript.ts'

assert.equal(
  selectSpeechTranscript(['andhana se', 'എന്താണ് ചെയ്യുന്നത്?'], 'ml-IN'),
  'എന്താണ് ചെയ്യുന്നത്?',
  'prefer a Malayalam-script hypothesis when Malayalam is selected',
)

assert.equal(
  selectSpeechTranscript(['Enthanu cheyyunnath?', 'എന്താണ് ചെയ്യുന്നത്?'], 'ml-IN'),
  'എന്താണ് ചെയ്യുന്നത്?',
  'prefer Malayalam script over a romanized alternative when available',
)

assert.equal(
  selectSpeechTranscript(['What are you doing?', 'വാട്ട് ആർ യു ഡൂയിങ്'], 'en-IN'),
  'What are you doing?',
  'preserve the recognizer confidence order for English',
)

assert.equal(
  selectSpeechTranscript(['', '  ', 'ഹലോ NOVA'], 'ml-IN'),
  'ഹലോ NOVA',
  'ignore empty recognition hypotheses',
)

assert.equal(selectSpeechTranscript([], 'ml-IN'), '')
assert.equal(selectSpeechTranscript(null, 'ml-IN'), '')

console.log('NOVA speech transcript selection tests passed')
