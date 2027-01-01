import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

interface OrderWebhookPayload {
  id: number;
  name?: string;
  admin_graphql_api_id?: string;
  email?: string | null;
  note?: string | null;
  customer?: {
    id?: number;
    email?: string | null;
  } | null;
}

interface OrdersHistoryResponse {
  data?: {
    orders: {
      edges: Array<{
        node: {
          id: string;
          name: string;
          displayFinancialStatus: string | null;
          totalRefundedSet: {
            shopMoney: {
              amount: string;
              currencyCode: string;
            };
          };
        };
      }>;
    };
  };
}

const CUSTOMER_ORDERS_QUERY = `#graphql
  query GetCustomerRefundHistory($query: String!) {
    orders(first: 50, query: $query, sortKey: CREATED_AT, reverse: true) {
      edges {
        node {
          id
          name
          displayFinancialStatus
          totalRefundedSet {
            shopMoney {
              amount
              currencyCode
            }
          }
        }
      }
    }
  }
`;

const ADD_TAGS_MUTATION = `#graphql
  mutation AddSerialRefunderTag($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      node {
        id
        ... on Order {
          name
          tags
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const UPDATE_ORDER_NOTE_MUTATION = `#graphql
  mutation UpdateOrderNote($input: OrderInput!) {
    orderUpdate(input: $input) {
      order {
        id
        note
      }
      userErrors {
        field
        message
      }
    }
  }
`;
export const loader = () => {
  return new Response("Method Not Allowed", { status: 405 });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log("[ReturnGuard] Webhook hit!");
  try {
    const { admin, shop, topic, payload } = await authenticate.webhook(request);
    console.log("[ReturnGuard] Authenticated:", { shop, topic, hasAdmin: Boolean(admin) });

    if (topic !== "ORDERS_CREATE" || !admin) {
      return new Response("Skipped", { status: 200 });
    }

    const saved = await prisma.shopSettings.findUnique({ where: { shop } });
    const enabled = saved?.enabled ?? true;
    if (!enabled) {
      console.log("[ReturnGuard] Disabled for shop:", shop);
      return new Response("ReturnGuard disabled for this shop", { status: 200 });
    }

    const refundThreshold = saved?.refundThreshold ?? 2;
    const lookbackDays = saved?.lookbackDays ?? 180;
    const tagName = saved?.tagName ?? "SERIAL-REFUNDER";
    const addNote = saved?.addNote ?? true;

    const order = payload as OrderWebhookPayload;
    const orderGid =
      order.admin_graphql_api_id ?? `gid://shopify/Order/${order.id}`;
    const orderName = order.name ?? `#${order.id}`;
    const customerEmail = order.customer?.email ?? order.email;

    const existing = await prisma.flaggedOrder.findUnique({
      where: { shop_orderGid: { shop, orderGid } },
    });
    if (existing) {
      console.log("[ReturnGuard] Already flagged, skipping duplicate:", orderName);
      return new Response("Already flagged", { status: 200 });
    }

    console.log("[ReturnGuard] Checking order:", { orderName, customerEmail, refundThreshold, lookbackDays });

    if (!customerEmail) {
      console.log("[ReturnGuard] Skipped: no customer email on order", orderName);
      return new Response("No customer email on order", { status: 200 });
    }

    const sinceDate = new Date();
    sinceDate.setDate(sinceDate.getDate() - lookbackDays);
    const sinceIso = sinceDate.toISOString();

    const searchQuery = `email:${customerEmail} created_at:>='${sinceIso}'`;
    const historyRes = await admin.graphql(CUSTOMER_ORDERS_QUERY, {
      variables: { query: searchQuery },
    });
    const historyJson = (await historyRes.json()) as OrdersHistoryResponse;

    const orders = historyJson.data?.orders.edges.map((e) => e.node) ?? [];
    const priorOrders = orders.filter((o) => o.id !== orderGid);

    const refundedOrders = priorOrders.filter((o) => {
      const status = o.displayFinancialStatus;
      return status === "REFUNDED" || status === "PARTIALLY_REFUNDED";
    });

    console.log("[ReturnGuard] History result:", {
      totalFound: orders.length,
      priorOrders: priorOrders.length,
      refundedCount: refundedOrders.length,
      statuses: priorOrders.map((o) => `${o.name}:${o.displayFinancialStatus}`),
    });

    if (refundedOrders.length < refundThreshold) {
      console.log("[ReturnGuard] Below threshold, not flagging.");
      return new Response("Order below refund threshold", { status: 200 });
    }

    const currencyCode =
      refundedOrders[0]?.totalRefundedSet.shopMoney.currencyCode ?? "GBP";
    const totalRefunded = refundedOrders.reduce((sum, o) => {
      return sum + Number.parseFloat(o.totalRefundedSet.shopMoney.amount || "0");
    }, 0);

    const tagRes = await admin.graphql(ADD_TAGS_MUTATION, {
      variables: { id: orderGid, tags: [tagName] },
    });
    const tagJson = await tagRes.json();
    if (tagJson.data?.tagsAdd?.userErrors?.length) {
      console.error(`[${shop}] tagsAdd errors:`, tagJson.data.tagsAdd.userErrors);
    } else {
      console.log("[ReturnGuard] Tag applied:", tagName);
    }

    if (addNote) {
      const flagNote = `[ReturnGuard] ${refundedOrders.length} of last ${priorOrders.length} orders refunded in the past ${lookbackDays} days (total refunded: ${totalRefunded.toFixed(2)} ${currencyCode}).`;
      const existingNote = order.note?.trim();
      const updatedNote = existingNote ? `${existingNote}\n\n${flagNote}` : flagNote;

      const noteRes = await admin.graphql(UPDATE_ORDER_NOTE_MUTATION, {
        variables: { input: { id: orderGid, note: updatedNote } },
      });
      const noteJson = await noteRes.json();
      if (noteJson.data?.orderUpdate?.userErrors?.length) {
        console.error(
          `[${shop}] orderUpdate errors:`,
          noteJson.data.orderUpdate.userErrors
        );
      }
    }

    await prisma.flaggedOrder.upsert({
      where: { shop_orderGid: { shop, orderGid } },
      update: {},
      create: {
        shop,
        orderGid,
        orderName,
        customerEmail,
        refundCount: refundedOrders.length,
        totalOrders: priorOrders.length,
        totalRefunded: totalRefunded.toFixed(2),
        currencyCode,
        tagApplied: tagName,
      },
    });
    console.log("[ReturnGuard] Saved to FlaggedOrder (idempotent):", orderName);

    return new Response("Order flagged", { status: 200 });
  } catch (error) {
    if (error instanceof Response) throw error;
    console.error("[ReturnGuard] Webhook error:", error);
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
