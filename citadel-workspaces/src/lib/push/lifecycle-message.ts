/**
 * What public/push-sw.js posts to open windows when the browser changed this device's push
 * subscription. Its own module so the page's listener (reconcile-on-open.ts), which is mounted with
 * the workspace, does not carry the lifecycle store onto the landing page's critical path.
 */
export const SUBSCRIPTION_CHANGED_MESSAGE_TYPE: 'citadel-push-subscription-changed' = 'citadel-push-subscription-changed';
