import crypto from "node:crypto";

export const GOOGLE_PLAY_SKUS = Object.freeze({
  subscription: "monthly_subscription_599",
  topup: "starter_3_stories_099",
});

// RTDN is a hint to re-read Play, never evidence that a purchase should grant.
export const SUBSCRIPTION_NOTIFICATION_ACTIONS = Object.freeze({
  1: "recover", 2: "renew", 3: "canceled", 4: "purchased", 5: "on_hold",
  6: "in_grace_period", 7: "restarted", 8: "price_change_confirmed",
  9: "deferred", 10: "paused", 11: "pause_schedule_changed", 12: "revoked",
  13: "expired", 17: "items_changed", 18: "cancellation_scheduled",
  19: "price_change_updated", 20: "pending_purchase_canceled",
  21: "plan_transition_updated", 22: "price_step_up_consent_updated",
});

export function eventIdFor(messageId, payload) {
  return crypto.createHash("sha256")
    .update(`${String(messageId || "")}:${JSON.stringify(payload || {})}`)
    .digest("hex");
}

export function parseRtdnEnvelope(body, expectedPackageName) {
  const message = body?.message;
  const encoded = message?.data;
  if (!message || typeof encoded !== "string" || !encoded) throw new Error("INVALID_PUBSUB_ENVELOPE");
  let notification;
  try {
    notification = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw new Error("INVALID_RTDN_DATA");
  }
  if (!notification || notification.packageName !== expectedPackageName) throw new Error("PACKAGE_MISMATCH");
  const kinds = ["subscriptionNotification", "oneTimeProductNotification", "testNotification", "voidedPurchaseNotification", "pendingRefundReviewNotification"];
  if (kinds.filter(kind => notification[kind] != null).length !== 1) throw new Error("UNSUPPORTED_RTDN_EVENT");
  return {
    eventId: eventIdFor(message.messageId, notification),
    messageId: String(message.messageId || ""),
    notification,
    ackId: message.messageId || null,
  };
}

export function classifyRtdnEvent(notification) {
  if (notification?.subscriptionNotification) {
    const subscription = notification.subscriptionNotification;
    const code = Number(subscription.notificationType);
    return {
      kind: "subscription", code,
      action: SUBSCRIPTION_NOTIFICATION_ACTIONS[code] || "unknown",
      purchaseToken: subscription.purchaseToken || null,
      // Current official subscription notifications are token-only. The SKU
      // is resolved from purchases.subscriptionsv2.get, not obsolete payload data.
      productId: null,
    };
  }
  if (notification?.oneTimeProductNotification) {
    const oneTime = notification.oneTimeProductNotification;
    const code = Number(oneTime.notificationType);
    return {
      kind: "topup", code, action: ({ 1: "purchased", 2: "canceled", 3: "rewarded" })[code] || "unknown",
      purchaseToken: oneTime.purchaseToken || null, productId: oneTime.sku || null,
    };
  }
  if (notification?.testNotification) return { kind: "test", action: "test" };
  if (notification?.voidedPurchaseNotification) return { kind: "voided", action: "voided", ...notification.voidedPurchaseNotification };
  if (notification?.pendingRefundReviewNotification) return { kind: "refund_review", action: "review_required", ...notification.pendingRefundReviewNotification };
  return { kind: "unknown", action: "unknown" };
}
