# Deploy: Weekly Meals Top-ups (Dec 2026) - TEST first, then production

The web screens are already built into `client/build` - nothing to build on the server. No new packages, nothing new in `.env`.

| | TEST (pm.thanjaicaterers.com) | Production |
|---|---|---|
| Folder | `~/code/thanjai_api` | `~/code/thanjai_prod` |
| Service | `TR` | `thanjai-prod` |
| Database | from `.env` (`WRITE_DB_DATABASE`) | from `.env` (`WRITE_DB_DATABASE`) |

## What is in this release
- **Top-ups** on Weekly Meals: a "Top up your order" strip in the cart, at checkout and in My account (English / French),
  small cards with photo, name, size, price and **+**. Normal price, no plan discount or code. Dishes already in the order
  are not offered.
- **Meals admin → Top-ups** tab: tick "Eligible for Top-up", optional Show from / Show until dates, size and French name,
  "Set dates for ticked…", one **Save** for all changes, every change logged with the staff name.
  **Dish prices** has the same switch (saves at once, also logged).
- **Orders** tab: "Via top-up (units)" and "Top-up revenue" tiles and a Sales by dish table. Kitchen list and packing slips
  mark "(top-up)" lines. Order e-mail shows a Top-ups line.
- Database migration **020_meal_topups** (safe to run again). Until it has run, the app keeps working with top-ups off.

## 1. On your PC - push to GitHub
Double-click `push-topups.bat` in the *Reservation Module* folder. It stops (and pushes nothing) if GitHub has changes to
the same files since this work started.

## 2. TEST server (one line at a time)
```
cd ~/code/thanjai_api && DB=$(grep ^WRITE_DB_DATABASE= .env | cut -d= -f2) && echo $DB
mkdir -p ~/backups && TS=$(date +%Y%m%d_%H%M) && sudo mysqldump --single-transaction --routines --triggers $DB > ~/backups/${DB}_before_topups_$TS.sql && chmod 600 ~/backups/*.sql && ls -lh ~/backups/${DB}_before_topups_$TS.sql
git log --oneline -1 && git status --short
git pull origin reservations && git log --oneline -1
node migrations/run.js
sudo systemctl restart TR && sleep 4 && sudo systemctl status TR --no-pager | head -5
```
- Note the commit from the first `git log` line - that is the rollback point. `git status --short` must print nothing.
- The migration should end with `020_meal_topups: added sub_topup, ... sub_order_item primary key` (`OK` if run again).
- Then Ctrl+F5 on https://pm.thanjaicaterers.com/v1/meals/admin → **Top-ups** tab; tick a dish on the open week's menu,
  Save, and check a customer sees the strip.

## 3. Production (after TEST is approved)
```
cd ~/code/thanjai_prod && git branch --show-current && git log --oneline -1 && git status --short
DB=$(grep ^WRITE_DB_DATABASE= .env | cut -d= -f2) && echo $DB
mkdir -p ~/backups && TS=$(date +%Y%m%d_%H%M) && sudo mysqldump --single-transaction --routines --triggers $DB > ~/backups/${DB}_before_topups_$TS.sql && chmod 600 ~/backups/*.sql && ls -lh ~/backups/${DB}_before_topups_$TS.sql
git pull origin reservations && git log --oneline -1
node migrations/run.js
sudo systemctl restart thanjai-prod && sleep 4 && sudo systemctl status thanjai-prod --no-pager | head -5
```
- `git branch --show-current` must print `reservations` and `git status --short` nothing - otherwise stop and send the output.
- Nothing is offered to customers until staff tick dishes on the Top-ups tab.

## Rollback
Code only (the new columns are harmless to older code):
```
git checkout <commit noted above> && sudo systemctl restart TR      # or thanjai-prod in ~/code/thanjai_prod
```
Then `git checkout reservations` before the next pull. The backup in `~/backups` is only needed if data must go back.
