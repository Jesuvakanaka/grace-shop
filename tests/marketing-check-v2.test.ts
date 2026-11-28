// Draft checker v2 (28 Nov 2026): the stricter TRUE question and the new SUPPORTED question, as worded in the master
// prompt document. Pure: fake model client, no network, no database.
import { describe, test } from 'node:test'
import assert from 'node:assert'
import { createHash } from 'node:crypto'
import Anthropic from '@anthropic-ai/sdk'
import { CHECK_PROMPT_VERSION, CHECK_SYSTEM, checkDrafts, parseCheck, questionsFor } from '../src/lib/marketing/ai/check'

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex')

describe('draft checker v2', () => {
  test('is pinned: version mm-check-v2 and its SHA-256 (any wording change needs a new version)', () => {
    assert.strictEqual(CHECK_PROMPT_VERSION, 'mm-check-v2')
    assert.strictEqual(sha(CHECK_SYSTEM), '6605af4fe7532cc5a8080b99af887cd5346e78128aa693f00feb136f1b7f7afd')
  })

  test('question 6 is replaced and question 7 is added, word for word', () => {
    assert.ok(CHECK_SYSTEM.includes('6. TRUE: Does every fact in the post come from the brief or the CONFIRMED product facts, with nothing taken from the UNCONFIRMED lines?\n7. SUPPORTED: Is every benefit directly supported by a confirmed fact, with no comfort, fit, movement, durability, popularity or occasion that the facts and the brief do not prove?\n'))
    assert.ok(!CHECK_SYSTEM.includes('Does everything in the post come from the brief or the product facts?'))
  })

  test('SUPPORTED applies to every channel and job, short ones and Get seen too', () => {
    for (const job of ['GET_SEEN', 'EARN_TRUST', 'OFFER_CLOSE'] as const) {
      for (const short of [true, false]) assert.ok(questionsFor(job, short).includes('SUPPORTED'), `${job} ${short}`)
    }
  })

  test('a failed SUPPORTED answer on a short channel becomes a fix', () => {
    const input = { briefText: 'b', factsText: 'f', job: 'GET_SEEN' as const, drafts: [{ channel: 'SMS', text: 'x', short: true }] }
    const fixes = parseCheck({ drafts: [{ channel: 'SMS', answers: [{ question: 'SUPPORTED', pass: false, fix: 'Cotton does not prove comfort: state the fabric plainly.' }, { question: 'MESSAGE', pass: false, fix: 'ignored on a short channel' }] }] }, input)
    assert.deepStrictEqual(fixes, { SMS: ['Cotton does not prove comfort: state the fabric plainly.'] })
  })

  test('the short-channel marker the model sees names SUPPORTED, and the schema accepts it', async () => {
    let args: Record<string, unknown> = {}
    const client = { messages: { create: async (a: Record<string, unknown>) => { args = a; return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ drafts: [{ channel: 'SMS', answers: [{ question: 'SUPPORTED', pass: false, fix: 'Remove "all-day comfort".' }] }] }) }], usage: { input_tokens: 10, output_tokens: 10 } } } } } as unknown as Pick<Anthropic, 'messages'>
    const out = await checkDrafts({ briefText: 'THE BRIEF', factsText: 'CONFIRMED FACTS', job: 'OFFER_CLOSE', drafts: [{ channel: 'SMS', text: 'All-day comfort. Message us.', short: true }] }, { client })
    assert.deepStrictEqual(out.fixes, { SMS: ['Remove "all-day comfort".'] })
    assert.match(JSON.stringify(args), /only READER, ACTION, TRUE and SUPPORTED apply/)
    assert.match(JSON.stringify(args), /SUPPORTED/)
  })
})
