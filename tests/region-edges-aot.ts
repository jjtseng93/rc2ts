import {IndexedConstraintEdges,EdgeDirection} from "../output/rustc_infer/src/infer/lexical_region_resolve/indexed_edges";
import {Constraint,ConstraintKind,RegionVid} from "../output/rustc_infer/src/infer/lexical_region_resolve/indexed_edges.inputs";
import * as ty from "../output/rustc_infer/src/infer/region_constraints/mod.outlives.inputs";
class Region{
  constructor(readonly id:number){}
  as_var(){if(this.id<0)throw Error("not a variable");return RegionVid.new(this.id);}
}
const a=new Region(0),b=new Region(1),fixed=new Region(-1);
const {Yes,No,Unreachable}=ty.VisibleForLeakCheck;
const origin={text:"推導🦀"};
const constraints:[Constraint<void>,{}][]=[
  [new Constraint(ConstraintKind.VarSubVar,a,b,No),10],
  [new Constraint(ConstraintKind.VarEqVar,b,a,Yes),11],
  [new Constraint(ConstraintKind.VarEqReg,b,fixed,Unreachable),origin],
  [new Constraint(ConstraintKind.RegEqReg,fixed,fixed,Yes),13],
  [new Constraint(ConstraintKind.RegSubReg,fixed,fixed,No),14],
  [new Constraint(ConstraintKind.VarSubReg,a,fixed,No),15],
  [new Constraint(ConstraintKind.RegSubVar,fixed,b,No),16],
];
const table=IndexedConstraintEdges.build_index(3,{constraints});
for(let dir of [EdgeDirection.Out,EdgeDirection.In]){
  for(let i=0;i<3;i++){
    let text="";
    for(let [c,o] of table.adjacent_edges(i,dir)){
      text+=" "+(o===origin?origin.text:String(o))+"/"+c.kind+"/"+c.visible_for_leak_check;
    }
    console.log(dir,i,text||"-");
  }
}
try{table.adjacent_edges(3,EdgeDirection.Out);}catch{console.log("outside");}
try{IndexedConstraintEdges.build_index(1,{constraints});}catch{console.log("short");}
try{IndexedConstraintEdges.build_index(0xffff_ffff,{constraints});}catch{console.log("max");}
try{table.adjacent_edges(0,999 as EdgeDirection);}catch{console.log("direction");}
