// ZP-979: the list of businesses a server runs is checked at start, and a mistake stops it.
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { databaseVariable, readDirectory, SERVERS, tooManyBusinesses } from '../server/directory'

const a = { id: 'msasa', name: 'Msasa Trading', office: 'office.msasa.example', websites: { style: 'msasa.example', tech: 'tech.msasa.example' }, photos: 'photos-a' }
const b = { id: 'jaca-wear', name: 'Jacaranda', office: 'office.jaca.example', websites: { main: 'jaca.example' }, photos: 'photos-b' }
const urls = { VYRA_DB_MSASA: 'postgresql://a:secret-a@db/a', VYRA_DB_JACA_WEAR: 'postgresql://b:secret-b@db/b' }
const read = (list: unknown, env: Record<string, string> = urls) => readDirectory({ ...env, VYRA_DIRECTORY: typeof list === 'string' ? list : JSON.stringify(list) })

describe('the list of businesses', () => {
  it('reads each business with its own database, and few connections', () => {
    const [x, y] = read([a, b])
    assert.equal(databaseVariable('jaca-wear'), 'VYRA_DB_JACA_WEAR')
    assert.equal(x.databaseUrl, 'postgresql://a:secret-a@db/a?connection_limit=2'); assert.equal(y.databaseUrl, 'postgresql://b:secret-b@db/b?connection_limit=2')
    assert.deepEqual(y.websites, { main: 'jaca.example' })
    assert.deepEqual(read([{ ...a, websites: {} }])[0].websites, {}, 'a business may start with no website')
    assert.match(read([a], { VYRA_DB_MSASA: 'postgresql://a:x@localhost/a?host=/cloudsql/p:r:i&connection_limit=7' })[0].databaseUrl, /connection_limit=7/)
  })
  it('two businesses can never share an address, a database, a photo store or an id', () => {
    assert.throws(() => read([a, { ...b, websites: { main: 'msasa.example' } }]), /jaca-wear: its address msasa.example is already used by msasa/)
    assert.throws(() => read([a, { ...b, office: a.office }]), /already used by msasa/)
    assert.throws(() => read([a, { ...b, photos: 'photos-a' }]), /photo storage/)
    assert.throws(() => read([a, { ...b, id: 'msasa' }]), /already used/)
    assert.throws(() => read([a, b], { ...urls, VYRA_DB_JACA_WEAR: 'postgresql://b:secret-b@db/a' }), /database/)
  })
  it('anything missing or misspelt stops the start, and a login is never printed', () => {
    for (const bad of ['', '{', '[]', '{}', [null], [{ ...a, websites: ['x.example'].slice(1) }], [{ ...a, name: ' ' }], [{ ...a, photos: '' }], [{ ...a, id: '../x' }], [{ ...a, office: 'https://office.example' }], [{ ...a, office: 'Office.example' }]]) assert.throws(() => read(bad), Error, JSON.stringify(bad))
    assert.throws(() => read([a], {}), /VYRA_DB_MSASA is missing/)
    for (const url of ['secret-a', 'mysql://a:secret-a@db/a', 'postgresql://a:secret-a@db/']) assert.throws(() => read([a], { VYRA_DB_MSASA: url }), (e: Error) => !e.message.includes('secret-a'))
  })
  it('a release stops before the shops together could use up the database connections', () => {
    assert.equal(tooManyBusinesses(100, 22), null); assert.match(tooManyBusinesses(100, 23)!, /allows 100 connections, and 23 businesses need 102/)
    assert.equal(tooManyBusinesses(200, 47), null); assert.ok(tooManyBusinesses(200, 48))
    assert.match(readFileSync('.github/workflows/deploy-vyra.yml', 'utf8'), new RegExp(`--max-instances=${SERVERS} `), 'the sum counts every copy of the server')
    assert.match(readFileSync('deploy/vyra/setup.sh', 'utf8'), /max_connections=200/)
  })
})
