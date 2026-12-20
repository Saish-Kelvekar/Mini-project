'use strict';

/**
 * e2_engine.js - Engine 2: Resource Availability & Allocation
 * Author: Saish Kelvekar (Team 4, Operating Systems engine)
 *
 * Purpose:
 *   Authoritative gatekeeper of venues, judges, coordinators, and equipment.
 *   Guarantees that one resource is never given to two overlapping events.
 *
 * Requirements Covered:
 *   - FR-03: Assign judges, venues, coordinators, equipment
 *   - NFR-02: Zero double-booking after commit (100% guarantee)
 *   - NFR-07: Zero deadlocks and zero lost updates under concurrent requests
 *
 * Architecture & Internal Components:
 *   1. Request Handler: Validates input, normalises IDs to strings, deduplicates, and sorts.
 *   2. Lock Manager: One FIFO mutex per resource with configurable timeout and deadlock prevention.
 *   3. Availability Checker: Overlap test [start, end) evaluated strictly while holding mutexes.
 *   4. Reservation Manager: Two-Phase protocol (Reserve -> Hold -> Commit/Release) with TTL expiry.
 *
 * Rules:
 *   1. Lock BEFORE check. Lock unique resource IDs in sorted order. Release in finally block in reverse order.
 *   2. All-or-nothing across several resources in one request.
 *   3. Resource IDs are normalised to strings and de-duplicated (e.g. 1 and "1" are identical).
 *   4. Statuses: RESERVED, BUSY { resource, busyUntil }, COMMITTED, FAILED { reason },
 *      RETRY { reason }, REJECTED { reason }, RELEASED, NOT_FOUND.
 *   5. commit is idempotent. commit or release while another operation is in progress returns REJECTED.
 *      A failed save rolls reservation back and returns FAILED.
 *   6. Releasing a RESERVED booking drops it. Releasing a COMMITTED booking calls remove(eventId) hook.
 *      If removal fails, return FAILED and keep allocation.
 *   7. Uncommitted reservations expire after hold time.
 *   8. isFree() is read-only: never locks and never reserves.
 *   9. Time values: plain numeric comparison inside the engine.
 */

class Mutex {
  constructor({ lockTimeoutMs = 5000 } = {}) {
    // Track lock state, FIFO waiter queue, and default lock timeout
    this.locked = false;
    this.queue = [];
    this.lockTimeoutMs = lockTimeoutMs;
  }

  acquire(timeoutMs = this.lockTimeoutMs) {
    // Fast path: acquire immediately if nobody holds the lock
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }

    // Slow path: enqueue waiter and optionally arm a timeout timer
    return new Promise((resolve, reject) => {
      let timer = null;
      const entry = { resolve, reject, timedOut: false };

      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
          // Mark timedOut and splice from queue so release() skips this abandoned waiter instead of
          // waking a caller whose Promise already rejected (which would leave the lock orphaned)
          entry.timedOut = true;
          const idx = this.queue.indexOf(entry);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
          }
          reject(new Error('Lock acquisition timeout'));
        }, timeoutMs);
      }

      entry.timer = timer;
      this.queue.push(entry);
    });
  }

  release() {
    // Pass the lock to the next non-timed-out waiter, or mark unlocked if none remain
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next.timer) clearTimeout(next.timer);
      if (!next.timedOut) {
        next.resolve();
        return;
      }
    }
    this.locked = false;
  }
}

class ResourceEngine {
  constructor(options = {}) {
    // Store registered resources, in-flight event guards, and hold-expiry timers
    this.resources = new Map();
    this.inFlight = new Set();
    this.holdTimers = new Map();
    this.holdTimeoutMs = options.holdTimeoutMs || 30000;
    this.lockTimeoutMs = options.lockTimeoutMs || 5000;
    this.e3 = options.e3 || null;
  }

  addResource(id, metadata = {}) {
    // Normalize resource ID and update metadata if already registered, or create a new entry
    const normId = String(id).trim();
    if (this.resources.has(normId)) {
      const existing = this.resources.get(normId);
      if (metadata.name) existing.name = metadata.name;
      if (metadata.type) existing.type = metadata.type;
      if (metadata.capacity !== undefined) existing.capacity = metadata.capacity;
      return existing;
    }
    const res = {
      id: normId,
      name: metadata.name || normId,
      type: metadata.type || 'resource',
      capacity: metadata.capacity !== undefined ? metadata.capacity : null,
      mutex: new Mutex({ lockTimeoutMs: this.lockTimeoutMs }),
      bookings: []
    };
    this.resources.set(normId, res);
    return res;
  }

  hasResource(id) {
    // Check whether a normalized resource ID exists in the pool
    if (id === undefined || id === null) return false;
    return this.resources.has(String(id).trim());
  }

