// Constructor projections for predicates using an interner whose specific
// IDs are all DefId. The conversion into DefId is an identity only there.
import {basename} from "node:path";
import {bind,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import type {RecordIndex,RecordScope} from "./record-index";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

export function argumentConstructors(ctx:RecordIndex,tcx:RecordScope,names:string[]){
  const impl=tcx.child("impl_interner");
  need(impl,"Interner implementation");
  const api=definition(impl,"Interner","trait","rustc_type_ir::interner");
  definition(impl,"DefId","struct","rustc_span::def_id");
  definition(impl,"TyCtxt","struct",tcx.id);
  signature(impl,"impl<'tcx> Interner for TyCtxt<'tcx>{");
  for(const [key,value] of [["DefId","DefId"],["TraitId","DefId"],["TraitAssocTermId","DefId"],
    ["GenericArgs","ty::GenericArgs<'tcx>"],["Term","ty::Term<'tcx>"]])signature(impl,"type "+key+"="+value+";");
  for(const key of ["debug_assert_args_compatible","debug_assert_existential_args_compatible"])
    signature(api,"fn "+key+"(self,def_id:Self::DefId,args:Self::GenericArgs);");

  const source:string[]=["use crate::Interner;"],lines:string[]=[],labels:string[]=[];
  let owner:RecordScope|undefined;
  for(const name of names){
    const pred=definition(ctx.scope,"ty::"+name,"type","rustc_middle::ty::predicate");
    definition(pred,"TyCtxt","struct",tcx.id);
    signature(pred,"pub type "+name+"<'tcx>=ir::"+name+"<TyCtxt<'tcx>>;");
    const ir=definition(pred,"ir::"+name,"struct","rustc_type_ir::predicate");
    need(!owner||owner===ir,"same constructor provider");
    owner=ir;
    definition(ir,"Interner","trait",api.id);
    const src=ir.source(),d=src.items.get(name);
    need(d?.vis==="pub","public argument record");
    const term=d.row.includes("term"),id=term?"TraitAssocTermId":"TraitId";
    const fields=read(d.row.slice(d.start),"struct "+name+"<@i:Interner>{pub def_id:@i::"+id+",pub args:@i::GenericArgs,"+
      (term?"pub term:@i::Term,#[derive_where(skip(Debug))]":"")+"@guard:(),}");
    const i=fields.i[0],guard=fields.guard[0],header="impl<@i:Interner>"+name+"<@i>";
    const block=src.implementations.find(d=>bind(d.row,header+"@@body",fields));
    need(block,"inherent argument methods");
    const at=block.row.indexOf("{");
    const ctor=[...members(block.row,at)].find(m=>m.row[m.start+1]==="new_from_args");
    need(ctor?.vis==="pub","public argument constructor");
    const a=read(ctor.row.slice(ctor.start),"fn new_from_args(@cx:@i,@id:@i::"+id+",args:@i::GenericArgs"+
      (term?",term:@i::Term,)->"+name+"<@i>":")->Self")+"{@cx.@check(@id.into(),args);Self{"+
      (term?"def_id,args,term,":"def_id:@id,args,")+"@guard:()}}",fields);
    const check=a.check[0],cx=a.cx[0],k=a.id[0];
    need((!term||k==="def_id")&&["debug_assert_args_compatible","debug_assert_existential_args_compatible"].includes(check),
      "interner argument check");
    source.push(d.row.join(" "),block.row.slice(0,at+1).join(" "),ctor.row.join(" "),"}");
    const params=i+" extends Interner";
    const idType=i+'["'+id+'"]',args=i+'["GenericArgs"]';
    lines.push("export class "+name+"<"+params+"> {",
      "    def_id!: "+idType+";","    args!: "+args+";",
      ...(term?['    term!: '+i+'["Term"];']:[]),
      "    "+guard+"!: null;","    private constructor() {}",
      "    static new_from_args<"+params+">("+cx+": "+i+", "+k+": "+idType+", args: "+args+
        (term?', term: '+i+'["Term"]':"")+"): "+name+"<"+i+"> {",
      "        "+cx+"."+check+"("+k+", args);",
      "        return Object.assign(new "+name+"<"+i+">(), { "+(term?"def_id, args, term, ":"def_id: "+k+", args, ")+guard+": null })",
      "    }","}","");
    labels.push("    interface "+name+"<"+params+'> extends ty.'+name+'<'+i+'["$tcx"]> {}');
  }
  need(owner,"argument provider");
  // Opaque nominal types are exported by the existing helper interfaces.
  // Merge those labels into the classes without erasing their real fields.
  const input=ctx.inputs(owner,`import type * as ty from "types/rustc_middle/ty";
export interface Interner {
    readonly $tcx: unknown;
    readonly DefId: unknown;
    readonly TraitId: this["DefId"];
    readonly TraitAssocTermId: this["DefId"];
    readonly GenericArgs: unknown;
    readonly Term: unknown;
    debug_assert_args_compatible(id:this["DefId"],args:this["GenericArgs"]):void;
    debug_assert_existential_args_compatible(id:this["DefId"],args:this["GenericArgs"]):void;
}
declare module "./${basename(owner.file,".rs")}.args" {
${labels.join("\n")}
}
`);
  const ts=['import type { Interner } from "'+input+'";',...lines].join("\n"),rust=source.join("\n");
  const report=checkSimilarity(owner.id+"::new_from_args",rust,ts);
  return {ts,rust,report,spec:ctx.provide(owner,"args",ts)};
}
