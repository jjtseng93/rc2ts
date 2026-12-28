// Storage for IndexMap<integer, Vec<_>>. A JS Map alone would keep
// insertion order after removal, whereas swap_remove moves the last key.
class Removed<V extends unknown[]> {
  constructor(private readonly value:V|undefined){}
  unwrap_or_default():V{return this.value??([] as unknown as V);}
}

export class FxIndexMap<K extends number,V extends unknown[]> {
  private readonly slots=new Map<K,number>();
  private readonly ids:K[]=[];
  private readonly rows:V[]=[];
  keys(){const result:K[]=[];for(const id of this.ids)result.push(id);return result;}
  entry(id:K){
    return {or_default:():V=>{
      const old=this.slots.get(id);
      if(old!==undefined)return this.rows[old];
      const row=[] as unknown as V;
      this.slots.set(id,this.ids.length);
      this.ids.push(id);this.rows.push(row);
      return row;
    }};
  }
  swap_remove(id:K){
    const i=this.slots.get(id);
    if(i===undefined)return new Removed<V>(undefined);
    const old=this.rows[i],last=this.ids.pop()!,value=this.rows.pop()!;
    this.slots.delete(id);
    if(i<this.ids.length){
      this.slots.set(last,i);
      this.ids.splice(i,1,last);this.rows.splice(i,1,value);
    }
    return new Removed(old);
  }
}

// Preserve the higher-ranked call signature and consume the closure even
// if invoking it throws. The emitter checks the arity before using this ABI.
declare const once:unique symbol;
export type FnOnce<F>=F&{readonly [once]:true};
// The compiler can keep the method adapter, lifted two-argument function
// and direct three-argument function as distinct AOT call sites.
export type FnSlot<F>={method:F}|{lift:F}|{direct:F};
export function FnOnce<F extends (...args:never[])=>unknown>(callback:FnSlot<F>):FnOnce<F>{
  let pending=callback as unknown as FnSlot<(a:unknown,b:unknown,c:unknown)=>unknown>|undefined;
  return ((a:unknown,b:unknown,c:unknown)=>{
    if(!pending)throw TypeError("consumed FnOnce");
    const invoke=pending;pending=undefined;
    if("method" in invoke)return invoke.method(a,b,c);
    if("lift" in invoke)return invoke.lift(a,b,c);
    return invoke.direct(a,b,c);
  }) as unknown as FnOnce<F>;
}

// IndexSet preserves order on insertion and fills a removed slot from
// the tail. The borrowed union copies integer keys only on collect().
export class FxIndexSet<K extends number>{
  private slots=new Map<K,number>();
  private ids:K[]=[];
  insert(id:K){
    if(this.slots.has(id))return false;
    this.slots.set(id,this.ids.length);
    this.ids.push(id);
    return true;
  }
  contains(id:K){return this.slots.has(id);}
  swap_remove(id:K){
    const idx=this.slots.get(id);
    if(idx===undefined)return false;
    const last=this.ids.pop()!;
    this.slots.delete(id);
    if(idx<this.ids.length){
      this.ids.splice(idx,1,last);
      this.slots.set(last,idx);
    }
    return true;
  }
  union(other:FxIndexSet<K>){
    const first=this.ids,second=other.ids;
    return {cloned(){return {collect(){
      const result=new FxIndexSet<K>();
      for(const id of first)result.insert(id);
      for(const id of second)result.insert(id);
      return result;
    }};}};
  }
  keys(){return this.ids.slice();}
}

export function matchesPayload(value:{tag:string;data:unknown},tag:string,...patterns:number[]){
  return value.tag===tag&&typeof value.data==="number"&&patterns.includes(value.data);
}
