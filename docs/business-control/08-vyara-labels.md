# Vyara pilot labels (ZP-1184)

Enable the POS pilot on HTTPS or localhost. As owner, open /pos, look up an
item number and select Print label beside the correct size. Print at actual
size using the indicated paper width. Both symbols contain the variant label
code only. The printed USD price is a snapshot. Reprint after price changes.

As staff, scan with the camera or use a keyboard scanner in Label code or SKU.
For manual entry type the SKU or V: code, then press Enter. Check the colour,
size, price and availability before proceeding. Item number search is separate.
A rejected scan clears the previous match. No camera frames leave the device.

For physical acceptance print a black M tag and verify both codes and manual
entry match the same variant. Confirm a stale price is rejected at sale time.
The register lookup does not create a sale. The full checkout remains separate.

Apply 20261217030000_variant_labels and regenerate Prisma Client. Existing stock
is unchanged. Setting ProductVariant.labelRetiredAt retires both identifiers
for lookup and explicit variant sales. Retirement is currently a database
operation. A base tag stops matching after a product is split. Never reassign
codes. For rollback disable the pilot and revert the application while retaining
the reservation table, trigger and retirement column.
