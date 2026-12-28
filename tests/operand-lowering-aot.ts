import {LocalPlace,type BlockAnd} from "../src/host-block";
import {Builder} from "../output/rustc_mir_build/src/builder/expr/as_operand";
import {ExprIndex as key,Move,PlaceElem,LocalInfo,NeedsTemporary,Mutability,type Expr,type ExprId,type Scope,type TempLifetime,type Operand,type LintLevel}
  from "../output/rustc_mir_build/src/builder/expr/as_operand.api";
import type {SourceInfo,Statement,CFG} from "../output/rustc_mir_build/src/builder/coverageinfo.api";

import {ItemLocalId} from "../src/hir-id";

const hir_id={owner:{def_id:{local_def_index:4}},local_id:new ItemLocalId(5)};
const region_scope={local_id:new ItemLocalId(1),data:{tag:"Node"}};
class Graph implements CFG<null>{
  rows:Statement<null>[][]=[[]];
  start_new_block(){return this.rows.push([])-1;}
  push(block:number,s:Statement<null>){
    const row=this.rows.at(block);
    if(!row||block<0)throw RangeError("missing block");
    row.push(s);
  }
  terminate():never{throw Error("unexpected terminator in operand");}
  goto():never{throw Error("unexpected goto in operand");}
}
class Temp{constructor(readonly block:number,readonly value:number){}}
class LocalData{
  readonly local_info=this;
  constructor(public value:LocalInfo<null>){}
  as_mut(){return this;}
  unwrap_crate_local(){return this;}
}
class Expressions{
  private readonly rows=new Map<number,Expr<null>>();
  add(value:Expr<null>){const index=this.rows.size;this.rows.set(index,value);return index;}
  at(id:number){const row=this.rows.get(id);if(!row)throw RangeError("missing item");return row;}
}
class Locals{
  private readonly rows=new Map<number,LocalData>();
  insert(id:number,value:LocalData){this.rows.set(id,value);}
  at(id:number){const row=this.rows.get(id);if(!row)throw RangeError("missing item");return row;}
}
class Types{
  readonly sess=this;
  unsized=false;
  copy=false;
  checks=0;
  instrument_coverage(){return true;}
  instrument_coverage_branch(){return false;}
  instrument_coverage_condition(){return false;}
  features(){return this;}
  unsized_fn_params(){return this.unsized;}
  type_is_copy_modulo_regions(){this.checks++;return this.copy;}
  mk_place_elems(values:readonly {tag:"Deref"}[]){return values.slice();}
}
class ValueType{
  checks=0;
  constructor(private drop:boolean,private sized:boolean){}
  needs_drop(){this.checks++;return this.drop;}
  is_sized(){return this.sized;}
}
export class Context extends Builder<null>{
  readonly cfg=new Graph();
  readonly tcx=new Types();
  readonly hir_id=hir_id;
  readonly thir=new Expressions();
  private locals=0;
  readonly local_decls=new Locals();
  readonly env={typing_mode:"PostAnalysis"};
  readonly events:string[]=[];
  initial:LocalInfo<null>=LocalInfo.Boring;
  local_scope(){return region_scope;}
  typing_env(){return this.env;}
  source_info(span:SourceInfo["span"]){return {span,scope:1};}
  as_constant(expr:Expr<null>){
    return {span:expr.span,user_ty:null,const_:{ty:"()",value:null}};
  }
  as_temp(block:number,scope:TempLifetime,id:ExprId,mutability:Mutability){
    if(scope.temp_lifetime!==region_scope||mutability!==Mutability.Mut)throw Error("temporary");
    this.events.push("temp"+id);
    const value=Number(this.locals); this.locals=value+1;
    this.local_decls.insert(value,new LocalData(this.initial));
    return new Temp(this.cfg.start_new_block(),value);
  }
  in_scope(region:[Scope,SourceInfo],lint:LintLevel,fn:(builder:this)=>BlockAnd<Operand<null>>){
    if(region[0]!==region_scope||lint.data!==hir_id)throw Error("region");
    this.events.push("enter"+region[1].span.lo);
    const result=fn(this);
    this.events.push("exit");
    return result;
  }
  add<K extends Expr<null>["kind"]>(kind:K,ty:ValueType,lo:number){
    return key.new(this.thir.add({kind,ty,temp_scope_id:hir_id.local_id,span:{lo,hi:lo+1}}));
  }
}
export function run(){
  const b=new Context();
  const plain=new ValueType(false,true),drop=new ValueType(true,true),wide=new ValueType(false,false);
  const constant=b.add({tag:"ZstLiteral",region_scope:undefined,hir_id:undefined,value:undefined,user_ty:null},plain,0);
  const owned=b.add({tag:"ZstLiteral",region_scope:undefined,hir_id:undefined,value:undefined,user_ty:null},drop,1);
  const deref=b.add({tag:"Deref",region_scope:undefined,hir_id:undefined,value:undefined,arg:owned},wide,2);
  const scoped=b.add({tag:"Scope",region_scope,hir_id,value:constant},plain,3);
  const scopedArg=b.add({tag:"Scope",region_scope,hir_id,value:deref},wide,4);
  const lifetime=b.local_temp_lifetime();
  const values:string[]=[];
  values.push(b.as_local_operand(0,scoped).value.tag,b.as_operand(0,lifetime,owned,LocalInfo.Boring,NeedsTemporary.No).value.tag);
  if(plain.checks!==1||drop.checks)throw Error("drop query");
  for(const old of ["Boring","BlockTailTemp","FakeBorrow"] as const){
    b.initial={tag:old};
    const out=b.as_operand(0,lifetime,owned,{tag:"AggregateTemp"},NeedsTemporary.Maybe);
    if(!(out.value instanceof Move)||!(out.value.Move instanceof LocalPlace)||out.value.Move.projection.length!==0)throw Error("temporary operand");
    values.push(out.block+":"+b.local_decls.at(out.value.Move.local).value.tag);
  }
  values.push(b.as_local_call_operand(0,deref).value.tag);
  b.tcx.unsized=true;
  const result=b.as_local_call_operand(0,scopedArg);
  const op=result.value;
  if(!(op instanceof Move))throw Error("unsized call");
  const place=op.Move;
  if(!(place instanceof LocalPlace)||place.projection.length!==1)throw TypeError("place");
  if(place.projection[0]!==PlaceElem.Deref)throw TypeError("element");
  values.push(PlaceElem.Deref.tag,result.block+"",b.events.join(","));
  return {b,values,deref};
}
if(import.meta.main){
  const {b,values}=run();
  console.log(values.join(" "),b.tcx.checks);
  for(const s of b.cfg.rows[0])console.log(s.source_info.span.lo,s.kind.Coverage.Point.point_kind.tag);
}
