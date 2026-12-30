# Online weekly-meal subscriptions (feature/subscriber)

In-house replacement for the Shopify weeklymeals.ca store, in the same app and database.

## Customer side (public, no staff login) – `/v1/meals`
| Page | What it does |
|---|---|
| `/meals` | Plans, this week's menu (diet + allergen tags), delivery areas with postal-code check |
| `/meals/order` | Choose plan → pick meals → create account / log in (address must be in a delivery zone) → review with GST/QST → pay |
| `/meals/done` | Return page after payment; confirms it |
| `/meals/account` | Upcoming (change meals / skip until cutoff), Orders & deliveries, Payments (receipts), My plan (change, pause, resume, cancel, update card), My details |

Subscribers have their own accounts (`sub_customer`, e-mail + password). Their login token (type `S`) can only reach `/shop/*` routes.

## Staff side – **Weekly Meals admin** at `/v1/meals/admin` (Role Master screens SUB_ORDERS, SUB_SETUP, SUB_CUSTOMERS, SUB_KITCHEN)
Its own page, separate from the staff Indent app (like the Tanjo Foods admin): own sign-in card (same staff user IDs and
roles), top bar with tabs, each tab shown only when the role can open it. The staff app keeps one menu link, **Meals admin**.
Old addresses `/v1/online/orders|menu|setup|customers` redirect to the matching tab.

| Tab | What it does |
|---|---|
| Overview | This week's menu, orders and the steps due (same tiles as the staff home) |
| Kitchen list | **For kitchen users** (screen SUB_KITCHEN, given to the Kitchen and Operations roles by migration 016): paid orders with order number, customer name, dishes and quantities, dish totals to cook, print kitchen list + one label per order. **No prices, totals, addresses, phone numbers or e-mails** - the server never sends them (`GET /sub/kitchen-list/:org/:date`; a kitchen-type user calling `/sub/orders` gets the same list). Kitchen users see only this tab. |
| Discount codes | Promotion codes (SUB_SETUP): percent or amount off a week's meals, optional minimum, valid from / to, total uses, uses per customer, new customers only, active / inactive; shows uses and money given |
| Shop setup | **Plans** (type Veg / Non-Veg / Combo, meals a week, plan discount %, premium dishes allowed, per-dish discounts), **Dish prices** (regular price, curry or combo meal, premium flag; *Import from Excel* reads the Veg / Non-Veg price sheet and can set the plan discount), delivery zones by postal-code start + fee, settings (delivery day, cutoff, tax, hub branch) |
| Weekly menu | Per delivery date: add dishes, mark chef's picks, set cutoff, publish (every dish needs a price). Dish description / diet / kind / price / premium / allergens / photo link |
| Orders | Per delivery: totals, kitchen totals per dish, **Run cutoff**, **Send to kitchen**, mark delivered, retry card / mark paid, packing slips + route sheet PDF |
| Subscribers | List with plan, status, paid orders, total paid; detail with orders and payments |

## Plans and pricing
- **Several plans per customer (migration `021_meal_multi_plan`):** a customer can hold any number of plans; each is its
  own subscription with its own weekly order (meals, bill, charge, skip / pause / cancel). Orders are unique per
  subscription and week. The **delivery fee is charged once a week** per customer: only one of their orders that week
  (not skipped or cancelled) carries it; it moves to another open order if that plan's week is skipped or cancelled, and
  is re-checked at cutoff. Customer calls take `subscription_id` once they have more than one plan. "+ Add another plan"
  in My account opens the order page.
- **Top-up items are not plan meals:** a dish ticked "Eligible for Top-up" is offered only in "Top up your order", never
  in a plan's meal list or chef's choice.
- **Weekly menu (admin):** past deliveries are hidden; dishes are ticked on/off in a list (like Shop setup), Save at the
  top and the bottom, and leaving with unsaved changes asks first (also on the Top-ups screen).
