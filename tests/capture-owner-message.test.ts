// A failed capture step shows the owner plain words, never the AI service's raw reply, and never hides our own words.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { ownerMessage, storedOwnerMessage } from '../src/lib/capture/owner-message'
import { WebsiteError } from '../src/lib/website/http'
import { ImageRejectedError } from '../src/lib/storage/images'

const openaiError = (status: number, message: string) => OpenAI.APIError.generate(status, { error: { message } }, message, new Headers())
const claudeError = (status: number, message: string) => Anthropic.APIError.generate(status, { error: { message } }, message, new Headers())
const RAW = '429 You have no credits remaining. Add credits to continue using the API at https://platform.example/settings/billing/.'

test('our own errors pass through as written, even with a number from 400 to 599 or a status of their own', () => {
  assert.equal(ownerMessage(new Error('A saved photo is missing. Please add the garment again.')), 'A saved photo is missing. Please add the garment again.')
  assert.equal(ownerMessage(new Error('The selling price must be under 500 dollars.')), 'The selling price must be under 500 dollars.')
  assert.equal(ownerMessage(new WebsiteError(400, 'This draft is approved.')), 'This draft is approved.')
  assert.equal(ownerMessage(new WebsiteError(500, 'Pick 404 or fewer photos.')), 'Pick 404 or fewer photos.')
  assert.equal(ownerMessage(new ImageRejectedError('That file is not a photo.')), 'That file is not a photo.')
  assert.equal(ownerMessage(new Error('No AI key is set up for the listing text')), 'No AI key is set up for the listing text')
})

test('a reply from the AI service is replaced with plain words, by its status', () => {
  for (const e of [openaiError(429, RAW), claudeError(429, 'rate_limit_error')]) assert.match(ownerMessage(e), /^The AI service is busy or has run out of credit/)
  for (const e of [openaiError(401, 'Incorrect API key provided: sk-***'), claudeError(403, 'forbidden')]) {
    assert.match(ownerMessage(e), /did not accept the shop's key/)
    assert.doesNotMatch(ownerMessage(e), /sk-|forbidden/)
  }
  assert.equal(ownerMessage(openaiError(500, 'Internal server error')), 'The AI service could not do this step. Please try again.')
  assert.equal(ownerMessage(new OpenAI.APIConnectionError({ message: 'Connection error.' })), 'The AI service could not do this step. Please try again.')
})

test('a plain error carrying machine text, or an unexpected error, never reaches the owner raw', () => {
  assert.match(ownerMessage(new Error(RAW)), /^The AI service is busy or has run out of credit/)
  assert.equal(ownerMessage(new Error('{"error":{"message":"bad"}}')), 'The AI service could not do this step. Please try again.')
  assert.equal(ownerMessage(new TypeError("Cannot read properties of undefined (reading 'b64_json')")), 'Something went wrong. Please try again.')
  assert.equal(ownerMessage('nope'), 'Something went wrong. Please try again.')
})

test('a draft saved with the raw reply earlier is shown in plain words; the owner\'s words stay', async () => {
  assert.match(storedOwnerMessage(RAW), /^The AI service is busy or has run out of credit/)
  assert.equal(storedOwnerMessage('The selling price must be under 500 dollars.'), 'The selling price must be under 500 dollars.')
  const { toDraftDto } = await import('../src/lib/capture/drafts')
  const row = { id: 1, status: 'FAILED', imageMode: 'AI', listingType: 'NEW', referenceKeys: [], ownKeys: [], generatedKeys: [], unitCostRmb: null, sellingPriceUsd: null, quantity: 1, shipFrom: null, shipTo: null, audience: null, notes: null, listing: null, busySince: null, aiCostCents: 0, productId: null, createdAt: new Date(), updatedAt: new Date() }
  const dto = (error: string | null) => toDraftDto({ ...row, error } as never).error
  assert.match(dto(RAW) ?? '', /^The AI service is busy or has run out of credit/)
  assert.equal(dto('A saved photo is missing. Please add the garment again.'), 'A saved photo is missing. Please add the garment again.')
  assert.equal(dto(null), null)
})
