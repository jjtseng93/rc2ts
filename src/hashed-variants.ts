import {implementationItems} from "./associated-impl-syntax";
import {boundDebug} from "./bound-debug";
import {inside,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {renderDebug,renderStable,variantTables,type Fields} from "./hash-matches";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {quotedIndices} from "./quoted-indices";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";

type Resolver=Pick<ResolveUse,"recordIndex"|"deriveType"|"isDerive">;
function hashInputs(scope:RecordScope,resolve:Resolver,imports:Use[],name:string){
  const paths=["std::fmt","derive_where::derive_where",
    ...["StableHash","StableHashCtxt","StableHasher"].map(k=>"rustc_data_structures::stable_hash::"+k),
    ...["Decodable_NoContext","Encodable_NoContext","StableHash"].map(k=>"rustc_macros::"+k),
    "rustc_type_ir_macros::GenericTypeVisitable","self::"+name,
    ...["BoundRegion","BoundVarIndexKind","Interner","LateParamRegion","PlaceholderRegion"].map(k=>"crate::"+k)];
  need(imports.length===paths.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&!u.vis&&
    (i===9?u.glob:!u.glob&&u.local===u.path.at(-1))),"variant imports");
  const specs=imports.map((u,i)=>{
    if(![1,5,6,7,8].includes(i))return "";
    const b=scope.find(u.path),dep=resolve.deriveType?.(u);
    need(b?.kind==="macro"&&b.owner.id===u.path[0]&&dep&&dep.name===u.local&&dep.attribute===(i===1)&&
      (i===1||resolve.isDerive?.(u.local,[])),"verified derive "+u.local);
    return JSON.stringify(dep.spec);
  });
  need(specs[5]===specs[6]&&specs[6]===specs[7],"common derive origin");
  const ir=definition(scope,"Interner","trait","rustc_type_ir::interner");
  signature(ir,"type EarlyParamRegion:ParamLike+RegionName<Self>;");
  const binder=definition(scope,"BoundRegion","struct","rustc_type_ir::binder");
  signature(binder,"impl<I:Interner> core::fmt::Debug for BoundRegion<I>");
  definition(scope,"PlaceholderRegion","type",binder.id);
  signature(binder,"pub type PlaceholderRegion<I>=ty::Placeholder<I,BoundRegion<I>>;");
  signature(definition(scope,"LateParamRegion","struct","rustc_type_ir::sty"),"impl<I:Interner> fmt::Debug for LateParamRegion<I>");
  const stable=definition(scope,"StableHash","trait","rustc_data_structures::stable_hash");
  definition(scope,"StableHashCtxt","trait",stable.id);
  const hasher=scope.find(["StableHasher"]);
  need(hasher?.owner.registry&&hasher.fixedAlias&&hasher.owner.id==="rustc_stable_hash::hashers"&&
    hasher.name==="StableSipHasher128","stable hasher alias");
  signature(stable,"pub trait StableHash {fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
  signature(stable,"fn stable_hash_controls(&self)->StableHashControls;");
  signature(stable,"impl_stable_traits_for_int!(u8,write_u8);");
  signature(stable,"fn stable_hash<Hcx>(&self,_:&mut Hcx,hasher:&mut StableHasher){hasher.$write_ty_method(*self);}");
  // StableHash derives use the syntactic ordinal, not the discriminant
  // of the outer enum. Only emit the U8 adapter for that verified arm.
  const macros=scope.find(["rustc_macros","StableHash"])!.owner;
  signature(macros,"[StableHash,attributes(stable_hash)]=>stable_hash::stable_hash_derive");
  const derive=macros.child("stable_hash");
  signature(derive,"let discriminant=stable_hash_discriminant(&mut s);");
  signature(derive,`1..=256=>{
    for (discriminant,variant) in (0u8..).zip(s.variants()){
      let pat=variant.pat();
      quote!{#pat=>#discriminant.stable_hash(__hcx,__hasher),}.to_tokens(&mut match_arms);
    }
  }`);
  need(["write","panic","Eq"].every(t=>scope.prelude(t)),"enum prelude");
  return specs;
}

export function hashedVariants(tokens:Row,resolve:Resolver){
  if(!resolve.recordIndex||!["newtype_index","derive_where","debug_bound_var","StableHasher","GenericTypeVisitable"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","impl","!"]);
  need(plan&&plan.items.map(it=>it.kind).join()==="rustc_index,enum,impl,impl,impl","indexed hash family");
  const {items,notes,groups}=plan,[inv,decl,eq,fmt,hash]=items;
  const ctx=resolve.recordIndex(),scope=ctx.scope;
  const input=read(inv.d.row,"rustc_index::newtype_index!@@body").body;
  const quoted=quotedIndices(ctx,["rustc_index","newtype_index"],[input],true),index=quoted.parts[0];
  const idx=index.name,debug=stringToken(index.debug);
  need(!index.constants.length&&debug&&input.includes("gate_rustc_only"),"encoded variable index");
  const {row,attrs,start}=decl.d;
  const head=read(row.slice(start-1),"pub enum @name<@p:Interner>@@variants");
  const p=typeName(head.p[0]),name=typeName(head.name[0]);
  const specs=hashInputs(scope,resolve,groups.flat(),name);
  need(attrs.length===3&&shape(attrs[0],"derive_where(Clone,Copy,Hash,PartialEq;"+p+":Interner)")&&
    shape(attrs[1],"derive(GenericTypeVisitable)")&&shape(attrs[2],"derive(Encodable_NoContext,Decodable_NoContext)"),
    "variant derives");
  distinct([name,p,idx,"U8","R","Variant","Eq","match","matchHash","fmt","write","self","source",
    "Arms","StableHash","StableHashCtxt","StableHasher","BoundRegion","BoundVarIndexKind","Interner",
    "LateParamRegion","PlaceholderRegion","stable_hash","debug_bound_var"]);
  const bound=boundDebug(ctx),fields:Fields=new Map();
  const types=new Map([[idx,idx],["BoundVarIndexKind","BoundVarIndexKind"],
    ...["EarlyParamRegion","ErrorGuaranteed"].map(t=>[p+"::"+t,p+'["'+t+'"]'] as const),
    ...["BoundRegion","LateParamRegion","PlaceholderRegion"].map(t=>[t+"<"+p+">",t+"<"+p+">"] as const)]);
  const api=JSON.stringify(ctx.relative(scope,"api")),target=name+"<"+p+">";
  const lines=[
    'import {fmt,write,match,matchHash,U8} from '+api+";",
    'import type {derive_where} from '+specs[1]+";",
    'import {debug_bound_var} from '+JSON.stringify(bound.path)+";",
    'import type {StableHash,StableHashCtxt,StableHasher} from '+api+";",
    'import type {Decodable_NoContext,Encodable_NoContext} from '+specs[5]+";",
    'import type {GenericTypeVisitable} from '+specs[8]+";",
    'import {BoundRegion,BoundVarIndexKind,Interner,LateParamRegion,PlaceholderRegion,Variant,Eq,'+name+'} from '+api+";",
    ...notes(inv.at+inv.d.row.length),
    'import {'+idx+'} from '+JSON.stringify(quoted.path)+";",
    'export {'+idx+', '+name+'};',"",
    ...notes(decl.at+1),...attrs.map(a=>attributeComment(["#","[",...a,"]"])),
    "export type "+name+"<"+p+" extends Interner> = Variant<{",
  ];
  const body=inside(head.variants);
  need(!body.includes("#"),"unannotated tuple cases");
  let cursor=row.indexOf("{")+1;
  const entries=parts(body);
  for(const [id,v] of variants(body)){
    need(!v.fields&&(!v.tuple||v.tuple.length===1||v.tuple.length===2)&&
      !["constructor","__proto__","tag","self","arms","$shape"].includes(id),"plain tuple");
    const slots=(v.tuple??[]).map(t=>{
      const key=t.join(""),type=types.get(key);
      need(type,"unsupported "+key);return type;
    });
    cursor+=entries[fields.size].length+1;
    fields.set(id,slots);
    lines.push(...notes(decl.at+cursor).map(t=>"    "+t),"    "+id+": ["+slots.join(", ")+"],");
  }
  const base="impl<"+p+":Interner>";
  read(eq.d.row,base+"Eq for "+target+"{}");
  const display=read(fmt.d.row,base+"fmt::Debug for "+target+"{fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{match self @@body}}");
  const f=typeName(display.f[0]),d=renderDebug(display.body,fields,f,idx,debug);
  lines.push("}>;","",...notes(fmt.at+1),"type impl"+name+"<"+p+" extends Interner>=Eq<"+target+">;","",
    "export function fmt"+name+"<"+p+" extends Interner>(self:"+target+","+f+":fmt.Formatter):fmt.Result{",
    ...notes(hash.at),"    return match(self,{",...d.out,"    });","}","");
  const m=read(hash.d.row,base+"StableHash for "+target+" where "+p+"::EarlyParamRegion:StableHash,"+
    p+"::DefId:StableHash,"+p+`::Symbol:StableHash,{
      #[inline] fn stable_hash<@g:StableHashCtxt>(&self,@h:&mut @g,@w:&mut StableHasher){
        #[derive(StableHash)] enum @tag @@tags
        match self @@body
      }
    }`);
  const [g,h,w,tag]=[m.g,m.h,m.w,m.tag].map(t=>typeName(t[0]));
  distinct([p,g,h,w,tag,"U8","matchHash","self","StableHasher","StableHashCtxt","Interner"]);
  const stable=renderStable(m.body,fields,idx,debug,m.tags,tag,h,w);
  lines.push(...notes(Infinity),
    "export function stable_hash<"+p+" extends Interner & {EarlyParamRegion:StableHash,DefId:StableHash,Symbol:StableHash},"+
      g+" extends StableHashCtxt>(self:"+target+","+h+":"+g+","+w+":StableHasher){",...stable.out,"}","");
  ctx.provide(scope,"api",`import type * as source from "${ctx.relative(scope)}"
import type {${idx}} from "${quoted.path}"
import type {BoundVarIndexKind as Index} from "${bound.data}"
import type {Arms} from "@rc2ts/host"
import {debug_fmt as fmt} from "@rc2ts/collections"
export {debug_fmt as fmt, write_debug as write} from "@rc2ts/collections"
export type Variant<T>={[K in keyof T]:{tag:K}&{[P in K]:T[K]}}[keyof T] & {readonly $shape?:T}
export interface StableHashCtxt {stable_hash_controls():unknown}
export interface StableHasher {write_u8(n:number):void; write_u32(n:number):void}
export interface StableHash {stable_hash(hcx:StableHashCtxt,hasher:StableHasher):void}
export type BoundVarIndexKind=Index & StableHash
export class U8 implements StableHash{
    constructor(private id:number){}
    stable_hash(_hcx:StableHashCtxt,hasher:StableHasher){hasher.write_u8(this.id)}
}
export type Eq<T>={readonly Eq:T}
export interface Interner{
    EarlyParamRegion:fmt.Debug
    ErrorGuaranteed:object
    DefId:unknown
    Symbol:unknown
}
interface Region<I,N> extends fmt.Debug,StableHash{readonly interner?:I;readonly rust_type:N}
export type BoundRegion<I>=Region<I,"BoundRegion">
export type LateParamRegion<I>=Region<I,"LateParamRegion">
export type PlaceholderRegion<I>=Region<I,"PlaceholderRegion">
${variantTables(name,p,fields,d.order,stable.order)}
`);
  return lines.join("\n");
}
