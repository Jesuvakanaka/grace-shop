# Unconfirmed product details: the owner is told why, with a link to confirm each one

Decided by Michael, through the coordinator's recommendation, on 28 Nov 2026 at 20:09 UTC. Details that the older "Add with AI" step wrote on
the product form stay out of posts until the owner confirms them, as the truth rule intends. After "Write with AI", the report
now names those details and gives a "Confirm <detail>" link for each one. The link opens Edit Product on that field, with the
product assistant (`/products?edit=<id>&field=<field>`, the same link the selling profile uses).

- The list holds only details with no confirmed fact. A detail the owner typed or confirmed is never listed.
- The product name is not listed, because posts always call the product by its name.
- These screenshots come from a real run (the OpenAI fallback, about 4¢ each) on a synthetic product with a synthetic content
  idea. Everything was deleted afterwards.
- The tests are in `tests/marketing-writer-v2.test.ts`: "the owner is told which details were left out…" and "nothing is
  listed when every detail was typed by the owner".
