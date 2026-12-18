'use strict';

const { normalizeKey, applyStamps, makeOrderId, formatCustomerRow, formatSaleRow } = require('./helpers');
const { pool, ensureCustomer } = require('./db');

async function executeCompleteSale({
  customerName = '',
  items = [],
  paymentMethod = 'Cash',
  redeemWaffle = false,
  redeemDrink = false,
  preOrderId = null,
  sourceOverride = null,
  cashier = 'Admin',
  createdAtOverride = null
}) {
  const cleanName = String(customerName || '').trim();
  let key = normalizeKey(cleanName);
  let hasAccount = Boolean(key);

  if ((!Array.isArray(items) || items.length === 0) && !redeemWaffle && !redeemDrink) {
    const err = new Error('Add at least one item or voucher to complete the order.');
    err.status = 400;
    throw err;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (preOrderId) {
      const [poRows] = await conn.query('SELECT id, customer_key, status FROM preorders WHERE id = ? FOR UPDATE', [preOrderId]);
      if (poRows.length === 0 || ['completed', 'cancelled'].includes(poRows[0].status)) {
        const err = new Error('This pre-order has already been completed or cancelled.');
        err.status = 409;
        throw err;
      }
      if (poRows[0].customer_key) {
        key = poRows[0].customer_key;
        hasAccount = true;
      }
    }

    const [menuRows] = await conn.query('SELECT * FROM menu_items WHERE is_active = 1');
    const menuMap = Object.fromEntries(menuRows.map((m) => [m.id, m]));

    let subtotal = 0;
    let drinkCount = 0;
    let foodCount = 0;
    const normalizedItems = [];

    for (const it of items) {
      const m = menuMap[it.id];
      const qty = Math.max(0, Math.min(99, Math.floor(Number(it.qty) || 0)));
      if (!m || qty <= 0) continue;
      const price = Number(m.price);
      const earns = Boolean(m.earns_stamp);
      subtotal += price * qty;
      if (earns) drinkCount += qty;
      else foodCount += qty;
      normalizedItems.push({ id: m.id, name: m.name, category: m.category, price, qty, earnsStamp: earns });
    }

    if (normalizedItems.length === 0 && !redeemWaffle && !redeemDrink) {
      const err = new Error('No valid menu items in order.');
      err.status = 400;
      throw err;
    }

    let stampsAdded = 0;
    let wafflesEarned = 0;
    let drinksEarned = 0;
    const vouchersRedeemed = [];
    let cardUpdate = 'Walk-in (no stamps)';
    let finalCustomerName = 'Walk-in Guest';
    let updatedCustomer = null;

    if (hasAccount) {
      const rec = await ensureCustomer(conn, cleanName, key);
      finalCustomerName = rec.display_name;

      let curStamps = Number(rec.stamps) || 0;
      let curCardNum = Number(rec.card_number) || 1;
      let curWaffleClaimed = Boolean(rec.waffle_claimed);
      let curWaffles = Number(rec.free_waffles) || 0;
      let curDrinks = Number(rec.free_drinks) || 0;

      if (redeemWaffle && curWaffles > 0 && !curWaffleClaimed) {
        curWaffles = 0;
        curWaffleClaimed = true;
        vouchersRedeemed.push('Free Waffle');
        normalizedItems.push({ id: 'voucher-waffle', name: 'Free Waffle (Voucher)', category: 'Voucher', price: 0, qty: 1, earnsStamp: false });
      }
      if (redeemDrink && curDrinks > 0) {
        // Redeeming 10th-stamp Free Drink resets the card and clears any unclaimed reward
        vouchersRedeemed.push('Free Drink');
        normalizedItems.push({ id: 'voucher-drink', name: 'Free Drink (Voucher)', category: 'Voucher', price: 0, qty: 1, earnsStamp: false });
        curStamps = 0;
        curWaffles = 0;
        curDrinks = 0;
        curWaffleClaimed = false;
        curCardNum += 1;
      }

      if (drinkCount > 0) {
        const res = applyStamps(curStamps, drinkCount);
        stampsAdded = drinkCount;
        wafflesEarned = res.wafflesEarned;
        drinksEarned = res.drinksEarned;
        if (res.didReset) {
          // Card rolled past 10 into a fresh card: expire any unclaimed rewards from the old card
          curCardNum += 1;
          curWaffles = 0;
          curDrinks = 0;
          curWaffleClaimed = false;
        }
        curStamps = res.stamps;
        if (wafflesEarned > 0 && !curWaffleClaimed) curWaffles = 1;
        if (drinksEarned > 0) curDrinks = 1;
      }

      await conn.query(
        `UPDATE customers
         SET stamps = ?, card_number = ?, waffle_claimed = ?, free_waffles = ?, free_drinks = ?,
             lifetime_drinks = lifetime_drinks + ?,
             total_spent = total_spent + ?,
             order_count = order_count + 1
         WHERE customer_key = ?`,
        [curStamps, curCardNum, curWaffleClaimed ? 1 : 0, curWaffles, curDrinks, drinkCount, subtotal, key]
      );

      const summary = normalizedItems.map((i) => `${i.qty}x ${i.name}`).join(', ');
      await conn.query(
        `INSERT INTO customer_history (customer_key, entry_type, label, qty, total, created_by${createdAtOverride ? ', created_at' : ''})
         VALUES (?, 'purchase', ?, ?, ?, ?${createdAtOverride ? ', ?' : ''})`,
        createdAtOverride
          ? [key, summary, stampsAdded, subtotal, cashier, createdAtOverride]
          : [key, summary, stampsAdded, subtotal, cashier]
      );

      const [fresh] = await conn.query('SELECT * FROM customers WHERE customer_key = ?', [key]);
      updatedCustomer = formatCustomerRow(fresh[0]);

      const notes = [];
      if (stampsAdded > 0) notes.push(`+${stampsAdded} (${curStamps}/10)`);
      else notes.push('0 stamps (no drinks)');
      if (wafflesEarned > 0) notes.push(`+${wafflesEarned} Waffle`);
      if (drinksEarned > 0) notes.push(`+${drinksEarned} Free Drink`);
      if (vouchersRedeemed.length) notes.push(`Used ${vouchersRedeemed.join(', ')}`);
      cardUpdate = notes.join(' · ');
    }

    const source = sourceOverride || (preOrderId ? 'preorder' : 'pos');
    const salePrefix = source === 'preorder' ? 'PO' : source === 'voucher' ? 'VO' : 'POS';
    const saleId = makeOrderId(salePrefix);
    const payMethod = subtotal === 0 && vouchersRedeemed.length ? 'Voucher' : paymentMethod;

    await conn.query(
      `INSERT INTO sales (
        id, source, preorder_id, customer_key, customer_name, items_json,
        drink_count, food_count, subtotal, total, payment_method,
        stamps_added, waffles_earned, drinks_earned, vouchers_redeemed_json,
        card_update, cashier${createdAtOverride ? ', created_at' : ''}
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${createdAtOverride ? ', ?' : ''})`,
      createdAtOverride
        ? [
            saleId, source, preOrderId || null, hasAccount ? key : null, finalCustomerName,
            JSON.stringify(normalizedItems), drinkCount, foodCount, subtotal, subtotal, payMethod,
            stampsAdded, wafflesEarned, drinksEarned, JSON.stringify(vouchersRedeemed),
            cardUpdate, cashier, createdAtOverride
          ]
        : [
            saleId, source, preOrderId || null, hasAccount ? key : null, finalCustomerName,
            JSON.stringify(normalizedItems), drinkCount, foodCount, subtotal, subtotal, payMethod,
            stampsAdded, wafflesEarned, drinksEarned, JSON.stringify(vouchersRedeemed),
            cardUpdate, cashier
          ]
    );

    for (const it of normalizedItems) {
      await conn.query(
        `INSERT INTO sale_items (sale_id, item_id, item_name, category, qty, unit_price, line_total, earns_stamp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [saleId, it.id, it.name, it.category, it.qty, it.price, it.price * it.qty, it.earnsStamp ? 1 : 0]
      );
    }

    if (preOrderId) {
      await conn.query("UPDATE preorders SET status = 'completed', payment_status = 'paid' WHERE id = ?", [preOrderId]);
    }

    const [saleRows] = await conn.query('SELECT * FROM sales WHERE id = ?', [saleId]);
    await conn.commit();
    return { sale: formatSaleRow(saleRows[0]), customer: updatedCustomer };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = { executeCompleteSale };
