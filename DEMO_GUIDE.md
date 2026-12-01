# Demo Guide — Timpanogos Timber Co. ERP

Dr. Wright picks the scenario live, so learn **where each feature is** and **why it works the way it does**.
A big part of the grade is explaining ERP/MRP concepts, so each section has talking points.

## The 30-second story
Timpanogos Timber Co. makes hardwood cutting boards, serving boards, shelves, step stools, board butter and
gift kits in an **Orem workshop**, stocks a **Lindon warehouse**, and sells through a **Provo retail store**
(POS), **wholesale accounts** (sales orders) and an **online pickup portal**. A fourth location, **Quality
Hold**, quarantines defective returns. 32 items, 8 with bills of material (one multi-level: the gift set
contains a board and board butter that are themselves made in-house), 7 suppliers, 12 customers, and
~6½ months of history.

**Key idea to repeat:** *one database, one transaction.* A POS sale updates inventory, average cost,
revenue, sales tax, COGS and cash in one atomic database function, so every screen (and every other
logged-in user) sees the same numbers instantly. Nothing on any report is typed in.

## Suggested split (everyone presents at least one)
| Person | Features |
|---|---|
| 1 | Action Center (wow), POS with barcode scan, receipt, Sales Orders statuses |
| 2 | Returns & exchanges (quality hold), customer portal + available-to-promise, multi-user realtime |
| 3 | Inventory (locations, transfers, adjustments, cycle counts, backorders/ETA), labels, purchasing + scan-to-receive, supplier scorecard |
| 4 | Production orders + production/quality report, MRP |
| 5 | Replenishment (ROP / safety stock / EOQ / periodic review), Financials (P&L, valuation, turnover), Reports |

(Fewer people? Combine rows. Everyone should be able to do POS → Inventory → Financials.)

## Pre-demo checklist
- [ ] **Keep Supabase awake:** free projects pause after ~7 days with no use. Log in to the site every few days, and open Supabase the day before to confirm the project says *Healthy* (if *Paused*, click **Restore** — takes ~5 min).
- [ ] **Night before:** run `setup/00_reset.sql` then `setup/01_full_setup.sql` in the SQL Editor of the project whose address is `sfdzalibeqhfxvkqoosc` (NOT "DR WRIGHT PART 2"). This loads 6+ months of sales history (summer wedding and holiday bumps) ending yesterday — required by the assignment, and it's what makes ROP, EOQ, forecasts, turnover and the scorecard meaningful. Logins come back with the same password.
- [ ] After the reset, log in as manager and check: Financials → General ledger trial balance $0.00; Demand Forecast climbs into December; Replenishment shows ROP/EOQ for every item.
- [ ] Print `demo/barcode-labels.pdf` (or Barcode Labels → "1 of each" → Print) and stick a few on real objects (a board, a tin, a box). Bring the sheet.
- [ ] Test the phone camera scanner on the **deployed https** site, and the USB scanner if you have one.
- [ ] Two laptops: one logged in as `sales@…` (POS), one as `manager@…` (Action Center / Inventory), plus a phone as the customer `emily.carter@…`.
- [ ] **Rehearse realtime once on the live site:** sell an item on laptop A (POS) while laptop B has Inventory open — B's on-hand drops and a toast appears without refreshing.
- [ ] If Jarvis (your separate AI agent) is part of the demo, give it the `sales@…` login (or `manager@…` if it must change prices), never a Supabase secret key, and practise one task with it. Mention it on About / Tech Stack as a tool you used.
- [ ] Dress professionally. Close other tabs. Zoom browser to ~110% for the projector.

---

## Required capabilities — where & what to say

### 1. Point of Sale  (Sales → Point of Sale)
- Scan a label (or click a product) → multi-line cart → optional customer & **discount %** → Card/Cash → **receipt** (printable, has an order barcode).
- Say: completing the sale **relieves inventory at weighted-average cost** and posts **Revenue, Discounts, Sales Tax Payable, COGS, Inventory and Cash** (show Financials → General ledger: the newest entries are your sale).
- **Per-item discount:** click the % icon on a cart line (quick 10/15/20/25% or type any %). Item discounts and the whole-order discount both show on the receipt and post to *Sales Discounts*.
- **Pay at pickup:** "Pay at pickup (reserve for later)" turns the cart into a pickup order for a named customer — nothing is charged and no revenue posts until they collect it (then Fulfill → Record payment & close).
- Live proof: before/after on Inventory (the other laptop updates by itself) and Financials → P&L.
- The checkout button is disabled if a line exceeds stock at that location — you can't sell what you don't have.

