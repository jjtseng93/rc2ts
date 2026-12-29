// Constructor projections. Keep the ordinal and every payload, including
// unconstructed cases. Group each real owner separately for similarity.
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {payloadCases} from "./payload-inputs";
import {ProjectionImports} from "./projection-imports";
import {decl} from "./receiver-types";
import {structure,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {requireShape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {thinVector} from "./trait-constants";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

function publish(ctx:RecordIndex,owner:RecordScope,key:string,used:string[],items:Map<string,string>,header:Row,glob?:string){
  const {lines}=projectionUses(owner,new Map(used.map(id=>[id,{id,value:false}])),undefined,u=>{
    if(!glob)return;
    const match=owner.find([...u.path,glob]);
    return match&&sameBinding(match,owner.find([glob])!)?[glob]:undefined;
  });
  const out=header.slice();
  for(const [id,d] of owner.source().items){
    const text=items.get(id);
    if(!text)continue;
    lines.push(d.row.join(" "));
    out.push("",text);
    items.delete(id);
  }
  check(!items.size,"missing local constructor declaration");
  const ts=out.join("\n")+"\n";
  checkSimilarity(owner.id+"::"+key,lines.join("\n"),ts);
  return ctx.provide(owner,key,ts);
}

function ordinal(b:RecordBinding){
  const cases=payloadCases(b);
  check([...cases.values()].every(v=>!v.tuple&&!v.fields),"unit enum field");
  return "export enum "+b.name+" { "+[...cases.keys()].join(", ")+" }";
}

function zeroSpan(b:RecordBinding){
  const span=b.owner;
  signature(span,"pub struct Span(u64);");
  signature(span.find(["crate","BytePos"])?.owner,"impl Default for Span {fn default()->Self{DUMMY_SP}}");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  signature(span,"impl InlineCtxt {const PREFIX_VALUE:u32=0b0;");
  signature(span,"Some(Span(Self::PREFIX.set(Self::PREFIX_VALUE)|Self::LEN.set(len)|Self::CTXT.set(ctxt)|Self::LO.set(lo),))");
}

// Derive(Default) on a record of optional values, thin vectors, interned
// keys and packed spans. Each collection is allocated per instance.
export function defaults(ctx:RecordIndex,a:Capture){
  const {scope}=ctx,b=binding(scope,a.doc,"struct"),owner=b.owner;
  const uses=new ProjectionImports(ctx,owner),fields=structure(decl(b));
  check(fields?.size&&decl(b).attrs.some(t=>t[0]==="derive"&&t.includes("Default"))&&
    owner.prelude("Option")&&owner.prelude("Default")&&thinVector(owner.find(["ThinVec"]))&&owner.primitive("bool"),
    "derived record fields");
  const span=binding(scope,a.spanType,"struct"),map=binding(owner,"FxIndexMap","type");
  check(sameBinding(owner.find([a.spanType]),span)&&binding(owner,"Symbol").symbolType,"packed span and symbol");
  zeroSpan(span);
  const alias=decl(map);
  requireShape(alias.row.slice(alias.start),"type FxIndexMap<K,V>=indexmap::IndexMap<K,V,FxBuildHasher>;",a);
  check(map.owner.find(["FxHashSet"])?.hashSet,"indexed map hasher");
  const items=new Map<string,string>(),opaque=new Set<string>();
  let external:RecordBinding|undefined;
  function text(row:Row):string{
    const name=row[0];
    if(name==="("&&groupEnd(row,0)===row.length)return "["+parts(row.slice(1,-1)).map(text).join(", ")+"]";
    if(row.length>1){
      const g=parametersAt(row,1);
      check(g.end===row.length&&["FxIndexMap","Option","ThinVec"].includes(name)&&g.params.length===(name==="FxIndexMap"?2:1),"field wrapper");
      return name+"<"+g.params.map(text).join(", ")+">";
    }
    if(["Symbol",a.spanType,"bool"].includes(name))return name;
    const type=binding(owner,name);
    if(type.owner!==owner){
      check(!external||sameBinding(type,external),"multiple foreign payloads");
      external=type;
    }else if(type.kind==="enum")items.set(name,ordinal(type));
    else if(type.kind==="struct")opaque.add(name);
    else throw SyntaxError("unsupported field type "+name);
    return name;
  }
  const doc=["export class "+b.name+" {"];
  for(const f of fields.values()){
    check(f.vis==="pub"&&!f.initial&&f.name!=="default","default member");
    const init=f.type[0]==="Option"?"None":f.type[0]==="ThinVec"?"new ThinVec()":
      f.type.join("")==="FxIndexMap<Symbol,"+a.spanType+">"?"new Map()":f.type.join("")===a.spanType?"DUMMY_SP":undefined;
    check(init,"field default");
    doc.push("    "+f.name+": "+text(f.type)+" = "+init+";");
  }
  requireShape(fields.get(a.hidden)?.type??[],"Option<@spanType>",a);
  doc.push("    static default() { return new "+b.name+"(); }","}");
  items.set(b.name,doc.join("\n"));
  const flags=binding(scope,a.flags,"enum"),modes=binding(scope,a.modes,"enum");
  check(flags.owner===owner&&modes.owner===owner&&external&&opaque.size===1,"shared enum owner");
  items.set(flags.name,ordinal(flags));
  const rows=payloadCases(modes),values:Row=[];
  for(const v of rows.values()){
    check(!v.tuple,"unsupported tuple mode");
    const data=v.fields?"{ "+[...v.fields.values()].map(f=>f.name+": "+text(f.type)).join(", ")+" }":"[]";
    values.push(v.name+": "+data);
  }
  items.set(modes.name,"export enum "+modes.name+" { "+[...rows.keys()].join(", ")+" }\n"+
    "export type "+modes.name+"Value = Cases<{ "+values.join(", ")+" }, typeof "+modes.name+">;");
  const path=ctx.typeImport(owner,uses.route(a.spanType),true);
  check(ctx.typeImport(owner,uses.route("Symbol"),true)===path,"symbol import");
  const other=[...opaque][0],from=ctx.typeImport(owner,[other],true);
  uses.field([external.name],external);
  const foreign=uses.render().code;
  return publish(ctx,owner,b.name+".defaults",[a.spanType,"Symbol","ThinVec","FxIndexMap"],items,[
    ...foreign,'import { '+other+' } from "'+from+'";',
    'import { '+a.spanType+', Symbol } from "'+path+'";',
    'import { ThinVec } from "@rc2ts/collections";',
    'import { bool, Option, None, Cases } from "@rc2ts/compat";',
    "const DUMMY_SP = 0n as unknown as "+a.spanType+";",
    "type FxIndexMap<K, V> = Map<K, V>;"
  ],external.name);
}

export function levels(ctx:RecordIndex,a:Capture){
  const {scope}=ctx,b=binding(scope,a.record,"struct"),owner=b.owner;
  const level=binding(scope,a.levelType,"enum"),reason=binding(scope,a.reasonType,"enum");
  const code=(s:string)=>substitute(s,a),uses=new ProjectionImports(ctx,owner);
  check(level.owner===owner&&reason.owner===owner&&owner.prelude("Option")&&
    owner.primitive("bool")&&owner.primitive("u32")&&binding(owner,"Symbol").symbolType&&
    sameBinding(owner.find(["NonZero"]),scope.find(["NonZero"])!)&&
    /^(?:std|core)::num::(?:nonzero::)?NonZero$/.test(scope.find(["NonZero"])?.external??""),"record and level inputs");
  requireShape(decl(b).row.slice(decl(b).start),`struct @record{
    pub @level:@levelType,pub @feature:Symbol,pub @promotable:bool,
  }`,a);
  requireShape(decl(level).row.slice(decl(level).start),`enum @levelType{
    @unstable{@reason:@reasonType,@issue:Option<NonZero<u32>>,@implied:Option<Symbol>,@old:Option<Symbol>,@internal:bool,},
    @stable{@since:@sinceType,@allow:Option<(Symbol,Symbol)>,},
  }`,a);
  requireShape(decl(reason).row.slice(decl(reason).start),"enum @reasonType{@none,@default,@some(Symbol),}",a);
  const dep=ctx.typeImport(owner,[a.sinceType],true),sym=ctx.typeImport(owner,uses.route("Symbol"),true);
  const refs=ctx.inputs(owner,[
    'export type { Symbol } from "'+sym+'";',
    'export type { '+a.sinceType+' } from "'+dep+'";',""
  ].join("\n"));
  const items=new Map<string,string>([
    [b.name,code(`export type @record = {
    @level: Cases<Levels, typeof @levelType>,
    @feature: Symbol,
    @promotable: bool,
}`)],
    [level.name,code(`export enum @levelType { @unstable, @stable }
type Levels = {
    @unstable: {
        @reason: Cases<Reasons, typeof @reasonType>,
        @issue: Option<NonZero<u32>>,
        @implied: Option<Symbol>,
        @old: Option<Symbol>,
        @internal: bool,
    },
    @stable: {
        @since: @sinceType,
        @allow: Option<[Symbol, Symbol]>,
    },
};`)],
    [reason.name,code(`export enum @reasonType { @none, @default, @some }
type Reasons = { @none: [], @default: [], @some: { @some: Symbol } };`)]
  ]);
  return publish(ctx,owner,b.name+".levels",["NonZero","Symbol"],items,[
    'import { NonZero, Option, Cases, bool, u32 } from "@rc2ts/compat";',
    'import { Symbol, '+typeName(a.sinceType)+' } from "'+refs+'";'
  ]);
}
