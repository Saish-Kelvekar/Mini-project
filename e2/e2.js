class Mutex{
    constructor(){
        // Track whether the lock is currently held and queue waiting callers in FIFO order
        this.locked=false;
        this.queue=[];
    }
    acquire(){
        return new Promise(
            resolve =>{
                // Grant lock immediately if free; otherwise wait in the FIFO queue
                if (!this.locked){
                    this.locked=true;
                    resolve();
                }else this.queue.push(resolve);
            }
        )
    }

    release(){
        // Wake up the next waiting caller, or mark the mutex as unlocked if queue is empty
        const next=this.queue.shift();
        if(next)next();
        else this.locked=false;
    }
}

class ResourceEngine{
    constructor() {
        // Map of resourceId -> { mutex, bookings[] }
        this.resources=new Map();
    }
    addResource(id){
        // Register a resource with its own dedicated mutex and empty booking list
        this.resources.set(id,{mutex:new Mutex(),bookings:[]});

    }

    overlaps(bookings,start,end){
        // Half-open [start, end) check: touching intervals like [100, 200) and [200, 300) do NOT clash
        return bookings.find(b=>b.start<end && start < b.end)
    }

    async reserve(eventId,resourceIds,start,end){
        // Sort resource IDs lexicographically so every caller acquires locks in the same global order
        // (eliminates circular-wait deadlocks when concurrent events request overlapping resources)
        const ordered=[...resourceIds].sort();
        const held=[];
        try{
            // Acquire ALL mutexes before checking availability so no other caller can interleave a booking
            for(const id of ordered){
                await this.resources.get(id).mutex.acquire();
                held.push(id);
            }

            // All-or-nothing check: if ANY resource is busy, return BUSY without booking any of them
            for(const id of ordered){
                const clash =this.overlaps(this.resources.get(id).bookings,start,end);
                if(clash)return{
                    status:'BUSY',
                    resource:id,
                    busyUntil:clash.end
                };
            }
            // All resources are free: record the reservation on every resource atomically while locks are held
            for(const id of ordered)
                this.resources.get(id).bookings.push({
            eventId,start,end,state:'RESERVED'});
            return{status :'RESERVED',eventId};
        }finally{
            // Always release held mutexes in reverse (LIFO) order inside finally so locks never leak on error/BUSY
            for(const id of held.reverse()) this.resources.get(id).mutex.release();
        }
    }

    release(eventId,resourceIds){
        // Remove all bookings belonging to eventId from each specified resource
        for(const id of resourceIds){
            const r =this.resources.get(id);
            r.bookings=r.bookings.filter(b=>b.eventId!==eventId);
        }
    }
}

module.exports = { ResourceEngine, Mutex };