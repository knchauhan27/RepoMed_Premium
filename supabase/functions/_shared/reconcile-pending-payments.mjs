import { assertRazorpayMode, isCapturedPremiumPayment } from "./razorpay-payment.mjs";
import { sendPurchaseConfirmation } from "./purchase-email.mjs";

function basicAuth(keyId, keySecret) {
  return `Basic ${btoa(`${keyId}:${keySecret}`)}`;
}

/**
 * Recovery path for a completed checkout whose browser callback or provider
 * webhook did not finish. It only considers orders owned by the authenticated
 * user and finalizes a payment after fetching a matching captured payment from
 * Razorpay with server-side credentials.
 */
export async function reconcilePendingRazorpayPayments(admin, userId) {
  const keyId = Deno.env.get("RAZORPAY_KEY_ID") ?? "";
  const keySecret = Deno.env.get("RAZORPAY_KEY_SECRET") ?? "";
  try {
    assertRazorpayMode(keyId, keySecret, Deno.env.get("RAZORPAY_MODE"));
  } catch (error) {
    console.error("Pending payment reconciliation is unavailable", {
      userId,
      message: error instanceof Error ? error.message : "invalid payment configuration",
    });
    return { reconciled: 0 };
  }

  const { data: orders, error: orderError } = await admin
    .from("payment_orders")
    .select("id, razorpay_order_id, amount_paise, currency, referral_reservation_id")
    .eq("user_id", userId)
    .eq("status", "created")
    .order("created_at", { ascending: false })
    .limit(10);
  if (orderError) {
    console.error("Unable to list pending payment orders for reconciliation", { userId, message: orderError.message });
    return { reconciled: 0 };
  }

  let reconciled = 0;
  for (const order of orders ?? []) {
    try {
      const response = await fetch(
        `https://api.razorpay.com/v1/orders/${encodeURIComponent(order.razorpay_order_id)}/payments`,
        { headers: { Authorization: basicAuth(keyId, keySecret) } },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !Array.isArray(payload?.items)) {
        console.warn("Unable to inspect pending Razorpay order", { userId, orderId: order.razorpay_order_id, status: response.status });
        continue;
      }

      const payment = payload.items.find((item) =>
        isCapturedPremiumPayment(item, order.razorpay_order_id, order.amount_paise, order.currency),
      );
      if (!payment) continue;

      const { error: finalizeError } = await admin.rpc("finalize_razorpay_payment", {
        p_payment_order_id: order.id,
        p_user_id: userId,
        p_razorpay_payment_id: payment.id,
        p_razorpay_order_id: payment.order_id,
        p_amount_paise: payment.amount,
        p_currency: payment.currency,
        p_raw_response: {
          payment: {
            id: payment.id,
            order_id: payment.order_id,
            status: payment.status,
            amount: payment.amount,
            currency: payment.currency,
            method: payment.method,
            created_at: payment.created_at,
          },
          verification: "authenticated_pending_order_reconciliation",
          referral_reservation_id: order.referral_reservation_id,
        },
      });
      if (finalizeError) {
        console.error("Unable to finalize reconciled Razorpay payment", {
          userId,
          orderId: order.razorpay_order_id,
          paymentId: payment.id,
          message: finalizeError.message,
        });
        continue;
      }
      reconciled += 1;
      await sendPurchaseConfirmation(admin, { razorpayPaymentId: payment.id });
    } catch (error) {
      console.error("Unexpected pending payment reconciliation failure", {
        userId,
        orderId: order.razorpay_order_id,
        message: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
  return { reconciled };
}