  getResource(id) {
    // Return the internal resource record (or null if missing)
    if (id === undefined || id === null) return null;
    return this.resources.get(String(id).trim()) || null;
  }

  listResources() {
    // Return a public summary list of all registered resources
    return Array.from(this.resources.values()).map(r => ({
      id: r.id,
      name: r.name,
      type: r.type,
      capacity: r.capacity
    }));
  }

  _normalizeIds(resourceIds) {
    // Deduplicate (so requesting the same resource twice doesn't self-deadlock) and sort
    // lexicographically so all callers acquire locks in the same global order
    if (!Array.isArray(resourceIds)) return [];
    return [...new Set(resourceIds.map(id => String(id).trim()))].sort();
  }

  async _acquireLocks(orderedIds) {
    // Acquire mutexes in sorted order; if a later lock times out, immediately unwind already-held
    // locks so partial lock sets are never left dangling
    const held = [];
    try {
      for (const id of orderedIds) {
        const res = this.resources.get(id);
        if (!res) throw new Error(`Resource ${id} not found`);
        await res.mutex.acquire(this.lockTimeoutMs);
        held.push(id);
      }
      return held;
    } catch (err) {
      this._releaseLocks(held);
      throw err;
    }
  }

  _releaseLocks(heldIds) {
    // Release mutexes in reverse acquisition order
    if (!Array.isArray(heldIds)) return;
    for (let i = heldIds.length - 1; i >= 0; i--) {
      const res = this.resources.get(heldIds[i]);
      if (res && res.mutex) {
        res.mutex.release();
      }
    }
  }

  overlaps(bookings, start, end, excludeEventId = null) {
    // Skip bookings belonging to excludeEventId (allows idempotent re-reserve) and ignore expired
    // RESERVED holds; half-open [start, end) check lets adjacent back-to-back slots succeed
    const now = Date.now();
    for (const b of bookings) {
      if (excludeEventId && b.eventId === excludeEventId) continue;
      if (b.state === 'RESERVED' && b.expiresAt && b.expiresAt <= now) continue;
      if (b.start < end && start < b.end) {
        return b;
      }
    }
    return null;
  }

  _dropBookings(eventId) {
    // Remove all bookings (RESERVED or COMMITTED) for an event across all resources
    const normEventId = String(eventId).trim();
    for (const res of this.resources.values()) {
      res.bookings = res.bookings.filter(b => b.eventId !== normEventId);
    }
  }

  _expireHold(eventId) {
    // Evict uncommitted RESERVED holds for an event once its TTL expires
    const normEventId = String(eventId).trim();
    for (const res of this.resources.values()) {
      res.bookings = res.bookings.filter(b => !(b.eventId === normEventId && b.state === 'RESERVED'));
    }
    if (this.holdTimers.has(normEventId)) {
      clearTimeout(this.holdTimers.get(normEventId));
      this.holdTimers.delete(normEventId);
    }
  }

  _cleanExpired() {
    // Sweep expired RESERVED holds across all resources before checking availability
    const now = Date.now();
    for (const res of this.resources.values()) {
      res.bookings = res.bookings.filter(b => {
        if (b.state === 'RESERVED' && b.expiresAt && b.expiresAt <= now) {
          return false;
        }
        return true;
      });
    }
  }

