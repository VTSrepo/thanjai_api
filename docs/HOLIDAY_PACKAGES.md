# Holiday Packages - setup and deployment

| Page | Address | Runs on |
|---|---|---|
| Customer page | https://thanjaicaterers.com/Holidaypackage/ | Thanjai Caterers website (shared host): only page files, no database |
| Admin page | https://pm.thanjaicaterers.com/v1/holiday/admin | VPS, staff app login |
| Orders, payment, e-mail | https://pm.thanjaicaterers.com/v1/holiday/api/ | VPS, inside the existing Thanjai API (service `TR`), own tables `hol_*` |

The website host cannot run Node.js, so the page there sends its orders to the VPS. Admin access: Admin and Operations Manager
roles; others through Role Master (HOL_ORDERS, HOL_SETUP). Orders are pickup only. The page is in English and French.

## 1. Test on your PC
Run `start-local-reservations.bat`, then open http://localhost:4004/v1/holiday (add `?lang=fr` for French) and
http://localhost:4004/v1/holiday/admin. Payments show a practice page. E-mails are really sent (see "New orders are e-mailed to" in the admin).

## 2. Deploy the ordering system on the VPS (first)
Push the changes to branch `reservations` (never push `start-local-reservations.bat`: it holds the Gmail password), then:
```
mkdir -p ~/backups && cd ~/backups && TS=$(date +%Y%m%d_%H%M) && sudo mysqldump --single-transaction --routines --triggers thanjai_restaurant > thanjai_before_holiday_$TS.sql && chmod 600 *.sql
cd ~/code/thanjai_api && git log --oneline -1 && git status --short
git pull origin reservations
npm ci --omit=dev
node migrations/run.js
nano .env          # section 4
sudo systemctl restart TR && sleep 4 && sudo systemctl status TR --no-pager | head -5
curl -s -o /dev/null -w "holiday: %{http_code}\n" http://localhost:4002/v1/holiday/api/info
```
Expected migration line: `018_holiday: packages, dishes and settings created for 1 organisation(s)` the first time, `updated to the latest version` for an update, else `OK`. The curl prints `200`.
Rollback: `git checkout <commit noted above> && sudo systemctl restart TR`. The new tables can stay.

## 3. Upload the page to thanjaicaterers.com (second)
1. With FTP or the hosting File Manager, open the folder that holds the website's `index.php`.
2. Upload the whole folder `Holidaypackage` (from `Reservation Module\thanjaicaterers_website`) there. Keep the capital H.
3. On the VPS set `HOLIDAY_PAGE_URL=https://thanjaicaterers.com/Holidaypackage` in `.env` and restart `TR`. The page shows
   "No connection" until this is done, because the ordering system accepts only this website.
4. Open https://thanjaicaterers.com/Holidaypackage/ and place a test order.
5. After every update of the page, upload the whole folder again, right after the VPS update: page and ordering system must be the same version.
6. Ask the website developer to add a "Holiday Packages" link in the menu of thanjaicaterers.com.
On Linux hosting `/holidaypackage` in small letters is a different address: always share the link exactly as above.

## 4. Settings in .env (VPS)
| Setting | Value |
|---|---|
| `HOLIDAY_PAGE_URL` | `https://thanjaicaterers.com/Holidaypackage` (after step 3.2) |
| `HOLIDAY_PAYMENT_MODE` | `TEST` for client review with practice payments. **Remove it before going live.** |
| `HOLIDAY_STRIPE_SECRET_KEY` | Stripe key: `sk_test_...` first, then `sk_live_...`. Empty = `STRIPE_SECRET_KEY` is used if there is one |
| `HOLIDAY_STRIPE_WEBHOOK_SECRET` | `whsec_...` from section 5 |
| `HOLIDAY_SMTP_USER`, `HOLIDAY_SMTP_PASS`, `HOLIDAY_MAIL_FROM` | Own mailbox: `thanjaicaterers@gmail.com`, its Gmail app password, `Thanjai Caterers <thanjaicaterers@gmail.com>`. Empty = the shared `SMTP_*` mailbox (thanjairestaurant@gmail.com). Never change `SMTP_*`: reservations and meals use it |

