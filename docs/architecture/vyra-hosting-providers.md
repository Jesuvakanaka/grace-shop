# Hosting companies compared: limits, security and help (ZP-976)

31 December 2026. From each company's own public pages, read on the day given; nothing was bought, measured or asked of anyone. "Not found" means the
page did not say, not that the answer is no. Prices are in `vyra-hosting-costs.xlsx`, sheet Prices. Liquid publishes none of this: it needs the written
request in `vyra-hosting-quotes.md`.

## What each promises in writing about being up

| | Google, Johannesburg | Amazon, Cape Town | Microsoft, Johannesburg |
| -- | -- | -- | -- |
| One database, no standby (what is prepared and approved) | **No promise.** A database in one zone is left out | 99.5% | 99.9% |
| Database with a standby | 99.95% | 99.95% | 99.99% in another zone, 99.95% in the same |
| The program | 99.95% (Cloud Run) | 99.5% for one copy, 99.99% for copies in several zones (Fargate) | Not found: its page says it depends on the settings |
| If the promise is missed | 10% to 50% of that month's bill back | 10% to 100% back | Not read |
| Planned maintenance | Not counted as down time | Not read | Not read |

Sources: cloud.google.com/sql/sla (3 October 2025), cloud.google.com/run/sla (14 October 2026), aws.amazon.com/rds/sla (22 January 2024), aws.amazon.com/ecs/sla
(25 May 2022), learn.microsoft.com "Reliability in Azure Database for PostgreSQL" (2026).

**What this means for the first customer.** The set-up Michael approved (about $72 a month) has no standby, so at Google nothing is promised for the database.
A promise never brings data back and pays at most part of one bill; what protects a shop is the nightly copy, the log and the rehearsal. A standby costs about
$51 more a month at Google and shortens a failure of the machine or its zone from a restore by hand to a switch by itself. Expenditure is on hold, so this is
written down, not chosen.

## Limits that matter for our design

| | Google | Amazon | Microsoft |
| -- | -- | -- | -- |
| Connections on the small database | Set by us: `setup.sh` asks for 200. The usual number for this size is not printed | About 450 by its rule (memory divided by 9,531,392; 5,000 at most) | 429, of which 414 for us (B2s) |
| A pooler that comes with it | No; a managed one exists at extra cost (not priced here) | RDS Proxy at extra cost (not priced here) | Not with the small shared size |
| Going back to any moment | At most 7 days on this kind of server | Up to 35 days | Up to 35 days |
| Nightly copies kept | 14 as prepared | Up to 35 days | Up to 35 days |
| Database servers in one project | 1,000 | Not read | Not read |
| Largest database | 64 TB | Not read | Grows only by doubling; cannot be made smaller |
| Zones in the region | 3 (Google's list of regions; not read again today) | 3 (its opening notice, 2020) | 3 (press report; Microsoft's own page was not found) |

Our rule of 2 connections for each shop on each server gives 23 shops on Google's 200. By the same rule the others' usual limits would give about 50 shops on one
small database. That is arithmetic, not a test, and their small sizes share their cores, which ours at Google does not.

Sources: docs.cloud.google.com/sql/docs/postgres/quotas (17 December 2026) and .../backup-recovery/configure-pitr (22 December 2026); docs.aws.amazon.com, RDS
user guide and "max_connections"; learn.microsoft.com "Limits in Azure Database for PostgreSQL" (10 July 2026).

## Help from the provider

| | Google | Amazon | Microsoft |
| -- | -- | -- | -- |
| Cheapest paid help | Standard: $29 a month or 3% of the bill. Answer within 4 working hours, Monday to Friday, in English | Business Support+: $29 a month or 9% of the bill. People day and night; **no answer time on its page** | Developer: $29 a month. Working hours only |
| An answer within an hour, day and night | Enhanced: $100 a month or 10% of the bill | Not stated | Standard: $100 a month |
| Without paying | Billing questions and the public documentation only | The same | The same |
| Changes coming | | Its two cheaper plans end on 1 January 2027 | |

Sources: docs.cloud.google.com/support/docs/standard (30 September 2026), cloud.google.com/support/enhanced, aws.amazon.com/premiumsupport/pricing and the AWS
notice on plans ending, azure.microsoft.com/support/plans (read October to December 2026).

No paid help is in the approved $72. With one customer, $29 a month is more than half of what one Plus website brings in. The workbook's Cases sheet now has a line for it.

## Security

What is the same at all three, by their own statements (not compared line by line here): data is encrypted where it lies and on the way; each holds the usual
certificates (ISO 27001, SOC 2, PCI DSS); logins can be limited to one task.

What **we** prepared, at Google only, and tested only on one machine: a database, a login and a private photo store for each business; no public access to
photos; deleted photos kept 30 days; the database refuses unencrypted connections and cannot be deleted by accident; passwords are made by the set-up and kept
only in Google's secret store; the shop server cannot read the password that makes databases; the release login can touch only services named `vyra-`.
Moving to another provider means writing and testing these again: the rules are Google's, the design is not.

Not done anywhere: a security review by somebody else; a test of these rules on the real Google project (the lasting server has never run).

## Where the data lies, and the law (for a lawyer, not decided here)

All three keep the data in South Africa, so **outside Zimbabwe**. Only an offer inside Zimbabwe, such as Liquid's, would not. A law firm's summary of
Zimbabwe's Cyber and Data Protection Act and its 2024 regulations (Michalsons, 30 June 2025) says: the regulator (POTRAZ) must be told before personal data
goes outside Zimbabwe; who decides about personal data for business must register and often needs a licence, and then a data protection officer; a breach is
reported within 24 hours. Shops hold customers' names, phone numbers and orders, so this concerns Vyra and each shop. It is one summary, read once: **a lawyer
must say what Vyra has to do before a real customer's data is stored.** This is new on the list of decisions.

## What follows

Nothing here changes the choice of Google: it is the cheapest of the three, the only one prepared and tried, and the only one whose small database has a core
of its own. Three things are weaker than they looked: no promise for a single database, 7 days of going back and not 35, and data outside Zimbabwe.

Still open, and not possible from public pages: every answer from Liquid; speed measured at any provider; the 500 and 1,000-shop test; discounts.