  async reserve(eventId, resourceIds, start, end, options = {}) {
    // Validate input parameters before acquiring any locks
    if (eventId === undefined || eventId === null || String(eventId).trim() === '') {
      return { status: 'REJECTED', reason: 'Missing or empty eventId' };
    }
    if (!Array.isArray(resourceIds) || resourceIds.length === 0) {
      return { status: 'REJECTED', reason: 'resourceIds must be a non-empty array' };
    }
    if (typeof start !== 'number' || typeof end !== 'number' || isNaN(start) || isNaN(end) || start >= end) {
      return { status: 'REJECTED', reason: 'start and end must be numbers with start < end' };
    }

    const normEventId = String(eventId).trim();
    const orderedIds = this._normalizeIds(resourceIds);

    // Ensure every requested resource exists (or auto-register if options.autoAdd is set)
    for (const id of orderedIds) {
      if (!this.resources.has(id)) {
        if (options.autoAdd) {
          this.addResource(id);
        } else {
          return { status: 'NOT_FOUND', resource: id, reason: `Resource ${id} not found in pool` };
        }
      }
    }

    // Reject concurrent reserve/commit/release calls for the same eventId so two-phase
    // state transitions for one event cannot interleave
    if (this.inFlight.has(normEventId)) {
      return { status: 'REJECTED', reason: `Operation already in progress for event ${normEventId}` };
    }
    this.inFlight.add(normEventId);

    let held = [];
    try {
      // Lock all resources in sorted order; return RETRY if lock acquisition times out
      try {
        held = await this._acquireLocks(orderedIds);
      } catch (err) {
        return { status: 'RETRY', reason: err.message || 'Lock acquisition timeout' };
      }

      // Purge any expired holds so they don't block new reservations
      this._cleanExpired();

      // Check all locked resources for overlapping bookings
      for (const id of orderedIds) {
        const res = this.resources.get(id);
        const clash = this.overlaps(res.bookings, start, end, normEventId);
        if (clash) {
          return {
            status: 'BUSY',
            resource: id,
            busyUntil: clash.end
          };
        }
      }

      // Create the temporary RESERVED hold with an expiration timestamp
      const holdMs = options.holdTimeoutMs || this.holdTimeoutMs;
      const now = Date.now();
      const booking = {
        eventId: normEventId,
        start,
        end,
        state: 'RESERVED',
        createdAt: now,
        expiresAt: now + holdMs
      };

      // Atomically attach the hold to every requested resource
      for (const id of orderedIds) {
        const res = this.resources.get(id);
        res.bookings = res.bookings.filter(b => b.eventId !== normEventId);
        res.bookings.push({ ...booking });
      }

      // Arm a background timer to auto-expire the hold if commit() is not called in time
      if (this.holdTimers.has(normEventId)) {
        clearTimeout(this.holdTimers.get(normEventId));
      }
      const timer = setTimeout(() => {
        this._expireHold(normEventId);
      }, holdMs);
      if (timer.unref) timer.unref();
      this.holdTimers.set(normEventId, timer);

      return {
        status: 'RESERVED',
        eventId: normEventId,
        resourceIds: orderedIds,
        start,
        end
      };
    } finally {
      // Always release locks and clear the in-flight guard
      this._releaseLocks(held);
      this.inFlight.delete(normEventId);
    }
  }

  async commit(eventId) {
    // Validate eventId and guard against concurrent operations on the same event
    if (eventId === undefined || eventId === null || String(eventId).trim() === '') {
      return { status: 'REJECTED', reason: 'Missing or empty eventId' };
    }
    const normEventId = String(eventId).trim();

    if (this.inFlight.has(normEventId)) {
      return { status: 'REJECTED', reason: `Operation already in progress for event ${normEventId}` };
    }
    this.inFlight.add(normEventId);

    let held = [];
    try {
      const foundResources = [];
      let sampleBooking = null;
      let isAlreadyCommitted = true;
      let hasAnyBooking = false;
      const now = Date.now();

      // Locate all resources currently held by this event and check for hold expiration
      for (const [id, res] of this.resources.entries()) {
        const b = res.bookings.find(bk => bk.eventId === normEventId);
        if (b) {
          hasAnyBooking = true;
          if (!sampleBooking) sampleBooking = b;
          if (b.state === 'RESERVED') {
            if (b.expiresAt && b.expiresAt <= now) {
              this._expireHold(normEventId);
              return { status: 'NOT_FOUND', reason: `Reservation for event ${normEventId} has expired` };
            }
            isAlreadyCommitted = false;
          }
          foundResources.push(id);
        }
      }

      if (!hasAnyBooking) {
        return { status: 'NOT_FOUND', reason: `No reservation found for event ${normEventId}` };
      }

      // Idempotent behavior: committing an already-committed event succeeds immediately
      if (isAlreadyCommitted) {
        return { status: 'COMMITTED', eventId: normEventId };
      }

      // Lock the held resources while persisting to E3 and promoting state to COMMITTED
      const orderedIds = this._normalizeIds(foundResources);
      try {
        held = await this._acquireLocks(orderedIds);
      } catch (err) {
        return { status: 'RETRY', reason: err.message || 'Lock acquisition timeout' };
      }

      // Persist allocation to E3 before promoting to COMMITTED; if DB save fails, drop the
      // in-memory reservation so memory and database never diverge
      if (this.e3 && typeof this.e3.save === 'function') {
        try {
          await this.e3.save({
            eventId: normEventId,
            resourceIds: orderedIds,
            start: sampleBooking.start,
            end: sampleBooking.end
          });
        } catch (saveErr) {
          this._dropBookings(normEventId);
          if (this.holdTimers.has(normEventId)) {
            clearTimeout(this.holdTimers.get(normEventId));
            this.holdTimers.delete(normEventId);
          }
          return { status: 'FAILED', reason: saveErr.message || 'Persistence save failed' };
        }
      }

      // Promote bookings to permanent COMMITTED state and cancel the hold-expiry timer
      for (const id of orderedIds) {
        const res = this.resources.get(id);
        for (const b of res.bookings) {
          if (b.eventId === normEventId) {
            b.state = 'COMMITTED';
            delete b.expiresAt;
          }
        }
      }

      if (this.holdTimers.has(normEventId)) {
        clearTimeout(this.holdTimers.get(normEventId));
        this.holdTimers.delete(normEventId);
      }

      return { status: 'COMMITTED', eventId: normEventId };
    } finally {
      this._releaseLocks(held);
      this.inFlight.delete(normEventId);
    }
  }

