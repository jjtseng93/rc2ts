// Derive a typed discriminator, a matcher and fixed-layout factories from
// the same tuple enum. Never share a property between unrelated payloads.
// This lets Native AOT retain the receiver of each nested trait call.
import {inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {variants} from "./record-fields";
import type {RecordScope} from "./record-index";
import {need} from "./traversal-model";

type Field={name:string;type:string};
export type Patterns=Map<string,Field[]>;
const types=new Map<string,[string,string]>([
  ["I::AdtDef",["def","AdtDef<I>"]],["I::Ty",["ty",'I["Ty"]']],
  ["I::GenericArgs",["args",'I["GenericArgs"]']],["I::Tys",["ts","Tys<I>"]],
  ["I::BoundExistentialPredicates",["pr","{principal_def_id():Identifier<I>|null}"]],
  ["UintTy",["uint","UintTy"]],["IntTy",["int","IntTy"]],["FloatTy",["float","FloatTy"]],
  ["Mutability",["mut","Mutability"]],["ty::Binder<I,I::GenericArgs>",["ba","BoundArgs<I>"]],
  ["ty::Binder<I,FnSigTys<I>>",["sig","Signature<I>"]],["UnsafeBinderInner<I>",["ub",'{skip_binder():I["Ty"]}']],
  ["AliasTy<I>",["alias","AliasTy<I>"]],["IsRigid",["rigid","0|1"]],["Const<I>",["len","Const<I>"]],
  ["InferTy",["inf","InferTy"]],["I::Pat",["pt","Interned"]],["Region<I>",["reg","Interned"]],
  ["I::ParamTy",["pm","Interned"]],["I::ErrorGuaranteed",["err","Interned"]],["FnHeader<I>",["hdr","Interned"]],
  ["ty::PlaceholderType<I>",["ph","Interned"]],["ty::BoundTy<I>",["bt","Interned"]],["BoundVarIndexKind",["idx","Interned"]],
  ...["Foreign","Function","Closure","CoroutineClosure","Coroutine"].map(k=>["I::"+k+"Id",["id","Identifier<I>"]] as [string,[string,string]]),
]);
export function patterns(s:RecordScope){
  const owner=definition(s,"ty::TyKind","enum","rustc_type_ir::ty_kind");
  const d=owner.source().items.get("TyKind")!;
  const {body}=read(d.row.slice(d.start),"enum TyKind<I:Interner> @@body");
  const kinds:Patterns=new Map();
  const payloads=new Map([
    ["Bool",""],
    ["Char",""],
    ["Int","IntTy"],
    ["Uint","UintTy"],
    ["Float","FloatTy"],
    ["Adt","I::AdtDef,I::GenericArgs"],
    ["Foreign","I::ForeignId"],
    ["Str",""],
    ["Array","I::Ty,Const<I>"],
    ["Pat","I::Ty,I::Pat"],
    ["Slice","I::Ty"],
    ["RawPtr","I::Ty,Mutability"],
    ["Ref","Region<I>,I::Ty,Mutability"],
    ["FnDef","I::FunctionId,ty::Binder<I,I::GenericArgs>"],
    ["FnPtr","ty::Binder<I,FnSigTys<I>>,FnHeader<I>"],
    ["UnsafeBinder","UnsafeBinderInner<I>"],
    ["Dynamic","I::BoundExistentialPredicates,Region<I>"],
    ["Closure","I::ClosureId,I::GenericArgs"],
    ["CoroutineClosure","I::CoroutineClosureId,I::GenericArgs"],
    ["Coroutine","I::CoroutineId,I::GenericArgs"],
    ["CoroutineWitness","I::CoroutineId,I::GenericArgs"],
    ["Never",""],
    ["Tuple","I::Tys"],
    ["View","I::AdtDef,I::GenericArgs,I::Ty"],
    ["Alias","IsRigid,AliasTy<I>"],
    ["Param","I::ParamTy"],
    ["Bound","BoundVarIndexKind,ty::BoundTy<I>"],
    ["Placeholder","ty::PlaceholderType<I>"],
    ["Infer","InferTy"],
    ["Error","I::ErrorGuaranteed"],
  ]);
  for(const [name,v] of variants(inside(body))){
    need(!v.fields&&payloads.get(name)===(v.tuple??[]).map(x=>x.join("")).join(","),"unexpected type constructor "+name);
    const fields:Field[]=[];
    for(const arg of v.tuple??[]){
      const slot=types.get(arg.join(""));
      need(slot&&!fields.some(f=>f.name===slot[0]),"typed tuple slot "+arg.join(""));
      fields.push({name:slot[0],type:slot[1]});
    }
    kinds.set(name,fields);
  }
  need(payloads.size===kinds.size,"missing type constructor");
  return kinds;
}

export function matching(kinds:Patterns){
  const tags:Row=[],arms:Row=[],data:Row=[],sig:Row=[],ctors:Row=[],slots=new Set<string>();
  for(const [name,fields] of kinds){
    const tag=JSON.stringify(name),names=fields.map(f=>f.name),decls=fields.map(f=>"readonly "+f.name+":"+f.type);
    tags.push(name+"="+tag);
    names.forEach(k=>slots.add(k));
    data.push("{readonly tag:"+tag+";"+decls.join(";")+"}");
    arms.push("        case "+tag+":return arms."+name+"("+names.map(n=>"k."+n).join(",")+");");
    const params=fields.map(f=>f.name+":"+f.type).join(",");
    sig.push("    "+name+"("+params+"):R;");
    ctors.push("    static "+name+"<I extends Interner<I>>("+params+"):TyKind<I>{return Object.assign(new TagData("+tag+"),{"+names.join(",")+"})}");
  }
  return `export const ${tags.join(",\n    ")};
export type TyKind<I extends Interner<I>>=
    ${data.join("\n    | ")};
export function match<I extends Interner<I>,R>(k:TyKind<I>,arms:{
${sig.join("\n")}
}):R{
    switch(k.tag){
${arms.join("\n")}
    }
}
export class TagData<const K extends string>{
    private constructor(readonly tag:K){}
${[...slots].map(k=>"    "+k+":unknown=null;").join("\n")}
${ctors.join("\n")}
}
`;
}

export function unaryTags(row:Row){
  const tags=new Map<string,string>(),constructors:Row=[];
  const types=new Set(["DefId","ty::IntTy","ty::UintTy","ty::FloatTy","Mutability","usize"]);
  for(const [name,v] of variants(inside(row))){
    const type=v.tuple?.[0]?.join("")??"";
    need(!v.fields&&(!v.tuple||v.tuple.length===1&&types.has(type)),"simple tag");
    tags.set(name,type.replace("::","."));
    const tag=JSON.stringify(name),input=type.replace("DefId","D").replace("ty::","").replace("usize","number");
    constructors.push("    "+name+(!type?":new Simple("+tag+",null,null)":(type==="DefId"?"<D>":"")+"(a:"+input+"){return new Simple("+tag+(type==="DefId"?",a,null)}":",null,a)}"))+",");
  }
  const scalar=[...tags].filter(([,t])=>t&&t!=="DefId").map(([k])=>JSON.stringify(k)).join("|")||"never";
  const api=`export type Variant<F extends Record<string,unknown[]>>={
    [K in keyof F]:F[K] extends [infer A]?K extends ${scalar}?{tag:K;value:A}:{tag:K;a:A}:{tag:K}
}[keyof F];
class Simple<const K extends string,T,N>{constructor(readonly tag:K,readonly a:T,readonly value:N){}}
export const SimplifiedTypeTag={${[...tags.keys()].map(k=>k+":"+JSON.stringify(k)).join(",")}} as const;
export const SimplifiedType={
${constructors.join("\n")}
};
`;
  return {tags,api};
}