- **Four plan types (Dec 2026):** **Veg Curry** (V), **Non-Veg Curry** (N), **Mix Curry** (C - the former "Combo": veg and
  non-veg curries, priced per dish) and **Combo** (M - priced per dish, only dishes whose **Product Master Category is named
  COMBO**). The three curry plans leave COMBO-category dishes out. Dish prices show to customers only on Mix Curry and Combo
  plans. Veg Curry plans are offered veg top-ups only; the other plans all top-ups. Dish prices has a default discount for
  Mix Curry and for Combo plans and marks COMBO dishes. No database change (plan_type 'M' fits the existing column).
- **Veg** plans offer veg dishes, **Non-Veg** plans non-veg and egg dishes, **Combo** plans any dish - the customer mixes veg and non-veg.
- **Veg / Non-Veg plans have a fixed weekly price** set by the restaurant (Shop setup → Plans → Weekly price, e.g. Veg 5 = $50).
  Like Combo plans they can carry a **plan discount %** (off the weekly price) and an optional **offer name** (e.g. "Diwali
  offer") - 0% = no offer. Customers see the old price struck through and the offer; the bill shows it as Plan discount.
  Migration `017_fixed_plan_discount` adds `sub_plan.offer_label` and, once, sets the old unused 25% stored on Veg / Non-Veg
  plans to 0 so no discount starts by itself.
  The customer picks any dishes of that kind; the price does not change with the dishes. A Veg / Non-Veg plan without a weekly
  price is hidden from customers.
- **Combo plans** = sum of the chosen dishes at regular price less a discount: the dish's discount in that plan if set, else the
  dish's own discount, else the plan's discount (**Combo default discount** at the top of Dish prices sets it for all Combo plans).
- **Shop setup → Dish prices** lists every product from Product Master: switch **Online** on, set the diet, the **regular price**
  (used by Combo plans; every dish on a published menu needs one), an optional **own discount** (Combo), and **Costly**.
  Changes save as you go. *Import prices from Excel* is optional.
- **Costly dishes**: each plan (all types) sets how many may be chosen per week (e.g. 2 of 5); customers see them as "Premium".
  The customer cannot add more and the server refuses it too. Chef's picks respect the plan type and the limit.
- **The bill shows each discount on its own line**: Meals at regular price, Plan discount, Discount code, Meals after
  discounts, Delivery, GST, QST, Total and "You save" - at checkout, in My account (Upcoming and Orders & deliveries).
  `sub_order.regular_amount` keeps the regular price; the plan discount = regular_amount - subtotal.
- **Discount codes**: the customer enters a code at checkout (`POST /shop/promo/check` previews it, `/shop/start` takes
  `promo_code`) or in My account → Upcoming for a week not paid yet (`POST /shop/promo` {delivery_date, code}; empty code
  removes it). The code comes off the meals after the plan discount, before delivery and tax; it stays on the week when
  meals change and at cutoff. Saved on the order as `promo_code` / `promo_discount`.
- **Top-ups** (migration `020_meal_topups`): extra dishes the customer adds to the week from the **"Top up your order"**
  strip (cart / checkout / My account, English or French), at the dish's **normal online price** - no plan discount, no
  discount code. A dish is offered when it is ticked **Eligible for Top-up** (Meals admin → **Top-ups**, or the switch in
  Dish prices), switched Online, priced, **on that week's menu**, and today is within its optional Show from / Show until
  dates (no dates = until switched off). Dishes already in the order are not offered. Saved as order lines with
  `added_via = 'TOPUP'` (price kept from when added) and `sub_order.topup_amount`; total = meals - code + top-ups +
  delivery + tax. Top-ups can change until the week is paid; switching a dish off does not remove it from orders already
  made. Every change on the Top-ups screen is logged (`sub_topup_log`, with the staff name). Orders shows **Via top-up
  (units)** and **Top-up revenue** and the Sales by dish table; the kitchen list marks top-up lines. Until migration 020
  has run, the app works as before with top-ups off. Staff guide: *Weekly Meals - Rotating Top-ups - Staff Guide.pdf*.
- Delivery, GST and QST are added. Unpaid weeks are re-priced at cutoff with the current prices. A paid Combo week can only be
  changed to an equal or lower total (Veg / Non-Veg weeks can always be changed - same price).

## Staff home
Roles with Online orders / Shop setup / Subscribers see tiles on the Admin / Ops (and Branch) home, refreshed every 2 minutes:
*Online menu* (next week published? red when not published within 3 days of its cutoff), *Online orders* (orders and meals for
the open week; red when a cutoff is due or payments failed, amber when a week waits to go to the kitchen or be marked delivered)
and *Online shop setup* (plans without a weekly price, online dishes without price / diet). API: `GET /sub/summary/:org`.

## Weekly cycle
1. Staff publish the menu for a delivery date (cutoff defaults to 3 days before, 23:59).
2. Customers pick meals until the cutoff; new customers pay at checkout (card saved).
3. **Run cutoff** (or automatic with `SUB_AUTO_CUTOFF=Y`): active subscribers who did not pick get chef's picks (veg preference respected), saved cards are charged, the week locks.
4. **Send to kitchen**: paid meals are totalled per dish into one indent per producing kitchen, raised by the hub branch; it then follows the normal indent flow (accept, finalize, batches, dispatch, receipt).
5. Packing slips / route sheet → deliver → mark delivered.

## Payments
- `STRIPE_SECRET_KEY` empty → **test mode** (no card charged; clearly labelled on every payment screen).
- With Stripe: Checkout for the first order (card saved for off-session renewals), PaymentIntents at each cutoff, card update via Checkout setup mode, webhook `/v1/shop/stripe/webhook` (`checkout.session.completed`).
- Refunds: from the Stripe dashboard (cancelling an order in the app does not refund).

## E-mails
Same SMTP set-up as reservations (`common/mailer.js`; `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` in `.env`) -
nothing extra to configure. Without `SMTP_HOST` each e-mail is only written to the server log. Sent by `lib/modules/sub_mail.js`
after the change is saved; a failed e-mail never stops an order.

| E-mail | To | When |
|---|---|---|
| Welcome | customer | account created |
| Order confirmed (meals + bill with discount lines) | customer; **restaurant too for a customer's first paid week** ("New meals subscriber") | checkout paid, charged at cutoff, retry / marked paid |
| Payment did not go through (link to update the card) | customer | card declined at cutoff |
| Plan cancelled | customer + restaurant | customer cancels |

Restaurant copies go to Shop setup → Settings **Support e-mail** (also shown to customers as the reply-to address); if empty,
the reservations notification e-mail.

## Database
Migration `009_subscriptions` (in `migrations/run.js`): `sub_settings`, `sub_plan`, `sub_zone`, `sub_menu_week`, `sub_menu_item`, `sub_customer`, `sub_subscription`, `sub_order`, `sub_order_item`, `sub_payment`, plus `product_master.sub_description / sub_diet / sub_allergens / sub_image_url`. Migration `013_meal_pricing`: `sub_plan.plan_type / discount_pct / max_costly`, `product_master.sub_price / sub_kind / sub_costly`, `sub_order_item.unit_price`, `sub_plan_discount` (per-dish discount per plan). Migration `014_dish_discount`: `product_master.sub_discount_pct` (a dish's own discount). Migration `016_meal_promos`: `sub_promo` (discount codes), `sub_order.regular_amount / promo_code / promo_discount`, screen SUB_KITCHEN for the Kitchen and Operations roles. Migration `020_meal_topups` (`migrations/020_meal_topups.js`): `product_master.sub_topup / sub_topup_from / sub_topup_until / sub_size / sub_size_fr / sub_name_fr`, `sub_order.topup_amount`, `sub_order_item.added_via` (joins the primary key), `sub_topup_log`.

## Not yet included
Forgot-password (staff can set a temporary password under Subscribers), one-time (non-subscription) orders, photo upload (photo is a link).
