import {implementationItems,type Entry} from "./associated-impl-syntax";
import {boundDebug} from "./bound-debug";
import {inside,read} from "./choice-head";
import {aliasArms} from "./const-alias-arms";
import {constInputs} from "./const-variant-inputs";
import {branchAccess,constDebug,numericCases} from "./const-variant-methods";
import type {Fields} from "./hash-matches";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {quotedIndices} from "./quoted-indices";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function tupleFamily(entry:Entry,name:string,form:string,notes:(at:number)=>Row,allowed:Row){
  const {row,start}=entry.d;
  const generic=name!=="InferConst";
  const t=read(row.slice(start-1),"pub enum "+name+(generic?"<I:Interner>":"")+"@@body");
  const lines=["export type "+name+(generic?"<I extends Interner>":"")+" = "+form+"<{"];
  const body=inside(t.body),entries=parts(body),fields:Fields=new Map();
  let cursor=entry.at+row.indexOf("{")+1;
  need(!body.includes("#"),"tuple data fields");
  for(const [key,v] of variants(body)){
    need(!v.fields&&(!v.tuple||v.tuple.length>0&&v.tuple.length<=(form==="Variant"?2:1))&&!["tag","__proto__","constructor","$shape"].includes(key),"tuple variants");
    const args=(v.tuple??[]).map(tokens=>{
      const value=tokens.join("");
      need(allowed.includes(value),"unsupported tuple payload "+value);
      return value.replace(/^I::(\w+)$/,'I["$1"]').replaceAll("::",".");
    });
    cursor+=entries[fields.size].length+1;
    fields.set(key,args);
    lines.push(...notes(cursor).map(t=>"    "+t),"    "+key+":["+args.join(", ")+"],");
  }
  need(fields.size,"tuple enum");
  return {fields,lines:[...lines,"}>"]};
}

