# Vyra's help in a shop (ZP-1557)

Nobody at Vyra has a login to a shop. The owner opens the shop for a short time, and a person of Vyra signs in with a login of
their own. Only on a server with several businesses.

## The owner

**More, Help from Vyra**: what they need help with, for 1 hour, 1 day or 3 days, and their password again. Allowing changes is a
separate tick, and is off. The same page shows who came, when, why and what they changed, and **End it now**. Ending counts from
the helper's next tap. It is kept in the business's own database, which refuses to edit or remove it, or to give more time.

## Vyra

Open `https://<office address>/vyra-help`: Vyra name, password, a code from the phone, and why. A visit lasts 60 minutes at most, then
they sign in again. A code works once in a shop. Without the owner's permission, a right login opens nothing.

| | Only look | Look and change |
| -- | -- | -- |
| Products, prices, costs, stock, categories, websites, Site settings | sees | sees |
| A product, a website's settings, details, photos and product offers | | changes, each written down |
| Customers, sales, debts, cash, reviews, visits, stock notes, marketing, team, plan, credits, download | never | never |
| Adding or deleting a product, opening a website, AI, Site settings | never | never |

The lists are in `src/lib/access.ts`; a new API route is refused until it is named there. A change is written down before it is
made, so one that then failed is in the list too. What the person looked at is not listed one by one.

## Vyra's people

They are in the secret `VYRA_STAFF`, not in any shop. Run `npx tsx server/new-staff.ts <short name> "<full name>"` where only you
can see it, give the person their login, and add the line to the list. To let somebody go, take the line away and restart the
server: they are out of every shop. A mistake in the list stops the start. On Google, once per project:

1. Make the secret `vyra-staff`, and let the login `vyra-run` read it, as `setup.sh` does for the others.
2. Add `VYRA_STAFF=vyra-staff:latest` to `--set-secrets` of the step "Deploy" in `deploy-vyra.yml`.

Until then nobody of Vyra can come in, which is safe.

## Limits

- The scripts in `server/` still open databases directly. They need a Google account that may read the settings.
- A code used in one shop could be used within about a minute in another by somebody who also has the password.
- There is no list of all shops for Vyra, and no support cases or notes.
- The owner gets no message when somebody comes in; they see it on the page.

Undo: the first lines of the migration `20261230380000_support_access`.