- **Pickup checkout:** when the customer arrives, POS → **Pickups waiting** (or the order's **Customer is here — check out pickup** button) → adjust item / order discounts → **Card** or **Cash** → receipt. Inventory, revenue, COGS and payment all post in one step; prepaid orders just get **Hand over order**.
- **Customer portal payment:** customers choose *Pay at pickup* or *Pay now*. A prepayment is booked as **Customer Deposits** (a liability, not revenue — the goods haven't been delivered yet); at pickup the deposit is applied and the order closes automatically; cancelling refunds it. Good accounting-concept talking point (revenue recognition).

### 2. Inventory management  (Operations → Inventory)
- Matrix of **on-hand by item × location** (WKS, WH, STORE, QA). Click an item for barcode, per-location stock and full **transaction history** (every movement with user, cost, reason).
- **Transfer**, **Adjust** (reason code required: damage, shrinkage, sample, QA-scrap…), **Cycle count** (enter counted qty → system posts the variance). Adjustments hit the *Inventory Shrinkage & Adjustments* expense on the P&L.
- **Backorders:** an item is backordered when orders already due exceed on-hand. The **estimated available date** = earliest open PO expected date or production order due date; if none, today + lead time (for made items, + the longest lead time of any short component).
- "Scan to adjust/count/transfer" box at the top: pick the action, scan a label.

### 3. Barcodes
- Every item has a UPC-style barcode (Items & BOMs). Print labels from **Barcode Labels**.
- Scan works in POS, Inventory (adjust/count/transfer), PO receiving (each scan counts +1 on the matching line), sales/PO line editors, and Returns (scan the receipt).

### 4. Sales orders  (Sales → Sales Orders)
- New order: customer, ship-from location, requested date, lines (wholesale accounts get a 15% line discount).
- Statuses: **Placed** (demand is reserved; MRP and available-to-promise see it) → **Fulfilled** (shipped/picked up: inventory, revenue and COGS post; A/R is created) → **Closed** (payment received: Cash ↑, A/R ↓) or **Cancelled** (only before fulfillment).
- Short lines show "Backordered — est. available DATE". **Ship available, backorder rest** ships what's in stock now and automatically creates a linked backorder (new sales order) for the remainder — the two orders add up to the original total.

### 5. Returns & exchanges  (Sales → Returns)
- Find the sale by number or **scan the receipt barcode** → choose qty, **reason code**, **disposition**.
- **Restock** → back to the selling location; **Quality failure (QF-…)** → **Quality Hold** location (not available to sell) until inspected; then transfer back or scrap it with an adjustment (QA-SCRAP).
- Accounting: Dr *Sales Returns & Allowances* (contra-revenue) and *Sales Tax Payable*, Cr Cash; Dr Inventory / Cr COGS at the **original unit cost**. P&L shows Gross sales − Discounts − Returns = Net sales.
- **Exchange:** add replacement items → recorded as a linked new sale; screen shows what the customer owes or gets back.

### 6. Production orders  (Operations → Production)
- New order: item, quantity, location, due date — shows **BOM × quantity vs. on-hand** before you commit.
- **Start** = issue components (backflush per BOM) from inventory to **Work in Process**; records start time and rolled-up cost.
- **Complete** = good + scrapped must equal started; reworked is a subset of good; a **quality reason code** is required for scrap/rework. Good units go to inventory at cost per unit started; scrapped units' cost goes to *Production Scrap* expense. Records finish time.
- **Forecast & build plan tab:** forecasts demand for every product we make (including boards used inside gift sets), nets it against stock and work in progress, adds a safety buffer, rounds to batches, and checks the total against the workshop's typical weekly output (capacity). One click creates the production orders. Talking point: *make-to-stock* from the forecast vs. *make-to-order* from MRP.
- **Sort by product type:** Open orders and All orders have a *Product type* filter and *Group by product type*; every column header sorts.
- **Production & quality report** (date range): yield, first-pass yield, scrap rate & cost, on-time completion, average cycle time, throughput/day, avg unit cost, charts by item and by reason code, and the full order list.

### 7. Purchase orders & suppliers  (Supply chain)
- New PO → **Select multiple** to tick several items at once (or a whole group), set each quantity (defaults to the supplier's minimum order), then **Add**. Scanning and the dropdown still work too.
- **Create & send**: order date = today, **expected date = today + supplier's quoted lead time**.
- Open the PO → scan labels or type quantities → **Post receipt** (choose location). Partial receipts → *Partially Received*; complete → *Received*; **Pay supplier** in full → *Closed* (or close short). Receipt raises inventory, updates weighted-average cost, and creates **A/P due = receipt date + terms (Net 15/30/60)**.
- PO list shows expected vs. actual receipt, days late, and fill %.
- **Supplier scorecard** (one screen): on-time %, average actual vs. quoted lead time, fill rate, owed / overdue / next due date, overall score with **Keep / Watch / Replace**. Score = 40% on-time + 30% fill + 30% lead-time accuracy. All computed from PO history.

### 8. Replenishment / ordering rules  (Supply chain → Replenishment)
- From the last 180 days of transactions: **average daily usage d** (sales + production consumption − returns) and its **standard deviation σ**.
- **Safety stock = z·σ·√LT**, **ROP = d·LT + safety stock** (lead-time demand + buffer).
- **EOQ = √(2DS/H)** with **S** (ordering cost) and **H** (holding rate × unit cost) editable at the top. Click any row for the **EOQ cost curve** (ordering vs. holding vs. total) and a **demand forecast** chart.
- **Continuous review** tab: position (on hand + on order − allocated) ≤ ROP → order EOQ; order-by date shown.
- **Periodic review** tab: every R days, order up to d·(R+LT)+SS.
- "Create orders for selected" makes POs (grouped by supplier) and production orders.

### 9. MRP  (Operations → MRP)
- Gross requirements = **confirmed (Placed) sales orders** by requested week + components of planned builds.
- Netting: projected on hand = on hand + scheduled receipts (open POs, open production orders) − gross. Shortage = **net requirement** → **planned order receipt** (lot-for-lot, respecting min order qty).
- **Lead-time offset:** planned order release / **order-by date = need date − lead time**. Red = already past → expedite.
- **BOM explosion by level:** gift set (level 0) → maple board & board butter (level 1) → lumber, oil, wax, tins, labels (level 2). Expand any item to see the classic MRP grid and where its demand comes from.
- **Create selected POs & production orders** converts the plan into real documents in one click.
- Good live test: create a big sales order (e.g. 80 Walnut Coaster Sets due in 2 weeks), re-run MRP → new Build + Buy lines appear (cork discs have a 12-day lead time, so they'll likely say EXPEDITE).

### 10. Financial reporting  (Finance → Financials)
- **P&L** for any date range, with monthly chart. Revenue/COGS come from the general ledger that every transaction posts to.
- **Inventory valuation**: on-hand × weighted-average cost, by item, location and category.
- **Inventory turnover** = COGS ÷ average inventory (beginning and ending values are rebuilt from the inventory ledger), annualized, plus days of inventory.
- **General ledger** tab: trial balance sums to $0.00 — proof the books balance.
- **Price & cost history** tab: every change to a selling price, supplier (purchase) cost and weighted-average cost — old → new, % change, when, who, and why (a manager's reason, or *"Supplier cost on PO-3140"* when a receipt came in at a new cost). The chart shows price, purchase cost and average cost as step lines plus each production order's unit cost. Talking point: *"Walnut lumber went up 5.5% in July; average cost followed gradually, so we raised the board price to protect margin."* Live test: edit an item's price in Items & BOMs → it appears at the top of the log.

### 11. Reports  (Finance → Reports)
Sales by day/week/month with gross profit, top sellers, low stock with suggested qty & order-by, inventory by location, supplier lead time actual vs. quoted. All exportable to CSV.

### 12. Customer portal & multi-user
- Log in as `emily.carter@example.com` (phone works well): catalog with **stock by location**, **available-to-promise** (stock minus what's already promised to other orders), and a **"ready by" date** when it isn't available. Place a pickup order → it appears instantly in staff Sales Orders, MRP and the Action Center; the customer sees status changes under *My orders*.
- **Realtime:** the header says "Live — synced with all users". A sale on laptop A updates laptop B's inventory without refreshing, and B gets a toast ("Jordan Lee: POS sale POS-…"). Every action records the user's name (transaction history, activity feed).

## Demand forecasting  (Supply chain → Demand Forecast)
- Forecasts every item 4–12 weeks out from 26 weeks of real transactions with four methods: **moving average**, **exponential smoothing (α)**, **trend/Holt (α, β)** and **seasonal**.
- **Seasonality:** the history has a **summer wedding bump (Jun–Aug)** and **holiday spending (Oct–Jan, peak December)**, and purchases rise ahead of each. The **Seasonal calendar** (bottom of the page; managers can edit it) holds a monthly index — 1.00 = normal, 1.70 = December. The seasonal method removes the calendar from history, smooths the underlying level, then applies the calendar to future weeks, so the forecast climbs into December. The production build plan uses the same model. Say: *"A plain average looks backward; it would under-build for Christmas."*
- Each method is **back-tested** on the last 8 weeks; *Auto* picks the most accurate per item and shows accuracy (100% − MAPE), MAD and bias. The chart shows actuals, back-test forecasts, the forecast and an 80% range.
- **Stockout risk:** days of cover = on hand ÷ forecast daily demand; shorter than lead time → "Order now".
- Live test: drag the α slider or switch methods and the forecasts and accuracy recalculate. Say: *"Forecasting drives independent demand; MRP turns it into dependent demand for components."*

## Ask Timber assistant (button bottom-right)
- **Quick answers (free, rule-based):** preset manager questions answered instantly from live data with fixed rules; reorder and MRP answers come with an **Approve & create** card.
- **Ask AI (Claude Opus 5.5):** any question in plain English. Claude calls read-only tools (inventory, MRP, suppliers, P&L, cash, sales, production) and can only *propose* orders — a person approves. Good demo prompts: *"Plan purchasing and production for all confirmed orders"*, *"Why is the gift set backordered?"*, *"Can we afford what MRP suggests?"*
- Talking point — **rules vs. AI**: quick answers are predictable and free but only cover known questions; the AI reasons across modules for new questions, costs a few cents, and is kept safe by read-only tools + human approval (the same "human in the loop" control real ERPs use).

## Live-demo moves (any scenario Dr. Wright gives)
- **After any transaction, prove it:** every sale, receipt, return and production completion shows a confirmation with the record ID and links. Open **Financials → Financial Activity**, type the record ID (POS-…, PO-…, RMA-…, MO-…), click the row → debits/credits + a link back to the record. Say what changed: Revenue, COGS, Inventory, Cash, Receivables, Payables.
- **"Where does this P&L number come from?"** Profit & Loss → click the underlined amount → Financial Activity filtered to that account and dates, with **✓ reconciles** to the P&L.
- **Exchange:** the preview shows original paid, tax reversed, replacement total and **Customer owes / receives / Even exchange** — the same database calculation posts it, so the receipt matches to the cent. Quality-failure reasons default to Quality Hold (not sellable).
- **MRP:** each planned order has **Why?** — the sales order or planned build that drove it, parent qty × BOM qty per unit, gross need, on hand, incoming supply, shortage, order qty and order-by date. Late POs show as *Late coverage*; past order-by dates say *Expedite*. Change a confirmed sales order and re-run MRP to show it recalculate.
- **Supplier:** Suppliers → *Full scorecard & bills* — contact, terms, on-time "X of Y POs", fill "received ÷ ordered", balance, next due, rating, and the POs and bills behind every number. PO pages show a Sent → Received → Paid timeline and per-line remaining / short-closed quantities.
- **Inventory:** On hand (excludes Quality Hold), Allocated, Available to sell, On order, Quality Hold. Transfer / Cycle count / Adjust forms preview before → after and the $ impact; after saving, the item's history opens on the new record with its reason code. Backordered items say whether the date comes from an open PO/production order or is a lead-time estimate.
- **Replenishment:** change ordering cost or holding cost → Save → a green box lists every ROP/EOQ that changed (before → after).
- **AI Assistants page:** Timbrina Carpenter (in-app, rule-based morning briefing with links to act) and JARVIS (voice agent; its ERP activity listed by login).

## Newer features (quick reference)
- **What to Order clears as you order:** create a PO or production orders from the page and those items drop off; they're listed under *Already ordered from this page* with their arrival date. If you build products, MRP checks their parts — any that are short appear next (dependent demand, live).
- **Returns — find any receipt:** filter every past receipt by item name, customer, phone/e-mail, order date and pickup/fulfilment date. Scanning (or typing) a receipt number opens that receipt's return page straight away.
- **No receipt → store credit:** Returns → *No receipt → store credit*. Items go back to stock (or Quality Hold); the customer gets a store-credit code (SC-…) for today's price. Books: Sales Returns & Allowances ▲, **Store Credit Liability** ▲ (we owe them goods, not cash), Inventory ▲, COGS ▼. At the POS, enter/scan the code under the discount — the credit pays first, the rest by card or cash (liability ▼ instead of cash ▲). *Store credits issued* shows every code and balance.
- **Build plan → parts:** Production → Forecast & build plan → tap a product to drop down every child part (lumber, hardware, packaging, sub-assemblies) needed for the suggested build, with on hand, shortages, supplier and lead time.
- **Backordered items:** Inventory → click the *Backordered items* tile for every order line waiting on stock — customer, how long it's been on backorder, where it ships / is picked up, and the estimated available date.
- **No completing short orders:** customers can still place orders when stock is short, but staff can't fulfil, hand over a pickup or complete it until the stock is there (red banner explains what's missing; POS pickup list shows *Not ready*). Wholesale orders can be split to ship what's in stock — the rest stays open as a backorder.
- **Financials → Daily transactions:** pick a day; each business event (sale, receipt, return, payment, production, payroll…) shows ▲/▼ on Cash, A/R, Inventory, WIP, Sales Tax Payable, Owner's Equity, Sales Revenue, Sales Discounts, Returns & Allowances, COGS, Shrinkage and Wages, with the day's net change. Click a tile to see only transactions that touch that account. Great for "show me how a sale hits the books".
- **Back-up suppliers** (Suppliers & Scorecard → Back-up suppliers): Intermountain Hardwoods (3-day local lumber, +12%) and Salt Lake Box & Label (4-day packaging, +15%), each with why they're a back-up, quoted vs actual lead time, on-time %, which items they cover and how many days faster than the primary. *Times a back-up stepped in* lists every rescue — a late Summit PO, or a primary at capacity in the wedding/holiday rush. *Can a back-up help right now?* finds late primary POs and orders from the back-up in one click.
- **Supplies # SKUs:** click it on any supplier card for each SKU's price paid, typical order size, how often we order, and the supplier's real time to deliver vs quoted.
- **What to Order** (Supply chain → What to Order): one plain-English list of everything to buy or build, grouped by supplier, colour-coded **Order today / This week / Coming up**. It combines reorder points (stock running low) and MRP (parts for confirmed customer orders); one click creates the PO or production orders. Say: *"A manager doesn't need to read the ROP/EOQ table — this page tells them what to order today, from whom, and how much."*
- **Supplier picker on new POs:** each supplier shows a colour (green Keep / amber Watch / red Replace), its score and on-time %, quoted vs actual lead time, plus **Best rated** and **Fastest** tags; suppliers that already carry the items on the PO float to the top. Former suppliers are hidden.
- **Former suppliers** (bottom of Suppliers & Scorecard): Rocky Mountain Timber Co. (dropped Jul — late, short-shipped lumber) and Great Basin Packaging (dropped Aug — missed dates before wedding season), with their scorecard at the time and the reason. Managers can **Drop supplier** (reason + replacement; their SKUs move to the new supplier) or **Reinstate**. Talking point: the scorecard isn't just a report — it drives a decision, and the decision is recorded.
- **Supplier per SKU:** Inventory and Items show each SKU's supplier and lead time; What to Order groups by it.
- **Subscriptions (Subscribe & save):** customers tick *Subscribe & save 10%* in the portal; every monthly repeat order gets the **subscriber discount** (Settings → Subscriber discount %, editable — change it live). Staff can also set one up: Sales Orders → Subscriptions → New subscription.
- **Pickup times:** portal, POS "Pay at pickup" and staff sales orders take a pickup time (9 AM–6 PM, 30-minute slots); shown on the order, the pickup list, receipts and My orders. Staff can change it on the order.
- **Digital receipts:** the receipt window has **Email** and **Text** — the e-mail/phone is saved on the sale and your device's mail/messages app opens with the receipt (order number included).
- **Returns lookup:** search by receipt number, customer name, phone or e-mail (or scan), or pick from the recent-sales list.
- **Split return reasons:** on one line, return e.g. *9 × Unwanted gift → Restock* and *1 × Damaged → Quality Hold* in the same RMA (**+ Split**). Each part reverses its own revenue/COGS; damaged units never go back on the sellable shelf.
- **Manager POS discounts:** item-level (% icon on each line) and whole-order discounts work for every login, including the manager.
- **Action Center → Completed today:** every priority is remembered with the time it first appeared; when it's cleared (PO received, order fulfilled, reorder placed, bill paid…) it moves to *Completed today* with alerted time, completed time, how long it took, and who did it. Talking point: response time / accountability.
- **Inventory sorting:** click the **Total**, **On order**, **Avg cost** (also Value, ROP, location) headers to sort; click again to flip.
- **Customer repeat orders:** in the portal, tick *Repeat this order every month* — the order is re-created automatically one week before the same day each month (so MRP sees it in time). Customers pause/cancel/change the day under **Repeat orders**; staff see them under Sales Orders → **Repeat orders**.
- **Promo codes:** TUNGTUNG = 10% off, WRIGHTTHEGOAT = 90% off, CED = $25 off (Christmas gift). Case-insensitive; managed under Settings → Promo codes. Recorded on the order and posted as a sales discount.
- **MRP product structure:** "Product structure" card shows the multi-level BOM for any product and quantity (sub-assemblies expand, on hand vs short, supplier, lead time, cost, and **cumulative lead time**). Each planned build has **What's in it?**. Talking point: dependent demand flows parent → child.

## Wow factors
1. **Action Center** — an auto-prioritized to-do list built from live data across every module (backorders, late POs, items below ROP, bills due, quality holds, orders due), each clickable.
2. **One-click plan → execution** — MRP and replenishment suggestions become real POs (grouped by supplier) and production orders.
3. **Available-to-promise in the customer portal** — customers see honest "ready by" dates computed from POs, production and component lead times.
4. **EOQ cost curve + demand forecast** per item (Holt exponential smoothing) — makes the math visible to a business owner.
5. **Supplier Keep / Watch / Replace** scoring computed from actual delivery history.
6. **Barcode everywhere** incl. scan-to-receive with per-line counting and receipt-barcode returns.
7. **8-week cash-flow forecast** (Financials → Cash-flow forecast, and "Cash on hand" on the Action Center): projects the bank balance from store sales, invoices customers owe, confirmed orders, supplier bills due, open POs, payroll, rent and sales tax. Say: "MRP tells us what to buy; this tells us whether we can afford it." Live test: send a big PO → the projected balance drops.
8. **Realistic simulated history** (seasonality, closed Sundays, holidays, supplier personalities) — why ROP/EOQ values are believable.

## "Change an input and re-show it" — rehearse these
| Change | Where | What moves |
|---|---|---|
| Ordering cost $45 → $90 | Replenishment (manager) | Every EOQ × √2 (e.g. 310 → 438) |
| Service z 1.65 → 2.33 | Replenishment | Safety stock & ROP up |
| Supplier lead time 7 → 10 days | Suppliers → card → Edit | Its items' lead time, ROP, MRP order-by dates, new PO expected dates |
| Ring up a sale | POS | Inventory, P&L, turnover, Action Center, other users' screens |
| Edit a BOM qty | Items & BOMs → BOM | Rolled-up cost, MRP component requirements, next production order issue |
| Add a big sales order | Sales Orders | MRP planned orders, backorder ETA, customer portal availability |
| Receive a PO that's past its expected date (Action Center lists late POs) | Purchase order | That supplier's on-time %, avg lead time, score |
| Tax rate | Settings | New sales' tax |

## Likely questions (short answers)
- **Why is the GL inventory a few cents off Σ(qty × avg cost)?** Rounding of average cost to 4 decimals — it's within pennies, and the trial balance is exactly $0.
- **Independent vs. dependent demand?** Finished goods sold to customers = independent (forecast/ROP); components = dependent (calculated by MRP from the BOM).
- **Why weighted average?** Simple, smooths price changes, accepted under GAAP; every receipt recalculates it, every issue uses it.
- **Why can position be negative?** Position = on hand + on order − allocated; negative means confirmed orders exceed everything we have or have ordered.
- **Why lot-for-lot in MRP but EOQ in replenishment?** MRP plans exact dependent requirements for known orders; EOQ balances ordering vs. holding cost for steady independent demand. (Min order qty is still respected.)
- **What happens to quality returns?** Quarantined in Quality Hold (not sellable/available), then repaired (transfer back) or scrapped (adjustment with QA-SCRAP → expense).
- **Who did that?** Every transaction stores the user; see an item's transaction history or the live activity feed.
- **How was data generated?** A day-by-day simulation that calls the same functions the app uses, so the history is internally consistent (not random rows).

## Honest limitations (if asked)
Single currency/tax rate; costs are company-wide weighted average (not per location); MRP uses weekly buckets and lot-for-lot; placed orders can't be edited (cancel and re-enter, or ship available and backorder the rest).
