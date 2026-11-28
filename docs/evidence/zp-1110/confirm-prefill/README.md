# A "Confirm <detail>" link offers what the form holds now

The validator asked for this after PR 87. A "Confirm sizes" link from the Write with AI report opens Edit Product
with the product assistant on that field. Before this change, the value box was empty, so the owner had to retype
what the form already held. Now it is filled with the form's current value, and the owner presses **Save fact** to
confirm it as it is, or changes it first. Nothing is saved without that press.

- The box is filled only when that field has no confirmed fact yet, and only once when the panel opens.
- An empty form field offers nothing.
- The value comes from the server (`CaptureDto.formValues`, read fresh from the product row).

The screenshots use a synthetic product made by the older Add with AI flow, which was deleted afterwards.
The test is in `tests/product-capture-db.test.ts`, "a 'Confirm <detail>' link offers what the form holds now".
