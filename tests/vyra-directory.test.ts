// ZP-979: the list of businesses a server runs is checked at start, and a mistake stops it.
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { CONNECTIONS_EACH, connectionsNeeded, databaseServer, databaseVariable, readDirectory, RELEASES_AT_ONCE, SERVERS, SPARE, tooManyBusinesses } from '../server/directory'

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
    assert.match(read([a], { VYRA_DB_MSASA: 'postgresql://a:x@localhost/a?host=/cloudsql/p:r:i' })[0].databaseUrl, /host=%2Fcloudsql%2Fp%3Ar%3Ai&connection_limit=2$/)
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
    // 11 x 2 connections x 2 servers x 2 releases + 10 = 98; one more is 106.
    assert.equal(tooManyBusinesses(100, 11), null); assert.match(tooManyBusinesses(100, 12)!, /allows 100 connections, and 12 businesses can need 106 during a release/)
    assert.equal(tooManyBusinesses(200, 23), null); assert.ok(tooManyBusinesses(200, 24))
    assert.equal(tooManyBusinesses(connectionsNeeded(5), 5), null, 'exactly enough is enough'); assert.ok(tooManyBusinesses(connectionsNeeded(5) - 1, 5))
    assert.match(readFileSync('.github/workflows/deploy-vyra.yml', 'utf8'), new RegExp(`--max-instances=${SERVERS} `), 'the sum counts every copy of the server')
    assert.match(readFileSync('deploy/vyra/setup.sh', 'utf8'), /max_connections=200/)
  })
  it('the server and its nightly job get the database login of every business in the directory', () => {
    const steps = readFileSync('.github/workflows/deploy-vyra.yml', 'utf8').split(/^      - name: /m), ids = (JSON.parse(readFileSync('deploy/vyra/directory.json', 'utf8')) as { id: string }[]).map((b) => b.id)
    for (const name of ['Deploy', 'Nightly work']) for (const id of ids) assert.match(steps.find((s) => s.startsWith(`${name}\n`)) ?? '', new RegExp(`--set-secrets="[^"]*${databaseVariable(id)}=`), `${name}: ${id}`)
  })
  // Independent review, 30 December 2026, finding 01, found on ad969ef: 20 x 2 x 3 + 10 = 130 was let through on a limit of 100.
  it('a login can never carry more connections than the capacity check counts', () => {
    const with3 = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`VYRA_DB_S${i}`, `postgresql://u:secret-a@db/s${i}?connection_limit=3`]))
    const twenty = Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, name: `S ${i}`, office: `office.s${i}.example`, websites: {}, photos: `p${i}` }))
    let let_through = false
    try {
      const list = read(twenty, with3(20)), most = 100
      const used = list.reduce((sum, b) => sum + Number(new URL(b.databaseUrl).searchParams.get('connection_limit')), 0) * SERVERS + 10
      let_through = used > most && tooManyBusinesses(most, list.length) === null
    } catch { /* refused: safe */ }
    assert.equal(let_through, false, '130 connections were let through on a limit of 100')
  })
  it('a login that brings its own connection limit is refused, whatever it is, unless it is the agreed one', () => {
    const one = (query: string) => read([a], { VYRA_DB_MSASA: `postgresql://a:secret-a@db/a${query}` })
    for (const q of ['?connection_limit=3', '?connection_limit=1', '?connection_limit=0', '?connection_limit=', '?connection_limit=02', '?connection_limit=2&connection_limit=50', '?host=/cloudsql/x&connection_limit=9'])
      assert.throws(() => one(q), (e: Error) => /may not set its own connection_limit/.test(e.message) && !e.message.includes('secret-a'), q)
    for (const q of ['', '?connection_limit=2', '?sslmode=require']) assert.deepEqual(new URL(one(q)[0].databaseUrl).searchParams.getAll('connection_limit'), [String(CONNECTIONS_EACH)], q)
  })
  it('while a release swaps servers, the old and new copies together still fit', () => {
    for (const most of [100, 200, 500]) {
      let n = 1
      while (tooManyBusinesses(most, n + 1) === null) n++
      assert.ok(n * CONNECTIONS_EACH * SERVERS * RELEASES_AT_ONCE + SPARE <= most, String(most)); assert.ok((n + 1) * CONNECTIONS_EACH * SERVERS * RELEASES_AT_ONCE + SPARE > most)
    }
  })
  it('businesses are counted for the database server they are on', () => {
    assert.equal(databaseServer('postgresql://a:x@localhost/a?host=/cloudsql/p:r:one'), '/cloudsql/p:r:one'); assert.equal(databaseServer('postgresql://a:x@db/a'), 'db:5432')
    assert.notEqual(databaseServer('postgresql://a:x@db:5433/a'), databaseServer('postgresql://a:x@db/b')); assert.equal(databaseServer('postgresql://a:x@db:5432/a'), databaseServer('postgresql://b:x@db/b'))
  })
})
