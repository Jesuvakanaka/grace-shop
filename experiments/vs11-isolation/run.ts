// npx tsx experiments/vs11-isolation/run.ts [setup|serve|clean]
import { createApp } from './app'
import { loadState, setup, teardown } from './fixture'

async function main() {
  const command = process.argv[2]
  if (command === 'setup') { await setup(); console.log('Made-up shops are ready.') }
  else if (command === 'clean') { await teardown(); console.log('Demo databases, logins and files removed.') }
  else if (command === 'serve') {
    const state = await loadState()
    const app = createApp(state)
    app.server.listen(4075, '127.0.0.1', () => {
      console.log('http://a1.localhost:4075  http://a2.localhost:4075  http://b1.localhost:4075')
      console.log(`Back office at /admin. To act as someone, set the cookie "vs11":\n${Object.entries(state.sessions).map(([u, t]) => `  ${u}: ${t}`).join('\n')}`)
    })
    setInterval(() => app.runJobs().catch((e) => console.error(e)), 2000)
  } else { console.error('Use: setup, serve or clean'); process.exitCode = 1 }
}
void main()
