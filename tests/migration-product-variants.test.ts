import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

// Replay the actual SQL, including transactions. A private schema keeps the
// fixture and triggers separate from the application's product table.
test('ZP-1178 migration can run twice before allocation and again after', () => {
  const schema = 'variant_test_' + randomUUID().replaceAll('-', '')
  const sql = readFileSync('prisma/migrations/20261215010000_product_variants/migration.sql', 'utf8')
  const input = `
    CREATE SCHEMA ${schema};
    SET search_path TO ${schema};
    CREATE TABLE "Product" (id SERIAL PRIMARY KEY, "currentQuantity" INTEGER NOT NULL);
    INSERT INTO "Product" ("currentQuantity") VALUES (22);
    ${sql}
    ${sql}
    DO $$ BEGIN
      IF (SELECT count(*) FROM "ProductVariant") <> 1 OR NOT EXISTS
        (SELECT 1 FROM "ProductVariant" WHERE "isDefault" AND quantity = 22)
      THEN RAISE EXCEPTION 'Expected exactly one default with all 22 units'; END IF;
    END $$;
    UPDATE "ProductVariant" SET quantity = 0;
    INSERT INTO "ProductVariant" ("productId",sku,"labelCode",colour,size,quantity) VALUES
      (1,'BS','V:BS','black','S',5), (1,'BM','V:BM','black','M',8),
      (1,'BL','V:BL','black','L',3), (1,'RM','V:RM','red','M',6);
    CREATE TABLE snapshot AS SELECT * FROM "ProductVariant";
    ${sql}
    DO $$ BEGIN
      IF (SELECT "currentQuantity" FROM "Product" WHERE id = 1) IS DISTINCT FROM 22
        OR EXISTS (SELECT * FROM snapshot EXCEPT SELECT * FROM "ProductVariant")
        OR EXISTS (SELECT * FROM "ProductVariant" EXCEPT SELECT * FROM snapshot)
      THEN RAISE EXCEPTION 'Allocation changed on replay'; END IF;
    END $$;
    DROP SCHEMA ${schema} CASCADE;
  `
  execFileSync(process.execPath, [join('node_modules', 'prisma', 'build', 'index.js'),
    'db', 'execute', '--stdin', '--schema', 'prisma/schema.prisma'], { input, stdio: 'pipe' })
})
