# ZP-1120 MM-15-AC2: test copies never contact real accounts

Local dev server started as a UAT copy with every switch on: `GRACE_ENV=uat`, `GRACE_MARKETING_LIVE=true`, and live
posting on in Settings. No demo rows were added.

- `desktop-settings-server.png`, `phone-settings-server.png`: Settings → Live posting. On a copy that is not the live
  shop, the "Server switch" line is replaced by one plain sentence in an amber box (`role="status"`): "This server is the
  test copy (UAT), not the live shop, so nothing goes out to real accounts." The sentence "It only works when the server
  switch is also on." is left out there, since that switch line is not shown. The owner's own switch still shows ON,
  and still does nothing here.
- `desktop-overview-server.png`, `phone-overview-server.png`: Marketing → Overview. "Live posting is OFF" lists the same
  sentence first, then any other reason (here: no channel connected).

On the live shop (`GRACE_ENV=production`) neither screen changes from before. The rules are covered by
`tests/marketing-live-environment.test.ts` (gates, the network door, and the sweep of every provider path) and
`tests/marketing-demo-check-db.test.ts` (the read-only demo data report).
