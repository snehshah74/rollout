# Try it: Launch runway (Meadow)

Live page: https://meadow-rollout.snehshah74.workers.dev

Demo file: stores-demo.csv

## Steps

1. Open the page. The top line should say "AI agent on (groq…)".
2. Click **Upload a file** (or drag the file onto the page) and choose `stores-demo.csv`. The column names are deliberately not the sample's, so you should see the mapped columns confirmed.
3. You should see 19 stores in three customer groups. Ten have a blocker.
4. Click **Rank the blockers**. Watch the steps list (reads stores, lists blockers, sizes the money).
5. Expected: a ranked plan with the monthly revenue waiting behind each blocker. Lakeshore Subs hardware holds the most revenue ($4,900 a month, 4 stores); Cedar Tacos IT has been open longest (over 21 days), so expect it near the top. The wording may vary run to run; the numbers come from your file.
6. Try: change a stage in the file, re-upload, and see the ranking move.

## Note

Dates in the file are set around 11 Dec 2026. The page uses your own date for uploaded files, so run it near that date or edit the dates.
