// A failed capture step shows the owner plain words, never the AI service's raw error.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ownerMessage } from '../src/lib/capture/owner-message'

const apiError = (status: number, message: string) => Object.assign(new Error(message), { status })

test('our own messages pass through as written', () => {
  assert.equal(ownerMessage(new Error('A saved photo is missing. Please add the garment again.')), 'A saved photo is missing. Please add the garment again.')
  assert.equal(ownerMessage('nope'), 'Something went wrong. Please try again.')
})

test('an AI service error out of credit says so in plain words', () => {
  const raw = '429 You have no credits remaining. Add credits to continue using the API at https://platform.example/settings/billing/.'
  for (const e of [apiError(429, raw), new Error(raw)]) {
    const m = ownerMessage(e)
    assert.match(m, /^The AI service is busy or has run out of credit/)
    assert.doesNotMatch(m, /429|https?:|API/)
  }
})

test('a refused key and any other service error are plain words too', () => {
  assert.match(ownerMessage(apiError(401, 'Incorrect API key provided: sk-***')), /did not accept the shop's key/)
  assert.doesNotMatch(ownerMessage(apiError(401, 'Incorrect API key provided: sk-***')), /sk-/)
  assert.equal(ownerMessage(apiError(500, 'Internal server error')), 'The AI service could not do this step. Please try again.')
  assert.equal(ownerMessage(new Error('{"error":{"message":"bad"}}')), 'The AI service could not do this step. Please try again.')
})

test('a draft saved with the raw text earlier is shown in plain words', async () => {
  const { toDraftDto } = await import('../src/lib/capture/drafts')
  const row = { id: 1, status: 'FAILED', imageMode: 'AI', listingType: 'NEW', referenceKeys: [], ownKeys: [], generatedKeys: [], unitCostRmb: null, sellingPriceUsd: null, quantity: 1, shipFrom: null, shipTo: null, audience: null, notes: null, listing: null, busySince: null, aiCostCents: 0, productId: null, createdAt: new Date(), updatedAt: new Date() }
  const dto = (error: string | null) => toDraftDto({ ...row, error } as never).error
  assert.match(dto('429 You have no credits remaining. Add credits at https://platform.example/billing/.') ?? '', /^The AI service is busy or has run out of credit/)
  assert.equal(dto('A saved photo is missing. Please add the garment again.'), 'A saved photo is missing. Please add the garment again.')
  assert.equal(dto(null), null)
})
