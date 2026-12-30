// ZP-1647, review finding 02: no Vyra program runs as Grace Shop. The script is tried with a pretend gcloud; nothing here reaches Google.
import assert from 'node:assert'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

const file = (p: string) => readFileSync(p, 'utf8')
test('the test copy and the lasting server have identities of their own, and the test copy gets no secret and no database', () => {
  const demo = file('.github/workflows/deploy-vyra-demo.yml'), own = file('.github/workflows/deploy-vyra.yml')
  assert.match(demo, /RUNTIME_SERVICE_ACCOUNT: vyra-demo-run@/); assert.doesNotMatch(demo, /grace-shop-uat-run/); assert.doesNotMatch(own, /grace-shop-uat-\w+@/)
  assert.match(demo, /--clear-secrets --clear-cloudsql-instances/); assert.doesNotMatch(demo, /--set-secrets|--add-cloudsql|--set-cloudsql/)
})

function run(mode: string[], start: { made?: boolean; runsAs?: string; roles?: string; fail?: string } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'gcloud-')), log = path.join(dir, 'log'), as = path.join(dir, 'as'), made = path.join(dir, 'made')
  writeFileSync(log, ''); writeFileSync(as, start.runsAs ?? 'grace-shop-uat-run@project-f4cd7300-6eb7-46cc-be3.iam.gserviceaccount.com'); if (start.made) writeFileSync(made, '')
  writeFileSync(path.join(dir, 'gcloud'), `#!/bin/bash
echo "$*" >> ${log}
case "$*" in
  *"service-accounts describe"*) ${start.fail ? `echo "${start.fail}" >&2; exit 1` : `[ -f ${made} ] || { echo "NOT_FOUND" >&2; exit 1; }`} ;;
  *"service-accounts create"*) touch ${made} ;;
  *"services describe"*) cat ${as} ;;
  *"get-iam-policy"*) printf '%s' "${start.roles ?? ''}" ;;
  *"services update"*) sed 's/.*--service-account=\\([^ ]*\\).*/\\1/' <<< "$*" | tr -d '\\n' > ${as} ;;
esac
`, { mode: 0o755 })
  const r = spawnSync('bash', ['deploy/vyra/demo-identity.sh', ...mode], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, WAIT: '0' }, encoding: 'utf8' })
  return { code: r.status, out: r.stdout + r.stderr, calls: file(log), runsAs: file(as) }
}
const CHANGES = /create|add-iam|update|delete/
test('without a word it only looks; apply gives no role to the new identity and leaves Grace Shop alone', () => {
  const look = run([]); assert.strictEqual(look.code, 0, look.out); assert.doesNotMatch(look.calls, CHANGES); assert.match(look.out, /Nothing was changed/)
  const done = run(['apply']); assert.strictEqual(done.code, 0, done.out); assert.match(done.runsAs, /^vyra-demo-run@/); assert.doesNotMatch(done.calls, /projects add-iam-policy-binding|run services update grace-shop-uat|secrets|buckets/)
  assert.strictEqual(run(['apply'], { made: true, runsAs: done.runsAs }).code, 0, 'a second run is fine')
})
test('it stops when the identity already holds a role, or when Google gives another error', () => {
  const held = run(['apply'], { made: true, roles: 'roles/editor' }); assert.strictEqual(held.code, 1); assert.match(held.out, /must hold none/); assert.doesNotMatch(held.calls, /services update/)
  const denied = run(['apply'], { fail: 'PERMISSION_DENIED' }); assert.strictEqual(denied.code, 1); assert.doesNotMatch(denied.calls, CHANGES)
})
test('check tells the truth, and undo goes back', () => {
  assert.strictEqual(run(['check']).code, 1); assert.strictEqual(run(['check'], { made: true, runsAs: 'vyra-demo-run@project-f4cd7300-6eb7-46cc-be3.iam.gserviceaccount.com' }).code, 0)
  const back = run(['undo'], { made: true }); assert.match(back.runsAs, /^grace-shop-uat-run@/); assert.match(back.calls, /service-accounts delete vyra-demo-run@/)
})
