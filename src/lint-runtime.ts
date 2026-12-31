// Shared storage for unit passes. A call always returns a fresh vector,
// while the referenced static lints keep their original identities.
export class declare_lint_pass<L> {
  readonly #id:string;
  readonly #lints:readonly L[];
  constructor(id:string,lints:readonly L[]){this.#id=id;this.#lints=lints;}
  name(){return this.#id;}
  get_lints(){return this.#lints.slice();}
  static lint_vec<L>(this:new()=>declare_lint_pass<L>):L[]{return new this().get_lints();}
}

// Byte offsets are u32 values, independent of UTF-16 code unit counts.
export type BytePos=number;
export function BytePos(value:number){return value>>>0;}

// Contextually check each borrowed diagnostic literal at the call site.
export function record<T>(fields:T):T{return fields;}
// An optional enum carries a pair only on matching tuple variants.
// Preserve Rust guard evaluation order and avoid inspecting None.
export function matchesSome<A,B>(value:{tag:string;v0:A;v1:B}|{tag:string}|null,tag:string){
  return value!==null&&value.tag===tag&&"v0" in value?value:null;
}
export function matchesTag(value:string|number|null,...names:(string|number)[]){return value!==null&&names.includes(value);}

// A verified unit AttributeKind is represented by its numeric discriminant.
// Only Attribute::Parsed carries it, tool and derive attributes are skipped.
export type Attribute={readonly tag:0;readonly v0:number|{readonly tag:number}}|{readonly tag:1|2};
export function find_attr<C>(tcx:C,id:{get_attrs(cx:C):readonly Attribute[]},kind:number){
  for(const attr of id.get_attrs(tcx)){
    if("v0" in attr&&attr.tag===0&&attr.v0===kind)return true;
  }
  return false;
}

export function $freeze<T extends object>(record:T):Readonly<T>{
  Object.freeze(record);
  return record;
}

// A borrowed Rust Option can be cleared by a callback. Take the pair
// before the first early return so it cannot be reported twice.
export class MutableOption<T extends {}>{
  static None<T extends {}>(){return new MutableOption<T>();}
  get_or_insert_with(initialize:()=>T):T{
    if(this.value!==null)return this.value;
    const fresh=initialize();
    if(fresh==null)throw TypeError("null Option payload");
    this.value=fresh;
    return fresh;
  }
  value:T|null=null;
  is_some(){return this.value!==null;}
  map<U extends {}>(f:(value:T)=>U):U|null{return this.value===null?null:f(this.value);}
  take(){
    const current=this.value;
    this.value=null;
    return current;
  }
}

// Projection for patterns that only accept enum variants carrying data.
// Unit attributes have numeric discriminants and cannot match these arms.
export function find_data_attr<C,A extends {readonly tag:number}>(tcx:C,
  id:{get_attrs(cx:C):readonly ({readonly tag:0;readonly v0:number|A}|{readonly tag:1|2})[]},
  accept:(attribute:A)=>boolean){
  for(const attr of id.get_attrs(tcx)){
    if(!("v0" in attr)||attr.tag!==0)continue;
    const value=attr.v0;
    if(typeof value!=="number"&&accept(value))return true;
  }
  return false;
}

class Found<T>{
  constructor(private readonly value:T|null){}
  unwrap(){if(this.value===null)throw Error("called Option::unwrap() on a None value");return this.value;}
}
// Only single-field tuple captures with non-null payloads reach this path.
export function find_value_attr<C,A extends {readonly tag:number},V extends {}>(tcx:C,
  id:{get_attrs(cx:C):readonly ({readonly tag:0;readonly v0:number|A}|{readonly tag:1|2})[]},
  project:(attribute:A)=>V|null){
  for(const attr of id.get_attrs(tcx)){
    if(!("v0" in attr)||attr.tag!==0)continue;
    const value=attr.v0;
    if(typeof value==="number")continue;
    const field=project(value);
    if(field!==null)return new Found<V>(field);
  }
  return new Found<V>(null);
}

export function find_list_attr<A extends {readonly tag:number},V extends {}>(
  attrs:readonly ({readonly tag:0;readonly v0:number|A}|{readonly tag:1|2})[],
  project:(attribute:A)=>V|null){
  for(const attr of attrs){
    if(!("v0" in attr)||attr.tag!==0||typeof attr.v0==="number")continue;
    const field=project(attr.v0);
    if(field!==null)return field;
  }
  return null;
}

export function has_list_attr(attrs:readonly Attribute[],kind:number){
  for(const attr of attrs){
    if(attr.tag!==0)continue;
    if("v0" in attr&&attr.v0===kind)return true;
  }
  return false;
}

// The crate macro arm queries TyCtxt directly, bypassing HasAttrs.
export function find_crate_attr(tcx:{hir_krate_attrs():readonly Attribute[]},target:"crate",kind:number){
  if(target!=="crate")throw Error("expected the crate attribute target");
  return has_list_attr(tcx.hir_krate_attrs(),kind);
}

// Derived PartialEq on borrowed integer records is structural.
export function record_ne(a:unknown,b:unknown){return !Bun.deepEquals(a,b);}

// A constant-initialized thread_local! Cell is private to the current Bun
// worker. These reads and swaps never cross a yield point.
export class Cell<T> {
  private constructor(private value:T){}
  static new<T>(value:T){return new Cell(value);}
  get(){return this.value;}
  set(value:T){this.value=value;}
  replace(next:T){
    const previous=this.value;
    this.value=next;
    return previous;
  }
}
