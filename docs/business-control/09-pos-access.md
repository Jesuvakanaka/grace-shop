# ZP-1180 · Register access

Set GRACE_POS_ENABLED=true on the admin server for the pilot and restart it.
Any other value disables the entry and API. No database migration is needed.
Only signed sessions for the configured shop may use the register. Sign in again
if an older session lacks the shop claim. As elsewhere in Grace Shop, roles come
from the signed token and changes may require a fresh session.

| Surface | Attendant | Owner |
| --- | --- | --- |
| /pos and /api/pos/products when enabled | Look up current item number | Same selling fields |
| Daily Log | Existing operations | Existing operations |
| Products and nested products in receipts | Selling prices and stock without costs or internal notes | Full product |
| Home | Counter shortcuts | Financial dashboard |
| Printable reports, Insights CSV and exchange rates | Denied | Allowed |
| Password | Own password | Own password |

The flag controls only the register. Staff restrictions on the existing dashboard,
product costs, reports and exchange rates remain in effect when it is off. The
public storefront host blocks the register. No checkout, payment or statement
generation is introduced here.

## Checks before rollout

1. On the admin host, try /pos while signed out. With the pilot enabled expect
   login. On the storefront host expect 404.
2. Sign in as STAFF. Look up a known item and check the price and remaining units.
   Open Daily Log and verify its sale selector. Check product and receipt JSON
   for omitted unit costs and private product notes.
3. Check /reports and /settings/exchange-rate directly. Neither screen should
   open. The dashboard, exchange-rate and Insights CSV APIs must return 403.
4. Sign in as OWNER and verify reports, settings, dashboard and register access.
5. Remove the flag and restart. Confirm /pos and its lookup API are unavailable
   and /site and Daily Log still load. To revert all access changes redeploy the
   previous version, which also restores the previous wider staff permissions.

Use requirePageAccess on each new POS page and authorizePos in each handler.
Only register and lookup actions allow staff. Use report, export, settings or
approve for owner operations. Check before querying, streaming or mutating data.
