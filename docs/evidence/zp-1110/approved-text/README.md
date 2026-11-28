# Approved prompt text (copied byte for byte)

These files are copied from the code blocks of the **Marketing manager AI prompts** document (https://claude.ai/artifact/QnQDWwrcCt8CU6G5PUhngG, document revision 38). Each file's SHA-256 starts with the hash the document shows for its block, so the copy is exact.

| File | Document section and block | Block hash |
|---|---|---|
| `post-writer-v1.txt` | "2. Post writer", Standing instruction (block `m4eepnwayjh.6554`) | `55abfdb7` |
| `post-writer-v2-changes.txt` | "2. Post writer", under "Changed 28 Nov: post writer v2" (block `m4eepnwayjh.64129`) | `a65c3e68` |
| `post-writer-v3-changes.txt` | "2. Post writer", under "Changed 28 Nov: post writer v3" (block `m4eepnwayjh.78611`, document revision 39) | `f0f147eb` |
| `draft-checker-v1.txt` | "3. Draft checker", Standing instruction (block `m4eepnwayjh.13072`) | `cefece35` |
| `draft-checker-v2-changes.txt` | "3. Draft checker", under "Changed 28 Nov: draft checker v2" (block `m4eepnwayjh.66505`) | `6e6ee3e8` |

**Approval.** Michael, in the project chat on 28 Nov 2026 at 19:14 UTC: "you were waiting for me to approve the prompt the Master prompt document that you gave, let's consider them approved so that we can continue. but based on the changes we just completed, is there a need to update the other prompts - based on the lessons learnt so far". The "Changed 28 Nov" revisions answer the second half of that message. The coordinator relayed both to this thread and confirmed that work goes ahead from the revised wording.

**Check.** `tests/marketing-writer-v2.test.ts` ("equals the approved v1 text with the approved v2 changes applied") applies the change file to the v1 file and requires the result to equal `writerSystem` with no shop line, character for character. The one interpretation it makes is the first line's `[, your shop line from Settings]`. With no line set this is empty, as the document says ("Nothing after the name when the line is empty").

`tests/marketing-check-v2.test.ts` does the same for the checker: it replaces question 6 and adds question 7 after it (question 7 follows question 6, the last one), and requires the result to equal `CHECK_SYSTEM`.

**v3 decision.** Michael, in the project chat on 28 Nov 2026 at 20:09 UTC, asked for the coordinator's recommendations to be done ("What do you recommend for both? Just do what you recommend."). One of those recommendations was to bring the alternative first lines back as a new pinned version of the post writer, built from confirmed facts only. `tests/marketing-writer-v3.test.ts` applies the v3 change to the rebuilt v2 text and requires the result to equal `writerSystem`. It also requires the rewrite line to equal `REWRITE_INSTRUCTION`.
