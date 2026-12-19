# overnight-exam: status of the Zarnegar exam rows (1-156)
Branch `overnight/exam`, from `overnight/closing-server` (7bbd98a). Audit on 19 Dec against the code in this branch:
every commit that the exam fix flow reports as FIXED is an ancestor of HEAD, and the earlier "PARTIAL / NOT BUILT"
rows were closed by the 15 Dec passes. Source tables: `Sarbast/Plan/Delivery/Exam-Run-Zarnegar-2026-12-12.md` (vault).

| Row(s) | Status | Commit / reason |
|---|---|---|
| 2 first-run business type | FIXED | 6c8df78 setup wizard asks business type, saved with the edition profile |
| 6, 92, 117, 120 gold units and wording | FIXED | c366142, 449cd1e (750 / pure basis labels, who owes whom) |
| 16, 91 lab and party role tags | FIXED | 82dce56 (lab = party with lab tag, SB-49) |
| 20 unified gold item master | FIXED | 4d681d1 (SB-59), `/gold/items` |
| 72, 84 cheque on coin sale, loose gold hint | FIXED | pass A (SB-48) |
| 74, 142 party hawale | FIXED | c01e00f |
| 76, 77, 100, 108, 109, 112, 115, 116, 132, 133, 146 | FIXED | c01e00f |
| 87 one lab workflow | FIXED | c01e00f (lab flow strip across voucher, melt send, conditional receipt) |
| 97 forward commitment register | FIXED | 9e0f0da (`sarbast-gold/src/commitment.rs`, off-balance, due date, settle into a voucher) |
| 151, 152, 154, 156 | FIXED | 6f9e532, 8e1a87d (SB-50, SB-51) |
| 153 forward buy above open balance | RESOLVED | refusal is correct (fixing settles open metal); forward goes through the commitment register (row 97), SB-50 |
| 73 receipt with card + cheque makes 2 numbers | CLOSED BY DESIGN | one document per payment method, each number is shown in the toast |
| 5 separate exchange / wholesale modules | DEFERRED | currency exchange is the last edition (Sarbast rule 3: market difference = edition profile) |
| 48 FX deal document (party, buy/sell, rate, one document) | DEFERRED | exchange edition; dated rates and foreign boxes already done (9832403, b141ac7) |
| 102 currency hawale form with fee | DEFERRED | exchange edition; party-to-party hawale already exists (c01e00f) |
| 62, 85, 95, 99, 144, 79 and other NO FIX rows | NO FIX | by design or not reproducible, reasons are in the exam table |
| 149, 150, 155 info rows | INFO | replay final matches the key (790feac); sotun gate row is another project |

Nothing else is PARTIAL or NOT BUILT.
