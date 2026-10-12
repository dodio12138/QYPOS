import { normalizeMenuDiscountCampaign } from "../services/menu-discounts.js";

export default function register({ app, pool, requirePermission, auditLog, emit }) {
  async function campaignWithItems(id) {
    const result = await pool.query(
      `SELECT c.*, COALESCE(array_agg(ci.item_id ORDER BY ci.item_id)
        FILTER (WHERE ci.item_id IS NOT NULL), ARRAY[]::uuid[]) AS item_ids
       FROM menu_discount_campaigns c
       LEFT JOIN menu_discount_campaign_items ci ON ci.campaign_id = c.id
       WHERE c.id = $1
       GROUP BY c.id`,
      [id]
    );
    return result.rows[0] ?? null;
  }

  async function assertItems(client, itemIds) {
    const found = await client.query("SELECT id FROM menu_items WHERE id = ANY($1::uuid[])", [itemIds]);
    if (found.rows.length !== itemIds.length) {
      const error = new Error("One or more menu items do not exist");
      error.statusCode = 400;
      throw error;
    }
  }

  app.get("/menu/discount-campaigns", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_menu")) return;
    const result = await pool.query(
      `SELECT c.*, COALESCE(array_agg(ci.item_id ORDER BY ci.item_id)
        FILTER (WHERE ci.item_id IS NOT NULL), ARRAY[]::uuid[]) AS item_ids
       FROM menu_discount_campaigns c
       LEFT JOIN menu_discount_campaign_items ci ON ci.campaign_id = c.id
       GROUP BY c.id ORDER BY c.created_at DESC`
    );
    return result.rows;
  });

  app.post("/menu/discount-campaigns", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_menu")) return;
    let value;
    try { value = normalizeMenuDiscountCampaign(request.body ?? {}); }
    catch (error) { reply.code(400); return { error: error.message }; }

    const client = await pool.connect();
    let id;
    try {
      await client.query("BEGIN");
      await assertItems(client, value.item_ids);
      const created = await client.query(
        `INSERT INTO menu_discount_campaigns (name_i18n, discount_rate, starts_at, ends_at, enabled)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [value.name_i18n, value.discount_rate, value.starts_at, value.ends_at, value.enabled]
      );
      id = created.rows[0].id;
      for (const itemId of value.item_ids) {
        await client.query("INSERT INTO menu_discount_campaign_items (campaign_id, item_id) VALUES ($1, $2)", [id, itemId]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      reply.code(error.statusCode || 500);
      return { error: error.message };
    } finally {
      client.release();
    }
    await auditLog(request, "menu.discount_campaign.create", "menu_discount_campaign", id, value);
    emit("menu.discount_campaign.updated", { id });
    reply.code(201);
    return campaignWithItems(id);
  });

  app.patch("/menu/discount-campaigns/:id", async (request, reply) => {
    if (!await requirePermission(request, reply, "manage_menu")) return;
    const current = await campaignWithItems(request.params.id);
    if (!current) { reply.code(404); return { error: "Discount campaign not found" }; }
    let value;
    try { value = normalizeMenuDiscountCampaign(request.body ?? {}, current); }
    catch (error) { reply.code(400); return { error: error.message }; }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assertItems(client, value.item_ids);
      await client.query(
        `UPDATE menu_discount_campaigns
         SET name_i18n = $2, discount_rate = $3, starts_at = $4, ends_at = $5,
             enabled = $6, updated_at = now()
         WHERE id = $1`,
        [current.id, value.name_i18n, value.discount_rate, value.starts_at, value.ends_at, value.enabled]
      );
      await client.query("DELETE FROM menu_discount_campaign_items WHERE campaign_id = $1", [current.id]);
      for (const itemId of value.item_ids) {
        await client.query("INSERT INTO menu_discount_campaign_items (campaign_id, item_id) VALUES ($1, $2)", [current.id, itemId]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      reply.code(error.statusCode || 500);
      return { error: error.message };
    } finally {
      client.release();
    }
    await auditLog(request, "menu.discount_campaign.update", "menu_discount_campaign", current.id, value);
    emit("menu.discount_campaign.updated", { id: current.id });
    return campaignWithItems(current.id);
  });
}
