import {Pair} from "../src/compat";
import {Parameter,parameters_for,parameters_for_impl,setup_constraining_clauses,identify_constrained_generic_params}
  from "../output/rustc_hir_analysis/src/constrained_generic_params";
import type {ty,Ty,TyCtxt,Context}
  from "../output/rustc_hir_analysis/src/@constrained_generic_params";
import type {TypeVisitor} from "../output/rustc_type_ir/src/visit.visitor";

type Visitor=TypeVisitor<Context<void>>;
class Region implements ty.Region<void>{
  constructor(private index:number){}
  kind(){return {tag:0 as const,node:{index:this.index}};}
}
class Const implements ty.Const<void>{
  constructor(private index:number,private alias:boolean){}
  kind(){return {tag:this.alias?"Alias" as const:"Param" as const,data:{index:this.index}};}
  visit_with(v:Visitor){v.visit_const(this);}
  super_visit_with(v:Visitor){if(this.alias)v.visit_const(new Const(this.index,false));}
}
class Type implements Ty<void>,ty.TraitRef<void>{
  constructor(private index:number,private role:"Param"|"Tuple"|"Alias"="Param",private id=0){}
  kind(){return {tag:this.role,param:{index:this.index},kind:{tag:"Opaque" as const}};}
  eq(other:ty.TraitRef<void>):boolean{return other instanceof Type&&this.id===other.id&&this.index===other.index;}
  trait_ref(){return this;}
  visit_with(v:Visitor){v.visit_ty(this);}
  super_visit_with(v:Visitor){
    if(this.role!=="Param"){
      v.visit_ty(new Type(this.index));
      v.visit_region(new Region(8));
      v.visit_const(new Const(9,false));
      v.visit_const(new Const(10,true));
    }
  }
}
class Clause implements ty.Clause<void>{
  constructor(private key:number,private value:number,private trait:number){}
  kind(){
    const projection={projection_term:new Type(this.key,"Param",this.trait),term:new Type(this.value)};
    const tag=this.key<0?"Trait" as const:"Projection" as const;
    return {skip_binder(){return {tag,projection};}};
  }
}
function keys(values:readonly Parameter[]){
  const ids:number[]=[];
  for(const p of values)ids.push(p._0);
  return ids.join(",");
}
function spans(values:readonly Pair<Clause,bigint>[]){
  const ids:bigint[]=[];
  for(const row of values)ids.push(row.second);
  return ids.join(",");
}
let expanded=0;
const tcx:TyCtxt<void>={expand_free_alias_tys(value){expanded++;return value;}};
const root=new Type(0,"Tuple"),alias=new Type(1,"Alias"),tr=new Type(0,"Param",1);
console.log(keys(parameters_for(tcx,root,false)));
console.log(parameters_for(tcx,alias,false).length,keys(parameters_for(tcx,alias,true)),expanded);
const inputs=parameters_for_impl(tcx,root,tr);
console.log(inputs.contains(new Parameter(8)),inputs.contains(new Parameter(0)));
function entry(from:number,to:number,parent:number,span:bigint){return new Pair(new Clause(from,to,parent),span);}
const clauses:Pair<Clause,bigint>[]=[
  entry(2,3,0,13n),entry(1,2,0,12n),entry(-1,10,0,99n),
  entry(0,4,1,14n),entry(0,1,0,11n),entry(5,6,0,16n),entry(6,5,0,15n)
];
identify_constrained_generic_params(tcx,{clauses},tr,inputs);
console.log(spans(clauses),inputs.contains(new Parameter(3)),inputs.contains(new Parameter(4)));
const next=parameters_for_impl(tcx,root,null);
setup_constraining_clauses(tcx,clauses,tr,next);
console.log(spans(clauses),next.contains(new Parameter(3)),next.contains(new Parameter(5)));
