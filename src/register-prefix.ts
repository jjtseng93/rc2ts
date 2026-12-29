// Common resolution for classifiers that build a bounded register prefix
// and move flags into the resulting cast. Include both the caller's
// borrowed target and the standalone scalar projection in the check.
import {definition} from "./expansion-bridge";
import {contextAccessors} from "./payload-context";
import {arrayVector} from "./payload-vectors";
import {contract,ReceiverGraph} from "./receiver-contract";
import {resolve} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function registerPrefix(ctx:RecordIndex,extra:Record<"abi"|"root",Record<string,string[]>>,methods:string[],target?:string){
  const s=ctx.scope;
  const root=definition(s,"ComputeCallConv","trait","rustc_target::callconv");
  const layout=definition(s,"TyAndLayout","struct","rustc_abi::layout::ty");
  const abi=definition(s,"Size","struct","rustc_abi");
  for(const name of ["ArgAbi","CastTarget","Uniform"])definition(s,name,"struct",root.id);
  definition(s,"TyAbiInterface","trait",layout.id);
  for(const name of ["BackendRepr","Primitive","FieldsShape","Integer","Float","Numeric"])definition(s,name,"enum",abi.id);
  for(const key of ["abi","root"] as const)for(const [kind,items] of Object.entries(extra[key]))
    for(const name of items)definition(s,name,kind,key==="abi"?abi.id:root.id);
  definition(s,"HasDataLayout","trait",abi.id);
  definition(s,"Reg","struct",abi.id+"::callconv::reg");
  definition(s,"RegKind","enum",abi.id+"::callconv::reg");
  definition(s,"CanonAbi","enum",abi.id+"::canon_abi");
  for(const k of ["Some","None","Option","unreachable","Copy","Clone","Ord","Into","From","assert_eq","assert","matches"])
    need(s.prelude(k),"shadowed ABI prelude "+k);
  for(const key of ["u64","usize","u8","bool"])need(s.primitive(key),"shadowed ABI primitive "+key);
  const vec=s.find(["ArrayVec"]),flags=s.find(["ArgAttribute"]);
  need(vec&&arrayVector(vec)&&flags?.owner.id===root.id+"::attr_impl"&&flags.name==="ArgAttribute","ABI dependencies");
  const graph=new ReceiverGraph(ctx,contract(s.find(["ComputeCallConv"])!));
  if(target){
    definition(s,"HasTargetSpec","trait","rustc_target::spec");
    definition(s,target,"enum","rustc_target::spec");
    graph.accessors=contextAccessors(graph,new Map([["C",resolve(s,["HasTargetSpec"],new Map())]]));
  }
  const plan=[...graph.sections.values()].flatMap(p=>[p.output().ts,p.shared?.output().ts]).join("\n");
  for(const text of ["index_by_increasing_offset(): ExactSizeIterator<usize>","class Align extends Ord<u8>",
    "with_attrs(self: CastTarget, attrs: ArgAttributes)","from(value: ArgAttribute): ArgAttributes",
    "InReg:","prefix: ArrayVec<Reg, 8>","complex_number<C>","pass_indirectly_in_non_rustic_abis",...methods])
    need(plan.includes(text),"unverified ABI projection "+text);
  graph.publish();
}
