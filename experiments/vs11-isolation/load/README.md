# How many visitors one server can take (local, made-up data)

Needs a build with `GRACE_MULTI_BUSINESS=true`, Postgres here, and the demo data (`cloud/seed.ts`). Files go to `/tmp/load`.

1. `bash setup.sh 20 <photo folder of business a>`: 20 shops with 2 websites and 250 products each.
2. `MALLOC_ARENA_MAX=2 NODEFLAGS=--max-old-space-size=512 bash start.sh 20 &`, then write its process number to `/tmp/load/pid`.
3. `bash products.sh`, then `node visitors.cjs <visitors> <seconds> 20 [think]`. With `think`, each waits 8 to 16 seconds between visits.

The server gets one processor core, as on Google. Results: `docs/architecture/vyra-start-hosting-and-data.md`.
