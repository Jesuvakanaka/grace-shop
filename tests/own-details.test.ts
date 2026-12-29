// ZP-1672: a website's own address, hours and story: whole groups, and only what passes the checks.
import assert from 'node:assert/strict'
import test from 'node:test'
import { DAYS, EDITABLE_FIELDS, type SiteSettingsField } from '../src/lib/site-settings/schema'
import { checkOwnDetails, OWN_GROUPS, readOwnDetails, settingsOf } from '../src/lib/websites/own-details'

const contact = { phone: '+263 77 000 0001', email: 'tech@example.com' }
const visit = { address: 'Shop 4', openingHours: Object.fromEntries(DAYS.map((d) => [d, { closed: true }])), holidayNote: '', mapUrl: null, latitude: null, longitude: null, paymentMethods: 'Cash' }

test('no field is in two groups, and every one is a site setting', () => {
  const all: SiteSettingsField[] = Object.values(OWN_GROUPS).flat()
  assert.equal(new Set(all).size, all.length); assert.ok(all.every((f) => EDITABLE_FIELDS.includes(f)))
  assert.ok(!all.includes('whatsappNumber'), 'it has its own field on the website')
})
test('half a group, an unknown field and a wrong value are refused, each at its field', () => {
  const bad = (b: unknown) => { const r = checkOwnDetails(b); return r.ok ? null : Object.keys(r.errors) }
  assert.deepEqual(bad({ contact: { phone: contact.phone } }), ['email']); assert.deepEqual(bad({ contact: { ...contact, statement: 'x' } }), ['statement'])
  assert.deepEqual(bad({ contact: { ...contact, email: 'no' } }), ['email']); assert.deepEqual(bad({ shop: {} }), ['shop']); assert.deepEqual(bad({ contact: 'x' }), ['contact']); assert.deepEqual(bad([]), ['_form'])
  assert.deepEqual(bad({ visit: { ...visit, latitude: 1 } }), ['longitude']); assert.deepEqual(bad({ visit: { ...visit, openingHours: { ...visit.openingHours, mon: { closed: false, open: '17:00', close: '09:00' } } } }), ['openingHours.mon'])
})
test('a kept group is used whole; one that is damaged is the shop\u2019s again', () => {
  const r = checkOwnDetails({ contact, visit, story: null }); assert.ok(r.ok); assert.equal(r.value.visit?.holidayNote, null); assert.equal(r.value.story, null)
  assert.deepEqual(Object.keys(readOwnDetails({ ...r.value, contact: { phone: 5 }, made: 'up' })), ['visit']); assert.deepEqual(readOwnDetails(null), {})
})
test('calls go to the website\u2019s WhatsApp number, unless it has its own phone or none', () => {
  assert.deepEqual(settingsOf({ whatsappNumber: null, own: {} }), {}); assert.equal(settingsOf({ whatsappNumber: '+1', own: {} }).phone, '+1')
  assert.equal(settingsOf({ whatsappNumber: '+1', own: { contact } }).phone, contact.phone)
  const none = settingsOf({ whatsappNumber: '+1', own: { contact: { phone: null, email: null } } }); assert.equal(none.phone, null); assert.equal(none.whatsappNumber, '+1')
})
