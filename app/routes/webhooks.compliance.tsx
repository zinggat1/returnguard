import type { ActionFunctionArgs } from "react-router";
import prisma from "../db.server";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, payload } = await authenticate.webhook(request);
  console.log(`[ReturnGuard] Compliance webhook: ${topic} for ${shop}`);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST": {
      const email = (payload as { customer?: { email?: string } }).customer?.email;
      if (email) {
        const records = await prisma.flaggedOrder.findMany({
          where: { shop, customerEmail: email },
        });
        console.log(
          `[ReturnGuard] Found ${records.length} flagged order record(s) for data request.`
        );
      }
      break;
    }

    case "CUSTOMERS_REDACT": {
      const email = (payload as { customer?: { email?: string } }).customer?.email;
      if (email) {
        await prisma.flaggedOrder.deleteMany({
          where: { shop, customerEmail: email },
        });
      }
      break;
    }

    case "SHOP_REDACT": {
      await Promise.all([
        prisma.flaggedOrder.deleteMany({ where: { shop } }),
        prisma.shopSettings.deleteMany({ where: { shop } }),
        prisma.session.deleteMany({ where: { shop } }),
      ]);
      break;
    }

    default:
      break;
  }

  return new Response("OK", { status: 200 });
};
