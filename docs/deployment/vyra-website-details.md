# Vyra: a website's own address, hours and story (ZP-1672)

Only for a business with several websites. Site settings hold the shop's details, and every website shows them. On a website's page,
"Address, hours and story" lets the owner choose for each group: the same as the shop, or its own.

- Groups (`src/lib/websites/own-details.ts`): phone and email; address, hours, map and ways to pay; story; social pages and Google
  reviews; ready-made messages and the words on Google. The name, logo, colours, WhatsApp number and terms were separate already.
- A group is all or nothing. An own group with an empty address shows no address, never the shop's.
- Kept in `Website.ownDetails` (JSON by group; migration `20261230300000_website_own_details`). It is checked when saved and when read; a
  group that no longer passes is the shop's again. `settingsOf` puts it on top of Site settings for each request to that website.
- Calls go to the website's WhatsApp number unless it has its own phone.
- The owner's download has `website-details.csv`.

Shared by all websites of a business: feed order, "few left", how long a product is held, the default size chart, and reviews.
Marketing (adverts and messages sent from the back office) still uses the shop's details.
