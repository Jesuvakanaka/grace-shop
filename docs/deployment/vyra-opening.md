# Vyra: a website is private until its owner opens it (ZP-1675, ZP-980)

Only on a server with several businesses. A website made by `server/new-shop.ts` or `server/new-website.ts` is private. Websites that
existed before migration `20261230280000_website_open` stay open.

- **While it is private** the server in front of the app (`src/lib/websites/front-door.ts`) answers "This shop opens soon" (status 503)
  for every page, list, picture and map of that address. The shop pages under the back office's own address (`/site`) go to the
  website's address, and its public lists are refused.
- **The owner looks at it** with "Look at it privately": a signed link for that website, 30 minutes long (`src/lib/websites/look.ts`).
  Anybody the owner gives the link to sees it too. Visits then are not counted.
- **What must be there** (`src/lib/websites/opening.ts`): a WhatsApp number at which a test message arrived (the owner says so; a new
  number asks for a new test), one product on show, words about paying and exchanges (page `/terms`), one private look, and a plan
  that is paid or the free trial, and the owner's agreement with its price (`vyra-plans.md`). Checked again on the server when it opens.
- **Only the owner opens it**, not a manager. If nothing is paid, the 14-day trial starts that day: one for each business, at most 20
  products. `plans.ts ... trial` refuses a private website for that reason.
- An open website cannot be made private again; the owner stops it in "Your plan".
- The journal `ServicePlanChange` keeps who opened it and when.

Vyra still does by hand: checking who the owner is, and asking after 30 private days (`plans.ts list` says so).
Not here: messages sent by themselves. Each website of
one business can have its own address, hours and story: see `vyra-website-details.md`.

## Approval for each website (ZP-1331)

A website shows a product only as the owner or a manager approved it for that website.

- Putting a product on a website, or changing what that website shows (name, price, photos), is an approval when the owner or a
  manager does it. Anybody else's change takes the product off that website and puts it under "Waiting for you".
- When the product's own details change without an approver (description, sizes, colours, fit, fabric, care, size chart,
  specifications, category, order type or pre-order dates), every website that shows it takes it off at once. A database trigger
  does this, so it holds whichever part of the program made the change. Stock, cost and the till's price are not among these
  details: selling a product never takes it off.
- While it waits, the product is gone from lists, search, its own link and its photos' public addresses. Stock is untouched.
- The owner sees why ("Sizes and colours changed", by whom), and approves one, several or all. Each answer in a batch says what
  happened to that product; one that cannot be shown (sold out is fine, no photo or no price is not) does not stop the others.
- "What happened before" lists every approval, withdrawal and change, with who and when. "Show it like this again" puts back the
  name, price and photos of an earlier approval. It does not change the product's own details or stock.
- Each website is separate: approving on one does not show the product on the other.
- A yes counts only for exactly what was looked at. The list gives each product a value made from that website's name, price
  and photos and the product's own details; the yes sends it back, and the server compares it while it holds both still. If
  anything changed in between, that product is refused with "This changed after you looked at it", and the others go on.

Code: `src/lib/websites/approval.ts`, migration `20261231160000_offer_approvals`. Tests: `experiments/vs11-isolation/real-app.test.ts`
("approval:"). Not built: a checklist the owner sets for each category, and telling the owner by message that something waits.