  async release(eventId) {
    // Validate eventId and prevent concurrent operations on the same event
    if (eventId === undefined || eventId === null || String(eventId).trim() === '') {
      return { status: 'REJECTED', reason: 'Missing or empty eventId' };
    }
    const normEventId = String(eventId).trim();

    if (this.inFlight.has(normEventId)) {
      return { status: 'REJECTED', reason: `Operation already in progress for event ${normEventId}` };
    }
    this.inFlight.add(normEventId);

    let held = [];
    try {
      const foundResources = [];
      let isCommitted = false;
      let hasAnyBooking = false;

      // Gather all resources allocated to this event and whether it was already committed
      for (const [id, res] of this.resources.entries()) {
        const b = res.bookings.find(bk => bk.eventId === normEventId);
        if (b) {
          hasAnyBooking = true;
          if (b.state === 'COMMITTED') isCommitted = true;
          foundResources.push(id);
        }
      }

      if (!hasAnyBooking) {
        return { status: 'NOT_FOUND', reason: `No allocation found for event ${normEventId}` };
      }

      const orderedIds = this._normalizeIds(foundResources);
      try {
        held = await this._acquireLocks(orderedIds);
      } catch (err) {
        return { status: 'RETRY', reason: err.message || 'Lock acquisition timeout' };
      }

      // Only call E3.remove() for COMMITTED allocations (RESERVED holds were never persisted);
      // if E3.remove() fails, retain the in-memory booking so the resource isn't double-booked
      if (isCommitted && this.e3 && typeof this.e3.remove === 'function') {
        try {
          await this.e3.remove(normEventId);
        } catch (remErr) {
          return { status: 'FAILED', reason: remErr.message || 'Persistence remove failed' };
        }
      }

      // Drop all in-memory bookings and clear any pending hold timer
      this._dropBookings(normEventId);
      if (this.holdTimers.has(normEventId)) {
        clearTimeout(this.holdTimers.get(normEventId));
        this.holdTimers.delete(normEventId);
      }

      return { status: 'RELEASED', eventId: normEventId };
    } finally {
      this._releaseLocks(held);
      this.inFlight.delete(normEventId);
    }
  }

  isFree(resourceId, start, end) {
    // Lock-free read-only check for whether a single resource is available in [start, end)
    if (resourceId === undefined || resourceId === null) {
      return { free: false, reason: 'Missing resourceId' };
    }
    const normId = String(resourceId).trim();
    const res = this.resources.get(normId);
    if (!res) {
      return { free: false, notFound: true, reason: `Resource ${normId} not found` };
    }
    if (typeof start !== 'number' || typeof end !== 'number' || isNaN(start) || isNaN(end) || start >= end) {
      return { free: false, reason: 'Invalid start/end time: start must be < end' };
    }

    const clash = this.overlaps(res.bookings, start, end);
    if (clash) {
      return { free: false, reason: 'BUSY', busyUntil: clash.end };
    }
    return { free: true };
  }

  loadAllocations(allocations) {
    // Rebuild in-memory COMMITTED bookings from persisted E3 records at startup
    if (!Array.isArray(allocations)) return 0;
    let count = 0;
    for (const item of allocations) {
      const eventId = String(item.eventId || item.event_id).trim();
      const start = Number(item.start ?? item.start_time ?? item.startTime);
      const end = Number(item.end ?? item.end_time ?? item.endTime);
      const rIds = item.resourceIds || item.resource_ids ||
        (item.resourceId ? [item.resourceId] : (item.resource_id ? [item.resource_id] : []));
      for (const rid of rIds) {
        const normId = String(rid).trim();
        if (!this.resources.has(normId)) {
          this.addResource(normId);
        }
        const res = this.resources.get(normId);
        res.bookings = res.bookings.filter(b => b.eventId !== eventId);
        res.bookings.push({
          eventId,
          start,
          end,
          state: 'COMMITTED',
          createdAt: Date.now()
        });
        count++;
      }
    }
    return count;
  }

  getBookings(resourceId) {
    // Return a shallow copy of active bookings for a resource after purging expired holds
    const normId = String(resourceId).trim();
    const res = this.resources.get(normId);
    if (!res) return [];
    this._cleanExpired();
    return [...res.bookings];
  }
}

module.exports = { Mutex, ResourceEngine };