With no Stripe key and no TEST mode the page is visible but customers cannot pay.

## 5. Stripe webhook
Orders are confirmed when the customer returns from Stripe, and the server also asks Stripe every 2 minutes about unpaid orders.
The webhook makes it immediate even when a customer closes the browser, so the site can open before the webhook is ready.
1. Stripe dashboard > Developers > Webhooks > Add endpoint: `https://pm.thanjaicaterers.com/v1/holiday/api/stripe/webhook`
2. Events: `checkout.session.completed` and `checkout.session.expired`.
3. Copy the signing secret into `HOLIDAY_STRIPE_WEBHOOK_SECRET` and restart `TR`.
Test and live mode have separate webhooks and secrets.

## 6. WhatsApp
**Now: staff send it.** Customers who tick the WhatsApp box show **WhatsApp to send** in Admin > Orders. Open the order, press
**Send on WhatsApp**, and WhatsApp opens with the confirmation written in the customer's language; press send there. Use the phone
or computer that is signed in to Thanjai's WhatsApp. The admin records who opened it and when.

**Later: automatic**, once Thanjai has a business number approved by Meta. In WhatsApp Manager > Message templates create
`thanjai_holiday_order`, category **Utility**, in **English** and **French**, with the values in this order:
```
Hello {{1}}, thank you for ordering from Thanjai Caterers. Your order {{2}} is confirmed.
Package: {{3}}
Pickup: {{4}}
Pickup address: {{5}}
Total paid: {{6}}
The full menu is in your confirmation e-mail. We wish you happy holidays!
```
```
Bonjour {{1}}, merci d'avoir commandé chez Thanjai Caterers. Votre commande {{2}} est confirmée.
Forfait : {{3}}
Ramassage : {{4}}
Adresse de ramassage : {{5}}
Total payé : {{6}}
Le menu complet se trouve dans votre courriel de confirmation. Joyeuses Fêtes!
```
When approved, put `WHATSAPP_TOKEN` (permanent system-user token) and `WHATSAPP_PHONE_NUMBER_ID` in `.env` and restart `TR`.

## 7. Check with Thanjai before opening (Admin > Pickup, offer and contact)
- Pickup address 8453 Chemin Dalton, hours 11:30 AM to 9:30 PM, dates Dec 23 to Jan 3
- Tuesday Dec 29 is closed (their weekly closing day); Dec 25 and Jan 1 are open. Change under "Dates with no pickup"
- **Costly dishes**: in *Dishes* press "Mark costly". Customers see "Premium". In *Packages* set "Costly dishes in each course" (Veg and Non-Veg; now 1 in the
  two smaller packages, 2 in the three bigger ones; empty = no limit). Every portion and every piece counts: with a limit of 1, a customer can take 1 piece of a costly dessert
- **Top-ups**: names, courses, sizes and prices in *Top-ups*. Dishes under "Waiting for a price" are not on the website until a price is saved. The holiday offer is for packages only
- **Prices**: each package has a regular price (crossed out) and a holiday price (what customers pay) in *Packages*
- **Curries and main courses** are chosen in portions of 500 g and 900 g; the same dish can be taken twice
- **Appetizers, breads and desserts** are chosen by quantity up to the number included; that number is in *Packages* ("Customers choose", counted in pieces)
- Most orders per day (0 = no limit)
- GST 5% and QST 9.975% are added to the holiday price
- Refunds are made in the Stripe dashboard, then marked in the admin
- French texts of dishes and packages: please have a French speaker read them (all editable in the admin)

## Visitor counts

*Admin > Visitors* shows visits, visitors, each step up to payment, and paid orders per Montreal day. `stats/` is reusable for the other Thanjai
websites: add the site to `SITES` in `stats/app.js`, then put the one line from the top of `stats/stats.js` on its pages (served at `/v1/track/stats.js`).

- No cookies and no stored IP address; a visitor is an anonymous code that changes every day
- Mark shared links to see where visitors come from: `.../Holidaypackage/?src=video`, `?src=qr`, `?src=facebook`
- Leave a staff phone or computer out: open the page once on it with `?nocount=1`
- Tables `web_event`, `web_salt` (`migrations/019_web_stats.js`)
