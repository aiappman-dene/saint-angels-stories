import { assertDocumentId, assertUid } from './security-contracts.js';

const CHILD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const ACTIONS = new Set(['pause', 'resume', 'reset', 'delete']);

export async function controlEverlastingThread({ db, uid, childId, action, now = Date.now() }) {
  assertUid(uid);
  assertDocumentId(childId);
  if (!uid || !CHILD_ID.test(childId || '') || !ACTIONS.has(action)) {
    throw Object.assign(new Error('INVALID_THREAD_CONTROL'), { status: 400 });
  }
  const userRef = db.collection('users').doc(uid);
  const threadRef = userRef.collection('children').doc(childId).collection('everlastingThread').doc('current');
  return db.runTransaction(async tx => {
    const [user, deletion, lock, thread] = await Promise.all([
      tx.get(userRef), tx.get(db.collection('accountDeletions').doc(uid)),
      tx.get(db.collection('generationLocks').doc(uid)), tx.get(threadRef),
    ]);
    const pendingJobId = thread.exists ? thread.data().pendingChapter?.jobId : null;
    const pending = pendingJobId ? await tx.get(db.collection('jobs').doc(pendingJobId)) : null;
    if (deletion.exists) throw Object.assign(new Error('ACCOUNT_DELETING'), { status: 409 });
    if (!user.exists || !(user.data().children || []).some(child => child?.id === childId)) {
      throw Object.assign(new Error('CHILD_NOT_FOUND'), { status: 404 });
    }
    if (lock.exists && Number(lock.data().expiresAt || 0) > now) {
      throw Object.assign(new Error('STORY_GENERATION_IN_PROGRESS'), { status: 409 });
    }
    if (pending?.exists && pending.data().uid === uid
      && (pending.data().acceptedResult || ['pending', 'running', 'refundPending'].includes(pending.data().status))) {
      throw Object.assign(new Error('STORY_GENERATION_IN_PROGRESS'), { status: 409 });
    }
    if (action === 'delete') {
      tx.delete(threadRef);
      // Continuation is only a client projection, never the authoritative canon.
      if (user.data().continuation?.childId === childId) tx.update(userRef, { continuation: null });
      return { thread: null };
    }
    let next;
    if (action === 'reset') {
      next = { childId, chapterCount: 0, paused: false, chapters: [], recentChapters: [], updatedAt: now };
      tx.set(threadRef, next);
      if (user.data().continuation?.childId === childId) tx.update(userRef, { continuation: null });
    } else {
      next = { ...(thread.exists ? thread.data() : {}), childId, paused: action === 'pause', updatedAt: now };
      tx.set(threadRef, { childId, paused: next.paused, updatedAt: now }, { merge: true });
    }
    return { thread: next };
  });
}
