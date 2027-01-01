# VS11 checkpoint 17: the seller's website list with 1,000 products (ZP-981, ZP-984), 1 Jan 2027

Feature review of 1 Jan 07:19: the list of one website's products read every offer of the website, photos included, to
show 50. Local, made-up data (two throwaway databases, two businesses); nothing merged or released.

## What changed
- `listProductsAt` (`src/lib/websites/service.ts`): search (also by the website's own title), "on show" and "waiting" are
  conditions in the database (`websiteOffers: { some: … }`); the total and the number waiting are counted there; full offers
  (title, price, photos, state) are read only for the products of the page. Still one RepeatableRead transaction, so the
  rows, totals and the value a yes carries are one moment (ZP-1331 unchanged).
- The same whole-website read is gone from saving one offer (twice), from "yes to many" and from the count on the websites
  screen; the customer's preview of one product reads one offer.
- No migration. No change to what any screen shows.

## Test: `experiments/vs11-isolation/catalogue-scale.test.ts`
1,000 products, three photos of their own each, all on the fashion website with three more photos, own title and price;
720 on show, 40 waiting; 200 also on the second website; a second business with three products.
Before (`before.txt`, old list): 13 of 17 fail on "offers read with photos: 1000". After (`after.txt`): 17 of 17.
Each case compares the rows, order, total, waiting count and every row's own title, price, photos, state, stock and
"why it waits" with a plain reading of the made-up shop.

| Case | Rows shown | Offers read | Database questions | Median ms | Slowest ms |
| -- | -- | -- | -- | -- | -- |
| first page | 50 of 1000 | 1000 → 50 | 9 → 10 | 25.7 → 14.8 | 32 → 19.2 |
| middle page (10 of 20) | 50 of 1000 | 1000 → 50 | 9 → 10 | 23.6 → 14.3 | 28.5 → 16 |
| last page (20 of 20) | 50 of 1000 | 1000 → 50 | 9 → 10 | 23.2 → 14 | 25.4 → 15.7 |
| past the end (page 21) | 0 of 1000 | 1000 → 0 | 3 → 4 | 15.9 → 4.9 | 17.4 → 7.9 |
| search by the website’s own title ("linen special") | 50 of 100 | 1000 → 50 | 9 → 10 | 28.5 → 20 | 31.1 → 23.7 |
| search, second page of the title matches | 50 of 100 | 1000 → 50 | 9 → 10 | 29.1 → 19.2 | 32.8 → 20.1 |
| search by item number | 1 of 1 | 1000 → 1 | 7 → 8 | 20.4 → 11.5 | 21.9 → 12.7 |
| search by the product’s name ("piece 77") | 11 of 11 | 1000 → 11 | 9 → 10 | 22.7 → 14.8 | 32.2 → 16.3 |
| only what is on show, first page | 50 of 720 | 1000 → 50 | 7 → 8 | 27.8 → 14.5 | 32.5 → 15.5 |
| only what is on show, last page | 20 of 720 | 1000 → 20 | 7 → 8 | 25 → 11.1 | 27.8 → 12 |
| only what waits for a yes | 40 of 40 | 1000 → 40 | 9 → 10 | 24.4 → 15.8 | 27.2 → 16.2 |
| search and on show together | 40 of 40 | 1000 → 40 | 7 → 8 | 28.7 → 19.9 | 31 → 20.9 |
| search that finds nothing | 0 of 0 | 1000 → 0 | 3 → 4 | 18.2 → 9.3 | 23.1 → 11 |

Times are 15 runs each on this machine against a local database; a phone on a real network is not measured.
One more question is asked (the count of waiting), each far smaller.

- Other website, other business: only their own; a fashion title is not found on the second website; a product without an
  offer there shows none.
- Stale yes: the value from the list equals the held revision; not after a price or photo change elsewhere; again after
  it is put back.
- Concurrent: 48 lists read while another session made 120 changes (moving "waiting" between products in one
  transaction): every list counted exactly 40 waiting, every waiting row had a waiting offer, every value matched its row.
- Photo check made for each photo a customer's phone asks for, 3,000 keys on the website: found 1.62 ms, worst case
  (not found) 1.49 ms; the database itself Execution Time: 0.216 ms. It reads the website's offers in sequence;
  at this size an index would not help, so none is added. Worth measuring again at 10,000 or more.
- Back-office tests through the real server (`real-app.test.ts`): 81 of 81.

## Not changed, on purpose
- The customer's website reads the website's whole catalogue once and keeps it (existing design of the feed).
- Grace Shop's own stock list, dashboard and import read every product; they are the till's screens, outside VS11.
