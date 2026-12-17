# Deploy: Weekly Meals update (Dec 2026) - dev / UAT server pm.thanjaicaterers.com

Server: VPS 192.169.177.188, user `thanjai`, app folder `~/code/thanjai_api`, branch `reservations`, service `TR`,
database `thanjai_restaurant`. The web screens are already built into `client/build` - nothing to build on the server.

## What is in this release
- Landing page: "Real Indian & Fusion meals".
- Bill shows every discount on its own line (regular price, plan discount, discount code, delivery, GST, QST, "You save") -
  checkout, My account and the order e-mail.
- **Discount codes** (Meals admin → Discount codes): % or amount off a week's meals, min. amount, dates, use limits, new
  customers only. Customers apply them at checkout or in My account for an unpaid week.
- **Veg / Non-Veg plan discount**: % off the weekly price + optional offer name (Shop setup → Plans). Starts at 0% (no offer).
- **Kitchen list** for kitchen users: order no., customer name, dishes and quantities - no prices or addresses.
- **Meals admin** at `/v1/meals/admin` - own sign-in, top bar and tabs; the staff app keeps one "Meals admin" link.
- **E-mails** for meals (welcome, order confirmed, payment failed, plan cancelled; restaurant copy for new subscribers and
  cancellations) - uses the same Gmail settings as reservations, **nothing new in `.env`**.
- Branch indent edit (10 Dec) is included if it was not deployed yet.
- Database migrations **015_indent_branch_edit**, **016_meal_promos**, **017_fixed_plan_discount** (safe to run again).

## 1. On your PC - push to GitHub (after local testing)
Double-click `push-meals-update.bat` in the *Reservation Module* folder. Each repo should end with a line
`Weekly Meals: ...` and no error.

## 2. On the VPS (one line at a time)
```
mkdir -p ~/backups && cd ~/backups && TS=$(date +%Y%m%d_%H%M) && sudo mysqldump --single-transaction --routines --triggers thanjai_restaurant > thanjai_before_meals_dec_$TS.sql && chmod 600 *.sql && ls -lh thanjai_before_meals_dec_$TS.sql
cd ~/code/thanjai_api && git log --oneline -1 && git status --short
git fetch origin && git checkout reservations && git pull origin reservations && git log --oneline -1
npm ci --omit=dev
node migrations/run.js
grep -c "^SMTP_HOST=." .env
sudo systemctl restart TR && sleep 4 && sudo systemctl status TR --no-pager | head -5
curl -s -o /dev/null -w "meals: %{http_code}\n" http://localhost:4002/v1/meals && curl -s -o /dev/null -w "meals admin: %{http_code}\n" http://localhost:4002/v1/meals/admin && curl -s -o /dev/null -w "reserve: %{http_code}\n" http://localhost:4002/v1/reserve
```
- Note the commit printed by the **first** `git log` line - that is the rollback point.
- `git status --short` must print nothing before the pull (if it lists files, stop and send the list).
- Expected migration lines (first run):
  ```
  016_meal_promos: added regular_amount, promo_code, promo_discount, tables checked
  017_fixed_plan_discount: added offer_label
  017_fixed_plan_discount: 2 Veg / Non-Veg plan(s) set to no discount ...   (or OK)
  016_meal_promos: meals kitchen list given to the Kitchen and Operations roles
  ```
- `grep -c "^SMTP_HOST=." .env` must print `1` (e-mail is set up, same as reservations). `0` = e-mails only go to the log.
- The three curl lines should print `200`.

Then open https://pm.thanjaicaterers.com/v1/meals/admin and press **Ctrl+F5** (phones: close and reopen the tab).

## 3. Setup after deploy (in Meals admin)
1. **Shop setup → Settings**: check **Support e-mail** (restaurant copies of meal e-mails go here; customers see it as reply-to)
   and phone.
2. **Shop setup → Plans**: Veg / Non-Veg discounts are 0% - set one only when leadership wants an offer.
3. **Discount codes**: create the promotion codes to hand out (e.g. WELCOME10, new customers only, 1 per customer).
4. **Roles** (staff app → Master → Role): kitchen staff need screen **SUB_KITCHEN** only (Kitchen role has it after the
   migration); do not give them SUB_ORDERS / SUB_CUSTOMERS.

## 4. Quick check
- `/v1/meals` shows "Real Indian & Fusion meals".
- Sign up with your own e-mail → Welcome e-mail. Order with a code → bill shows Plan discount and Discount code lines;
  after paying (test mode) → "Order confirmed" e-mail to you and "New meals subscriber" to the support e-mail.
- Meals admin as a kitchen user → only **Kitchen list**, no $ or addresses.
- Staff app menu shows **Meals admin** instead of the Online group.

## Rollback
```
cd ~/code/thanjai_api && git checkout <commit noted in step 2> && npm ci --omit=dev && sudo systemctl restart TR
```
The new columns / tables can stay. To restore the data as well:
`sudo mysql thanjai_restaurant < ~/backups/thanjai_before_meals_dec_<time>.sql`.
