/**
 * 021: Weekly Meals - a customer can have several plans (one subscription each).
 * Each plan gets its own order every week, so the order is unique per subscription and week
 * (it was one order per customer and week). Safe to run again.
 */
module.exports = async function mealMultiPlan(conn) {
  const done = [];
  // orders made before this always carry their subscription; fill any gap from the customer's latest subscription
  const [r] = await conn.query(
    `UPDATE sub_order o SET o.subscription_id = (SELECT ss.subscription_id FROM sub_subscription ss
        WHERE ss.org_id = o.org_id AND ss.customer_id = o.customer_id ORDER BY ss.created_date DESC LIMIT 1)
      WHERE o.subscription_id IS NULL`);
  if (r.affectedRows) done.push(`${r.affectedRows} order(s) linked to their plan`);
  const idx = async (name) => {
    const [rows] = await conn.query(
      `SELECT COUNT(*) AS n FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sub_order' AND INDEX_NAME = ?`, [name]);
    return Number(rows[0].n);
  };
  if (!(await idx('ux_sub_order_plan_week'))) {
    await conn.query('ALTER TABLE sub_order ADD UNIQUE KEY ux_sub_order_plan_week (org_id, subscription_id, delivery_date)');
    done.push('one order per plan and week');
  }
  if (!(await idx('ix_sub_order_cust_week'))) {
    await conn.query('ALTER TABLE sub_order ADD KEY ix_sub_order_cust_week (org_id, customer_id, delivery_date)');
    done.push('customer-week index');
  }
  if (await idx('ux_sub_order_week')) {
    await conn.query('ALTER TABLE sub_order DROP INDEX ux_sub_order_week');
    done.push('several plans per customer allowed');
  }
  console.log(`021_meal_multi_plan: ${done.length ? done.join(', ') : 'OK'}`);
};
