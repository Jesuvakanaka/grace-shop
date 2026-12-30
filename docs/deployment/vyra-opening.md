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
