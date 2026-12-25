import crypto from "node:crypto";

export const GOOGLE_PLAY_SKUS = Object.freeze({
  subscription: "monthly_subscription_599",
  topup: "starter_3_stories_099",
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
  if (notification.packageName !== expectedPackageName) throw new Error("PACKAGE_MISMATCH");
  if (!notification.subscriptionNotification && !notification.oneTimeProductNotification) {
    throw new Error("UNSUPPORTED_RTDN_EVENT");
  }
  return {
    eventId: eventIdFor(message.messageId, notification),
    messageId: String(message.messageId || ""),
    notification,
    ackId: message.messageId || null,
  };
}

export function classifyRtdnEvent(notification) {
  if (notification?.subscriptionNotification) {
    const code = Number(notification.subscriptionNotification.notificationType);
    return {
      kind: "subscription",
      code,
      action: ({ 1: "recover", 2: "renew", 3: "canceled", 4: "restarted", 5: "paused", 6: "pause_schedule_changed", 7: "revoked", 8: "expired" })[code] || "unknown",
      purchaseToken: notification.subscriptionNotification.purchaseToken || null,
      productId: notification.subscriptionNotification.subscriptionId || null,
    };
  }
  const oneTime = notification.oneTimeProductNotification;
  return {
    kind: "topup",
    code: Number(oneTime.notificationType),
    action: Number(oneTime.notificationType) === 1 ? "purchased" : "canceled",
    purchaseToken: oneTime.purchaseToken || null,
    productId: oneTime.sku || null,
  };
}
