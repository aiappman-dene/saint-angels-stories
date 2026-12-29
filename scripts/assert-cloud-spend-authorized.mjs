import { pathToFileURL } from 'node:url';

export const CLOUD_SPEND_UNLOCK_UTC = '2027-01-26T00:00:00.000Z';
export function assertCloudSpendingAuthorized({ now = new Date(), approved = process.env.ALLOW_BILLABLE_CLOUD_OPERATIONS } = {}) {
  const time = new Date(now).getTime();
  if (!Number.isFinite(time) || time < Date.parse(CLOUD_SPEND_UNLOCK_UTC)) {
    throw new Error('CLOUD_SPEND_LOCKED: no billable cloud operations before 26 January 2027 UTC.');
  }
  if (approved !== 'true') throw new Error('CLOUD_BUDGET_APPROVAL_REQUIRED: set ALLOW_BILLABLE_CLOUD_OPERATIONS=true only after explicit owner budget approval.');
  return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assertCloudSpendingAuthorized();
    console.log('Cloud spending date and explicit budget authorization passed. This is not a launch-readiness verdict.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
