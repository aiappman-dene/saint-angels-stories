// Configure the shared Admin Firestore instance before its first operation.
// GAPIC clientConfig is passed through by the installed Firestore SDK; these
// method/retry names match its v1 Firestore client configuration. No new client,
// credentials, network request or request-lifetime timeout race is created here.
const configured = new WeakSet();
export const FIRESTORE_CLIENT_SETTINGS = Object.freeze({
  maxIdleChannels: 1,
  clientConfig: { interfaces: { 'google.firestore.v1.Firestore': {
    retry_params: { default: {
      initial_retry_delay_millis: 100, retry_delay_multiplier: 1.3,
      max_retry_delay_millis: 1000, initial_rpc_timeout_millis: 5000,
      rpc_timeout_multiplier: 1, max_rpc_timeout_millis: 5000,
      total_timeout_millis: 15000,
    } },
    methods: Object.fromEntries(['GetDocument', 'ListDocuments', 'BatchGetDocuments',
      'BeginTransaction', 'Commit', 'Rollback', 'RunQuery', 'RunAggregationQuery',
      'PartitionQuery', 'Write', 'BatchWrite', 'CreateDocument', 'UpdateDocument',
      'DeleteDocument'].map(name => [name, { timeout_millis: 5000, retry_params_name: 'default' }])),
  } } },
});
export function configureFirestoreClient(db) {
  if (configured.has(db)) return db;
  db.settings(structuredClone(FIRESTORE_CLIENT_SETTINGS));
  const runTransaction = db.runTransaction.bind(db);
  db.runTransaction = (callback, options = {}) => runTransaction(callback,
    options.readOnly === true ? options : { ...options, maxAttempts: Math.min(3, options.maxAttempts || 3) });
  configured.add(db);
  return db;
}
