/**
 * Cross-instance realtime bus (backend-only).
 *
 * Lets N backend processes — e.g. two laptops each running their own copy
 * of this project against the SAME Atlas database — deliver live socket
 * events to one another. This module is pure transport and knows nothing
 * about chat specifics: chat.js hands in its local fan-out function via
 * startBus(deliver), so socket logic and bus stay decoupled (no circular
 * imports either way).
 *
 * Design:
 * - Publishers write one small document per fan-out event into the
 *   ephemeral `events` collection:
 *       { type, event?, rooms?, payload?, userId?, socketId?, nodeId, ts }
 *   A TTL index (EVENT_TTL_SECONDS) deletes them automatically.
 * - Every instance runs a 300 ms poller that reads each event whose _id is
 *   newer than its cursor, SKIPS events stamped with its own nodeId (so
 *   locally-originated events are never replayed onto themselves) and
 *   hands the rest to `deliver` — local sockets then hear them exactly as
 *   if they had originated here.
 * - _id is intentionally omitted on insert: mongod assigns one of its own
 *   ObjectIds, generated on a single server clock with a single counter,
 *   so `_id` order equals true insertion order across ALL writer
 *   processes. The `_id > cursor` read is therefore lossless — no
 *   client-clock skew and no same-second writer race can skip an event.
 * - Hybrid delivery: the originating instance still emits locally at the
 *   call site (instant, unchanged); only the OTHER instances replay via
 *   this bus (≤ ~POLL_MS delay). Delivery is exactly-once per instance.
 * - Fail-open contract: publishing is fire-and-forget (the local emit has
 *   already happened at the call site before publish runs), every failure
 *   is caught, and publish errors log once instead of spamming.
 */

import crypto from 'node:crypto';
import mongoose from 'mongoose';

const EVENTS = 'events';
const EVENT_TTL_SECONDS = 120; // ephemeral: fan-out only, never history
const POLL_MS = 300;           // cross-instance freshness bound
const POLL_BATCH = 500;        // burst headroom; next tick keeps draining
const MIN_ID = '000000000000000000000000'; // sorts before every real _id

// One id per process boot. Readers use it to skip this process's own
// publications — the origin instance already delivered them locally.
export const busNodeId = crypto.randomUUID();

// "events" collection handle through the shared connection (no new model —
// the collection must never be schema-migrated, it is disposable by design).
function collection() {
  return mongoose.connection.collection(EVENTS);
}

let publishWasHealthy = true;

function throttledPublishError() {
  if (publishWasHealthy) {
    publishWasHealthy = false;
    console.error(
      'Realtime bus: publish failed (local delivery unaffected; further publish errors stay quiet)'
    );
  }
}

/**
 * Low-level fire-and-forget publisher. Never throws — bus publishing must
 * never disturb the request path that triggered it. Because delivery is
 * hybrid, a failed fan-out loses only the cross-instance echo, never the
 * local one, and the next successful event flows again minutes later.
 */
function publish(type, body) {
  try {
    if (mongoose.connection.readyState !== 1) return; // still booting: nothing to fan out yet
    // IMPORTANT: the Node driver assigns ObjectIds CLIENT-side when _id is
    // absent — each backend process would stamp its own random machine
    // part, so same-second cross-process inserts could invert _id order
    // and be skipped forever by the `_id > cursor` read. Sending the
    // insert as a raw command WITHOUT _id makes the SHARED mongod assign
    // the ObjectId on a single server clock + counter, keeping the
    // `_id > cursor` read globally ordered and lossless everywhere.
    mongoose.connection.db
      .command({
        insert: EVENTS,
        documents: [{ ...body, type, nodeId: busNodeId, ts: new Date() }],
      })
      .then(() => {
        publishWasHealthy = true;
      })
      .catch(throttledPublishError);
  } catch (err) {
    throttledPublishError();
  }
}

// Relay events fan out into specific user rooms (typing indicators,
// message:new, delivered/read receipts, edited/deleted notices).
export function publishRelay(rooms, event, payload) {
  publish('emit', { rooms: Array.isArray(rooms) ? rooms : [rooms], event, payload });
}

// Global broadcasts (presence online/offline flips reach every browser).
export function publishBroadcast(event, payload) {
  publish('broadcast', { event, payload });
}

// A presence slot for `userId` held by `socketId` vanished on this
// instance; other instances purge that socket slot and keep the user
// online if any of their own slots remain.
export function publishPresenceDrop(userId, socketId) {
  publish('presence:drop', { userId: String(userId), socketId: String(socketId) });
}

// An account was deleted on this instance; other instances must force
// that userId offline too (purge maps + close its local sockets).
export function publishUserKilled(userId) {
  publish('user:killed', { userId: String(userId) });
}

let deliverFn = null;
let booted = false;
let cursor = null;
let expiryIndexReady = false;
let draining = false;

async function pollTick() {
  // registerChatHandlers runs before connectDB (index.js): early ticks are
  // simply skipped until the shared connection exists.
  if (mongoose.connection.readyState !== 1 || !deliverFn || draining) return;
  draining = true;
  try {
    const col = collection();
    if (!expiryIndexReady) {
      expiryIndexReady = true;
      // Ephemeral by design: fan-out only, never history. Best-effort — a
      // failed create retries on a later tick, never blocks the poll.
      col
        .createIndex({ ts: 1 }, { expireAfterSeconds: EVENT_TTL_SECONDS })
        .catch(() => {
          expiryIndexReady = false;
        });
    }
    if (!booted) {
      // Start from the newest _id already in the collection so pre-boot
      // leftovers (e.g. an earlier run's last-second events) are never
      // replayed: only events inserted from this point get delivered.
      const newest = await col.find().sort({ _id: -1 }).limit(1).toArray();
      cursor = newest.length ? newest[0]._id : new mongoose.Types.ObjectId(MIN_ID);
      booted = true;
      console.log('Realtime bus: poller ready (300 ms)');
      return;
    }
    const docs = await col
      .find({ _id: { $gt: cursor } })
      .sort({ _id: 1 })
      .limit(POLL_BATCH)
      .toArray();
    for (const doc of docs) {
      cursor = doc._id; // advance strictly in _id order ⇒ nothing can be skipped
      if (doc.nodeId === busNodeId) continue; // own echo — already delivered locally
      try {
        deliverFn(doc);
      } catch {
        /* one bad doc must never take the poller down */
      }
    }
  } catch {
    /* transient DB hiccup: cursor holds, events live EVENT_TTL_SECONDS; self-heal */
  } finally {
    draining = false;
  }
}

/**
 * Start consuming the bus. `deliver(doc)` is called for every event NOT
 * published by this process; chat.js decides what each type means locally.
 * Safe to call before the DB connects — polling self-starts on the first
 * tick where the connection is ready. Idempotent: one poller per process.
 */
export function startBus(deliver) {
  if (deliverFn || typeof deliver !== 'function') return;
  deliverFn = deliver;
  setInterval(pollTick, POLL_MS);
}
