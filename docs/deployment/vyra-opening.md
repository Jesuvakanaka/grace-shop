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

## Checks the owner sets for a category (ZP-1331)

In Website, Categories, the owner opens a category and ticks what a product of it must have before a website shows
it: a description, sizes, colours, a price customers can see, at least two photos, the brand and model. The price
and the photos are the ones that website shows, so one website can be ready while another is not.

A product without them is refused with the reason ("Trousers must have sizes and at least two photos before a
website shows them. Add them first."), whichever way it reaches a website: the add form, a change, one website's
own offer, or "approve all" (which goes on with the others). A product may still be kept unfinished when no website
shows it. Adding a check takes nothing off: it is asked the next time a product is shown or changed.

## Sizes and colours that are finished (ZP-981)

On the product form the owner taps the sizes or colours they have none of. Customers see them crossed out and
cannot choose them, their list drops such a choice, and search does not offer them. It is not a change of what a
website approved, and no stock is counted by size: the product keeps one quantity.

## Stock for each size and colour (ZP-981)

Under "More details" the owner may tick "Count each size and colour" and type how many there are of each one
(every size in every colour; at most 60 boxes). The product's own number is then the sum and is no longer typed;
a change of the counts is one ordinary stock correction in the history. Customers never get a number: a size at 0
in every colour is crossed out, and a size at 0 in one colour is crossed out once that colour is chosen.

The till and the reports still know one number for the product. When something is sold there, that number goes
down and the counts by size do not: the form then says that they no longer add up and asks the owner to count
again. A form that changes the sizes without sending counts drops them, and the product is one number again.

## A size or colour that costs more or less (ZP-981)

In the same place the owner may tick "Some cost more or less" and type, beside a size and colour, how much more
(5) or less (-2) it costs than the product. It is kept as a difference, so a website with its own price for the
product adds the same amount. The product must have a price customers can see, and no size may end at nothing.

Customers see "From $26" until their choice names one size and colour, then that one's price. Their list, its
total and the WhatsApp message use the price of what they chose. Cards and the price filter of search still go by
the product's own price.

A price is part of what a website approved. When the owner or a manager changes a difference, the websites keep
showing the product and the record says what is shown now. A change by anybody else, by whatever way it reaches the
database, takes the product off those websites until an approver has looked ("what a size or colour costs"); a yes
given for an earlier price is not taken.
