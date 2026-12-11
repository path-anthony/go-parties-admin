# Block BUG-ITEM: item window closes while editing

Screenshots from a local admin running against a throwaway database (test data only, names start with ZZ), 2026-12-11.

| File | What it shows |
|---|---|
| 01, 02 | Before the fix, laptop width: the item window open, then gone after pressing in Price and dragging past the panel's left edge. |
| 03, 04 | After: the same drag in Price and in Description; the window stays open and the field keeps focus. |
| 05 | After: a price typed but not saved, then a click outside: "You have unsaved changes. Discard them?" |
| 06 | After: Escape with the unsaved price asks the same question. Discard closed it and the price stayed $500. |
| 07, 08 | Phone width: before, the window's two columns ran off the right edge; after, one column. |
| 09 | Phone width: "500" selected by dragging out to the edge; the window stays open. |
| 10 | Phone width: Escape with an unsaved description asks. Discard left the description unchanged. |
| 11, 12 | The same rule on the crew window (Escape) and the package window (the X). |

Escape with nothing changed closes at once (checked on items, the lead popup and a message template). The mouse wheel over a focused Price leaves the number as it was and scrolls the window.