export function constVariants(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["newtype_index","StableHasher","derive_where","debug_bound_var","debug_assert_alias_term_args_compatible"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["enum","impl","type","!"]);
  need(plan&&plan.items.map(e=>e.kind).join()==="enum,impl,impl,impl,enum,impl,rustc_index,enum,impl,impl,type,enum,enum,impl,enum","constant data family");
  const {notes,items,groups}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const macros=["Decodable_NoContext","Encodable_NoContext","StableHash","StableHash_NoContext"];
  const derives=["GenericTypeVisitable","Lift_Generic","TypeFoldable_Generic","TypeVisitable_Generic"];
  const imports=groups.flat(),paths=["std::fmt","derive_where::derive_where",
    ...["StableHash","StableHashCtxt","StableHasher"].map(k=>"rustc_data_structures::stable_hash::"+k),
    ...macros.map(k=>"rustc_macros::"+k),...derives.map(k=>"rustc_type_ir_macros::"+k),
    "crate","crate::AliasConst","crate::BoundVarIndexKind","crate::Interner"];
  need(imports.length===paths.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&!u.glob&&
    (i===13?u.selfImport&&u.local==="ty":u.local===u.path.at(-1)))&&s.find(["ty"])?.owner.id==="rustc_type_ir","constant family imports");
  const specs=imports.map((u,i)=>{
    if(i!==1&&(i<5||i>=13))return "";
    const dep=resolve.deriveType?.(u),b=s.find(u.path);
    need(b?.kind==="macro"&&b.owner.id===u.path[0]&&dep&&dep.name===u.local&&dep.attribute===(i===1)&&
      (i===1||resolve.isDerive?.(u.local,[])),"verified derive "+u.local);
    return JSON.stringify(dep.spec);
  });
  need(specs.slice(5,9).every(v=>v===specs[5])&&specs.slice(9,13).every(v=>v===specs[9])&&s.primitive("u32")&&
    ["Eq","write","panic","Option","Some","None","Into","Result","cfg"].every(t=>s.prelude(t)),"macro sources");
  const attr=(i:number,...syntax:string[])=>{
    const d=items[i].d;
    need(d.vis==="pub"&&d.attrs.length===syntax.length&&d.attrs.every((a,j)=>shape(a,syntax[j])),"variant derive "+i);
    return [...notes(items[i].at+1),...d.attrs.map(a=>attributeComment(["#","[",...a,"]"]))];
  };
  const inv=read(items[6].d.row,"rustc_index::newtype_index!@@body").body;
  const quoted=quotedIndices(ctx,["rustc_index","newtype_index"],[inv],true),index=quoted.parts[0];
  const debug=stringToken(index.debug);
  need(index.name==="ConstVid"&&!index.constants.length&&debug&&inv.includes("gate_rustc_only")&&!inv.includes("stable_hash"),"variable index");
  const bound=boundDebug(ctx),api=JSON.stringify(ctx.relative(s,"api"));
  const out=[
    "import {fmt,write,ty,Variant,Eq,u32,Cases,Scalar,Result,Option,Some,None,_use_alias_new_instead,panic} from "+api,
    "import {derive_where} from "+specs[1],
    "import {StableHashCtxt,StableHasher} from "+api,
    "import {Decodable_NoContext,Encodable_NoContext,StableHash_NoContext} from "+specs[5],
    "import {"+derives.join(", ")+"} from "+specs[9],
    "import {AliasKind,AliasConst,BoundVarIndexKind,Interner,AliasConstKind,match,debug_assertions,ValTreeKind,InferConst,alias} from "+api,
    "import {debug_bound_var} from "+JSON.stringify(bound.path),
    'import { ConstVid } from "'+quoted.path+'"',"export { ConstVid }","",
  ];
  const codec="derive(Encodable_NoContext,Decodable_NoContext,StableHash_NoContext)";
  out.push(...attr(0,"derive_where(Clone,Copy,Hash,PartialEq;I:Interner)","derive(GenericTypeVisitable)",codec));
  const kinds=tupleFamily(items[0],"ConstKind","Variant",notes,[
    "I::ParamConst","InferConst","BoundVarIndexKind","ty::BoundConst<I>","ty::PlaceholderConst<I>",
    "ty::IsRigid","ty::AliasConst<I>","I::ValueConst","I::ErrorGuaranteed","I::ExprConst",
  ]);
  read(items[1].d.row,"impl<I:Interner>Eq for ConstKind<I>{}");
  const display=constDebug(items[2].d.row,kinds.fields);
  out.push(...kinds.lines,"",...notes(items[2].at),"type implConstKind<I extends Interner>=Eq<ConstKind<I>>",
    ...notes(items[3].at),...display.out,"");
  const aliases=aliasArms(ctx,items[4].d.row.slice(items[4].d.start-1),items[3].d.row,items[5].d.row);
  out.push(...notes(items[4].at),aliases.constructor,"",
    ...attr(4,"derive_where(Clone,Copy,Hash,PartialEq,Debug;I:Interner)",
      "derive(TypeVisitable_Generic,GenericTypeVisitable,TypeFoldable_Generic,Lift_Generic)",codec),
    ...notes(items[5].at),aliases.header,...notes(items[6].at),aliases.methods,"",
    ...attr(7,"derive(Copy,Clone,Eq,PartialEq,PartialOrd,Ord,Hash)","derive(Encodable_NoContext,Decodable_NoContext)"));
  const scalar=tupleFamily(items[7],"InferConst","Scalar",notes,[index.name,"u32"]);
  const number=numericCases(items[8].d.row,items[9].d.row,scalar.fields,index.name,debug);
  out.push(...scalar.lines,...notes(items[9].at),...number.display,...notes(items[10].at),...number.stable,"");
  read(items[10].d.row,"pub type ConstEvalResult<I>=Result<<I as Interner>::ValTree,ConstEvalErr<I>>;");
  out.push(...notes(items[11].at),'export type ConstEvalResult<I extends Interner>=Result<I["ValTree"],ConstEvalErr<I>>',
    ...attr(11,"derive_where(Clone,Copy,Debug;I:Interner)"),
    ...tupleFamily(items[11],"ConstEvalErr","Cases",notes,["I::Ty","I::ErrorGuaranteed"]).lines,"",
    ...attr(12,"derive_where(Clone,Copy,Debug,Hash,Eq,PartialEq;I:Interner)",
      "derive(TypeVisitable_Generic,TypeFoldable_Generic,GenericTypeVisitable)","derive(Decodable_NoContext,Encodable_NoContext,StableHash_NoContext)"));
  const trees=tupleFamily(items[12],"ValTreeKind","Cases",notes,["I::ScalarInt","I::Consts"]);
  out.push(...trees.lines,...notes(items[14].at),...branchAccess(items[13].d.row,trees.fields),"",
    ...attr(14,"derive(Copy,Clone,PartialEq,Eq,Hash,Debug)","derive(Encodable_NoContext,Decodable_NoContext,StableHash)"));
  const last=items[14].d,body=read(last.row.slice(last.start-1),"pub enum @name@@body");
  out.push("export enum "+typeName(body.name[0])+"{");
  let cursor=items[14].at+last.row.indexOf("{")+1;
  for(const row of parts(inside(body.body))){
    need(row.length===1,"unit case");
    out.push(...notes(cursor+1).map(t=>"    "+t),"    "+typeName(row[0])+",");
    cursor+=2;
  }
  constInputs(ctx,aliases,bound.data,resolve.cfg?.has("debug_assertions")??true,
    kinds.fields,[...trees.fields.keys()],[...scalar.fields.keys()],display.capture);
  return [...out,"}",...notes(Infinity),""].join("\n");
}
