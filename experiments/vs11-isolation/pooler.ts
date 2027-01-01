// A real connection pooler (pgbouncer) in front of the local test database, for the tests that prove a hold is refused
// where connections are shared (server/session-hold.ts). Needs the pgbouncer program; tests skip themselves without it.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const hasPooler = (): boolean => existsSync('/usr/sbin/pgbouncer')

/** Starts one pooler. `mode`: transaction = a connection is handed on after every statement; session = one each, as without a pooler. */
export async function startPooler(direct: string, mode: 'transaction' | 'session', port: number, poolSize = 20): Promise<{ url: (database: string) => string; stop: () => void }> {
  const u = new URL(direct), dir = mkdtempSync(path.join(os.tmpdir(), `vs11-pooler-${mode}-`)), ini = path.join(dir, 'pgbouncer.ini'), users = path.join(dir, 'users.txt')
  writeFileSync(users, `"${decodeURIComponent(u.username)}" "${decodeURIComponent(u.password)}"\n`)
  writeFileSync(ini, `[databases]\n* = host=${u.hostname === 'localhost' ? '127.0.0.1' : u.hostname} port=${u.port || 5432}\n[pgbouncer]\npidfile = ${path.join(dir, 'pid')}\nlisten_addr = 127.0.0.1\nlisten_port = ${port}\nauth_type = plain\nauth_file = ${users}\npool_mode = ${mode}\ndefault_pool_size = ${poolSize}\nmax_client_conn = 200\nignore_startup_parameters = extra_float_digits,search_path,options\nlogfile = ${path.join(dir, 'log.txt')}\npidfile = ${path.join(dir, 'pid')}\nunix_socket_dir =\n`)
  chmodSync(dir, 0o777); chmodSync(users, 0o644); chmodSync(ini, 0o644)
  const root = process.getuid?.() === 0
  const p: ChildProcess = root ? spawn('runuser', ['-u', 'postgres', '--', '/usr/sbin/pgbouncer', ini], { stdio: 'ignore' }) : spawn('/usr/sbin/pgbouncer', [ini], { stdio: 'ignore' })
  for (let i = 0; i < 50; i++) { try { execFileSync('pg_isready', ['-q', '-h', '127.0.0.1', '-p', String(port)]); break } catch { await new Promise((r) => setTimeout(r, 100)) } }
  return { url: (database) => { const x = new URL(direct); x.hostname = '127.0.0.1'; x.port = String(port); x.pathname = `/${database}`; return x.toString() }, stop: () => {
    // The program runs as another user under `runuser`: it is ended by its own number, which it wrote down itself.
    try { const pid = readFileSync(path.join(dir, 'pid'), 'utf8').trim(); if (/^\d+$/.test(pid)) { if (root) execFileSync('runuser', ['-u', 'postgres', '--', 'kill', '-INT', pid]); else process.kill(Number(pid), 'SIGINT') } } catch { /* it never started */ }
    try { p.kill('SIGINT') } catch { /* gone */ }
  } }
}
