import {own_existential_vtable_entries,vtable_entries} from "../output/rustc_trait_selection/src/traits/vtable.partial";
import {vtable_allocation_provider} from "../output/rustc_middle/src/ty/vtable.partial";
import {LayoutCx,LayoutTy} from "./layout";
import {pointer_width} from "./target-width";

// Symbolic allocation. A slot contains a null pointer, byte count or symbol.
// The two backends materialize these independently.
export enum Mutability {Mut,Not}
export function alloc_range(offset:number,width:number){return {offset,width};}
export class Allocation {
  mutability=Mutability.Mut;
  slots:string[]=[];
  constructor(readonly size:number,readonly alignment:number){}
  write_scalar(_:TyCtxt,range:ReturnType<typeof alloc_range>,value:string){
    if(this.mutability!==Mutability.Mut||range.offset+range.width>this.size)throw Error("invalid vtable write");
    while(this.slots.length*range.width<range.offset)this.slots.push("");
    this.slots.push(value);
  }
}
export const Scalar={
  from_uint(value:number,_width:number){return String(value);},
  from_pointer(symbol:string,_cx:TyCtxt){return symbol;},
  from_maybe_pointer(symbol:string,_cx:TyCtxt){return symbol;}
};
export const Pointer={null(){return "";},from(symbol:string){return symbol;}};
export class VtblEntry {
  static get MetadataDropInPlace(){return 0;}
  static get MetadataSize(){return 1;}
  static get MetadataAlign(){return 2;}
  static get Vacant(){return new VtblEntry(3);}
  static Method(symbol:string){return new VtblEntry(4,symbol);}
  constructor(readonly kind:number,readonly instance=""){}
}
export class TraitRef {
  constructor(readonly def_id:string,readonly receiver=""){}
  static erase_self_ty(_:TyCtxt,t:TraitRef){return new TraitRef(t.def_id);}
  with_self_ty(_:TyCtxt,ty:string){return new TraitRef(this.def_id,ty);}
}
export class Method {
  constructor(readonly def_id:string,readonly safe:boolean){}
  is_fn(){return true;}
  defaultness(_:TyCtxt){return this;}
  is_final(){return false;}
}
class Associated {
  constructor(readonly methods:Method[]){}
  in_definition_order(){return this;}
  filter(f:(item:Method)=>boolean){
    const list:Method[]=[];
    for(const method of this.methods)if(f(method))list.push(method);
    return new Associated(list);
  }
  filter_map(f:(item:Method)=>string|null){
    const names:string[]=[];
    for(const method of this.methods){
      const name=f(method);
      if(name!==null)names.push(name);
    }
    return names;
  }
}
export function is_vtable_safe_method(_:TyCtxt,_trait:string,m:Method){return m.safe;}
export const Instance={
  resolve_for_vtable(cx:TyCtxt,name:string,ty:string){
    const fn=cx.symbols.get(ty+"::"+name);
    if(!fn)throw TypeError("E0046 missing method "+name);
    return fn;
  }
};
class Bytes {
  constructor(readonly count:number){}
  bytes(){return this.count;}
}
class ObjectLayout {
  constructor(readonly size:Bytes,readonly align:Bytes){}
  is_sized(){return true;}
}
export class TyCtxt {
  static get COMMON_VTABLE_ENTRIES(){return [new VtblEntry(0),new VtblEntry(1),new VtblEntry(2)];}
  methods:Method[]=[];
  symbols=new Map<string,string>();
  readonly data_layout={pointer_size(){return pointer_width/8;},pointer_align(){return pointer_width/8;}};
  readonly arena={alloc_from_iter(list:string[]){return list;}};
  associated_items(_:string){return new Associated(this.methods);}
  own_existential_vtable_entries(id:string){return own_existential_vtable_entries(this,id);}
  supertrait_def_ids(id:string){return [id];}
  erase_and_anonymize_regions(t:TraitRef){return t;}
  normalize_erasing_regions(t:TraitRef){return t.receiver;}
  instantiate_and_check_impossible_clauses(_name:string,_ty:string){return false;}
  vtable_entries(t:TraitRef){return vtable_entries(this,t);}
  layout_of(_:string){
    // Only single-i32 data receivers reach this ABI.
    const layout=new LayoutCx().layout_of(new LayoutTy("Int",[],4));
    return new ObjectLayout(new Bytes(layout.size.bytes),new Bytes(layout.align));
  }
  reserve_and_set_fn_alloc(name:string){return name;}
  reserve_and_set_memory_alloc(alloc:Allocation){return alloc;}
  mk_const_alloc(alloc:Allocation){return alloc;}
}

export class DispatchTable {
  tcx=new TyCtxt();
  rows:Allocation[]=[];
  receivers=new Map<string,string>();
  helpers=new Map<string,string>();
  constructor(readonly trait:string){}
  add(ty:string,field:string){
    this.receivers.set(ty,field);
    this.rows.push(vtable_allocation_provider(this.tcx,{ty,poly_trait_ref:new TraitRef(this.trait)}));
  }
  index(ty:string){
    let index=0;
    for(const key of this.receivers.keys()){
      if(key===ty)return index;
      index++;
    }
    throw TypeError("E0277 "+ty+" does not implement "+this.trait);
  }
}
export class VirtualCall {
  constructor(readonly table:DispatchTable,readonly slot:number,readonly data:string,readonly rowIndex:string){}
  ts(){
    const methods:string[]=[];
    for(const row of this.table.rows)methods.push(row.slots[this.slot]);
    return "{\n    return ["+methods.join(", ")+"]["+this.rowIndex+"]("+this.data+");\n}";
  }
  llvm(name:string){
    const rows=this.table.rows,n=rows.length;
    const width=rows[0].slots.length;
    const ty="["+n+" x ["+width+" x ptr]]";
    const symbol="@"+name+".vtables";
    const entries:string[]=[];
    for(const row of rows){
      const slots:string[]=[];
      for(let i=0;i<row.slots.length;i++){
        const value=row.slots[i];
        slots.push(!value?"ptr null":i<3?"ptr inttoptr (i64 "+value+" to ptr)":'ptr @"crate::'+value+'"');
      }
      entries.push("["+width+" x ptr] ["+slots.join(", ")+"]");
    }
    return symbol+" = private constant "+ty+" ["+entries.join(", ")+"]\n"+
      'define internal i32 @"crate::'+name+'"(i32 %arg0, i64 %arg1) {\n'+
      "  %slot = getelementptr inbounds "+ty+", ptr "+symbol+", i64 0, i64 %arg1, i64 "+this.slot+"\n"+
      "  %method = load ptr, ptr %slot\n"+
      "  %answer = call i32 %method(i32 %arg0)\n  ret i32 %answer\n}\n";
  }
}
export class Dispatch {
  calls=new Map<string,VirtualCall>();
}
