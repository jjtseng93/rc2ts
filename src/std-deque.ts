// Two stacks implement FIFO in amortized O(1). Each element moves from
// incoming to outgoing at most once, with no Array.shift or sparse slots.
class $Front<T>{
    constructor(private readonly value:T|undefined){}
    is_some(){return this.value!==undefined;}
    is_none(){return this.value===undefined;}
    unwrap(){
        if(this.value===undefined){
            console.error("thread 'main' panicked: called Option::unwrap() on a None value");
            return globalThis.process.exit(101);
        }
        return this.value;
    }
}
class $Deque<T>{
    private readonly incoming:T[]=[];
    private readonly outgoing:T[]=[];
    // JS arrays grow on demand. Validate the reservation hint without
    // allocating unused entries (which would change the length).
    constructor(capacity:number){
        if(!Number.isSafeInteger(capacity)||capacity<0)throw RangeError("invalid capacity");
    }
    len(){return this.incoming.length+this.outgoing.length;}
    is_empty(){return this.len()===0;}
    push_back(value:T){this.incoming.push(value);}
    pop_front(){
        if(!this.outgoing.length)while(this.incoming.length)this.outgoing.push(this.incoming.pop()!);
        return new $Front<T>(this.outgoing.pop());
    }
    *[Symbol.iterator](){
        for(let i=this.outgoing.length-1;i>=0;i--)yield this.outgoing[i]!;
        for(const v of this.incoming)yield v;
    }
}
export const $collections={VecDeque:{
    new<T=string>(){return new $Deque<T>(0);},
    with_capacity<T=string>(n:number){return new $Deque<T>(n);}
}};
