# ZP-1178 · Product variant rollout

The database continues to serve one shop. Product IDs, catalogue text, original item
numbers, opening balances, sale items and movements are unchanged. Each product
receives one default stock bucket. Its codes use BASE- followed by the product ID
and V:BASE- followed by that ID. A null price inherits the product's current USD
selling price. A zero override is distinct from an inherited price.

## Before enabling split stock

1. Back up the database. Check for negative product counts and resolve any discrepancy
   before migration. The quantity constraint rejects negative rows atomically.
2. Apply the SQL through npm run migrate during a quiet period. The migration locks
   product writes during backfill. Prisma db push alone omits triggers and constraints.
3. Check that the following query returns no rows before and after allocation.

```sql
SELECT p.id
FROM "Product" p LEFT JOIN "ProductVariant" v ON v."productId" = p.id
GROUP BY p.id, p."currentQuantity"
HAVING count(*) FILTER (WHERE v."isDefault") <> 1
    OR sum(v.quantity) IS DISTINCT FROM p."currentQuantity";
```

4. Leave allocation internal until ZP-1183 supports variant-aware sales, returns,
   imports and adjustments. Unsplit products still accept existing quantity changes.
   Once split, direct changes to the product total fail. Select the actual variant.
   The zero-count default remains a historical identity and must be excluded from
   the sellable list after allocation.

## One-time allocation

Use allocateVariants in a trusted owner operation. Count the stock first. Enter
one row per option with a unique SKU and V: prefixed label code. Codes use uppercase
letters, digits, hyphen, dot and underscore. BASE- is reserved. Codes stay fixed
on renaming. Do not infer counts from marketing copy or print labels for the
default before splitting. There is no price or customer information in a label.

The operation holds the existing ledger lock and the parent row lock. It consumes
the entire default count and creates the counted rows in one transaction. Five
black S, eight black M, three black L and six red M retain 22 units. The database
refreshes the product total. Duplicate codes, equivalent options, stale counts
and repeated splits fail without changing stock. No purchase or sale is posted.

## Recovery

Before any split, rolling the app back can leave the additive migration installed.
After a split, stop writes and preserve a copy of the allocation and history.
Do not drop the table or resume product-only sales for split products. Reconcile
subsequent transactions before restoring a tested backup or deploying a forward fix.
