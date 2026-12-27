import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

const DEFAULTS = {
  enabled: true,
  refundThreshold: 2,
  lookbackDays: 180,
  tagName: "SERIAL-REFUNDER",
  addNote: true,
};

function getOrderAdminUrl(shop: string, orderGid: string) {
  const storeSlug = shop.replace(/\.myshopify\.com$/i, "");
  const numericId = orderGid.split("/").pop();
  return `https://admin.shopify.com/store/${storeSlug}/orders/${numericId}`;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const [settings, flaggedOrders] = await Promise.all([
    prisma.shopSettings.findUnique({ where: { shop: session.shop } }),
    prisma.flaggedOrder.findMany({
      where: { shop: session.shop },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
  ]);

  return {
    shop: session.shop,
    settings: settings ?? DEFAULTS,
    flaggedOrders,
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();

  const enabled = formData.get("enabled") === "on";
  const addNote = formData.get("addNote") === "on";
  const refundThreshold = Math.max(
    1,
    Number.parseInt(String(formData.get("refundThreshold") || "2"), 10) || 2
  );
  const lookbackDays = Math.max(
    1,
    Math.min(
      3650,
      Number.parseInt(String(formData.get("lookbackDays") || "180"), 10) || 180
    )
  );
  const rawTag = String(formData.get("tagName") || "").trim();
  const tagName = rawTag || DEFAULTS.tagName;

  await prisma.shopSettings.upsert({
    where: { shop: session.shop },
    update: { enabled, refundThreshold, lookbackDays, tagName, addNote },
    create: {
      shop: session.shop,
      enabled,
      refundThreshold,
      lookbackDays,
      tagName,
      addNote,
    },
  });

  return { ok: true, savedAt: new Date().toLocaleTimeString() };
};

export default function Index() {
  const { shop, settings, flaggedOrders } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";

  return (
    <div
      style={{
        padding: "24px",
        maxWidth: "860px",
        display: "grid",
        gap: "20px",
        fontFamily: "Inter, -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <h1 style={{ fontSize: "20px", fontWeight: 650, margin: 0, color: "#303030" }}>
        ReturnGuard
      </h1>

      <div
        style={{
          background: "#ffffff",
          border: "1px solid #e3e3e3",
          borderRadius: "12px",
          padding: "20px",
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
          maxWidth: "680px",
        }}
      >
        <h2 style={{ fontSize: "15px", fontWeight: 600, margin: "0 0 4px", color: "#303030" }}>
          Serial-refunder flagging rules
        </h2>
        <p style={{ margin: "0 0 18px", color: "#616161", fontSize: "13px" }}>
          Store: <strong>{shop}</strong>
        </p>

        <Form method="post" style={{ display: "grid", gap: "16px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", color: "#303030", cursor: "pointer" }}>
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={settings.enabled}
            />
            <strong>Enable automatic order flagging</strong>
          </label>

          <label style={{ display: "grid", gap: "6px", fontSize: "14px", color: "#303030" }}>
            <span><strong>Refund threshold</strong> (minimum prior refunded orders)</span>
            <input
              type="number"
              name="refundThreshold"
              min={1}
              max={100}
              defaultValue={settings.refundThreshold}
              style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid #c9cccf", fontSize: "14px" }}
            />
          </label>

          <label style={{ display: "grid", gap: "6px", fontSize: "14px", color: "#303030" }}>
            <span><strong>Lookback window</strong> (days)</span>
            <input
              type="number"
              name="lookbackDays"
              min={1}
              max={3650}
              defaultValue={settings.lookbackDays}
              style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid #c9cccf", fontSize: "14px" }}
            />
          </label>

          <label style={{ display: "grid", gap: "6px", fontSize: "14px", color: "#303030" }}>
            <span><strong>Order tag name</strong></span>
            <input
              type="text"
              name="tagName"
              defaultValue={settings.tagName}
              placeholder="SERIAL-REFUNDER"
              style={{ padding: "8px 10px", borderRadius: "8px", border: "1px solid #c9cccf", fontSize: "14px" }}
            />
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "14px", color: "#303030", cursor: "pointer" }}>
            <input
              type="checkbox"
              name="addNote"
              defaultChecked={settings.addNote}
            />
            <span>Add a summary note to flagged orders</span>
          </label>

          <div style={{ display: "flex", alignItems: "center", gap: "12px", paddingTop: "6px" }}>
            <button
              type="submit"
              disabled={isSaving}
              style={{
                padding: "9px 18px",
                borderRadius: "8px",
                border: "none",
                background: "#1a1a1a",
                color: "#fff",
                fontWeight: 600,
                fontSize: "14px",
                cursor: "pointer",
              }}
            >
              {isSaving ? "Saving..." : "Save settings"}
            </button>
            {actionData?.ok && (
              <span style={{ color: "#007a5c", fontSize: "14px", fontWeight: 500 }}>
                Saved at {actionData.savedAt}
              </span>
            )}
          </div>
        </Form>
      </div>

      <div
        style={{
          background: "#ffffff",
          border: "1px solid #e3e3e3",
          borderRadius: "12px",
          padding: "20px",
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
        }}
      >
        <h2 style={{ fontSize: "15px", fontWeight: 600, margin: "0 0 4px", color: "#303030" }}>
          Flagged Orders Log
        </h2>
        <p style={{ margin: "0 0 16px", color: "#616161", fontSize: "13px" }}>
          Most recent orders automatically flagged by ReturnGuard (up to 25).
        </p>

        {flaggedOrders.length === 0 ? (
          <p style={{ margin: 0, color: "#616161", fontSize: "14px" }}>
            No orders flagged yet. New orders that exceed your refund threshold will appear here.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", color: "#303030" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid #e3e3e3", textAlign: "left", color: "#616161" }}>
                  <th style={{ padding: "8px 10px 8px 0", fontWeight: 600 }}>Order</th>
                  <th style={{ padding: "8px 10px", fontWeight: 600 }}>Customer</th>
                  <th style={{ padding: "8px 10px", fontWeight: 600 }}>Refunds</th>
                  <th style={{ padding: "8px 10px", fontWeight: 600 }}>Total Refunded</th>
                  <th style={{ padding: "8px 10px", fontWeight: 600 }}>Tag</th>
                  <th style={{ padding: "8px 0 8px 10px", fontWeight: 600 }}>Flagged</th>
                </tr>
              </thead>
              <tbody>
                {flaggedOrders.map((item) => (
                  <tr key={item.id} style={{ borderBottom: "1px solid #f1f1f1" }}>
                    <td style={{ padding: "10px 10px 10px 0", fontWeight: 600 }}>
                      <a
                        href={getOrderAdminUrl(shop, item.orderGid)}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "#005bd3", textDecoration: "none" }}
                      >
                        {item.orderName}
                      </a>
                    </td>
                    <td style={{ padding: "10px" }}>{item.customerEmail}</td>
                    <td style={{ padding: "10px" }}>
                      {item.refundCount} of {item.totalOrders}
                    </td>
                    <td style={{ padding: "10px" }}>
                      {item.totalRefunded} {item.currencyCode}
                    </td>
                    <td style={{ padding: "10px" }}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "2px 8px",
                          borderRadius: "999px",
                          background: "#fef3f2",
                          color: "#b42318",
                          border: "1px solid #fecdca",
                          fontSize: "12px",
                          fontWeight: 500,
                        }}
                      >
                        {item.tagApplied}
                      </span>
                    </td>
                    <td style={{ padding: "10px 0 10px 10px", color: "#616161" }}>
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
