// Records sharing an enum-valued field can forward inherent methods without
// allocating wrappers around every field. Keep the predicates together and
// check forwarding targets and return types against the actual impl.
import {implementationItems} from "./associated-impl-syntax";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import type {RecordScope} from "./record-index";
import type {ResolveUse} from "./use";

function methods(row:Row){
  const body=inside(row),values:Row[]=[],names=new Set<string>();
  for(let i=0;i<body.length;){
    const end=itemEnd(body,i+1);
    need(end>i&&body[i]==="pub"&&body[i+1]==="fn","unsupported receiver method");
    const name=memberName(body[i+2]);
    need(!names.has(name),"duplicate method");
    names.add(name);
    values.push(body.slice(i,end));
    i=end;
  }
  return values;
}

function predicates(a:Captures){
  const calls=new Map<string,string>(),lines:Row=[];
  for(const row of methods(a.predicates)){
    const test=bind(row,"pub fn @fn(&self)->bool{matches!(self,@levelType::@variant{..})}",a);
    const flag=bind(row,"pub fn @fn(&self)->bool{matches!(self,@levelType::@unstable{@internal:true,..})}",a);
    const b=test??flag??read(row,`pub fn @fn(&self)->Option<@sinceType>{match *self {
      @levelType::@stable{@since,..}=>Some(@since),@levelType::@unstable{..}=>None,
    }}`,a);
    need(!test||[a.stable[0],a.unstable[0]].includes(b.variant[0]),"unknown record variant");
    const ret=test||flag?"bool":print(b,"Option<@sinceType>");
    const expr=test?"matches(self, @levelType.@variant)":flag?"matches(self, @levelType.@unstable) && self.@internal":
      "self.tag === @levelType.@stable ? Some(self.@since) : None";
    calls.set(b.fn[0],ret);
    lines.push(print(b,"@fn(): "+ret+" { return "+expr+"; },"));
  }
  return {calls,ts:"export const impl = (self: "+a.levelType[0]+"Value) => ({\n"+indent(lines.join("\n"))+"\n})"};
}

function delegates(a:Captures,group:Row,owner:Row,calls:Map<string,string>){
  const lines:Row=[];
  for(const row of methods(group)){
    const call=bind(row,"pub fn @fn(&self)->@@@output{self.@level.@call()}",a);
    if(call){
      const ret=calls.get(call.call[0]);
      need(ret&&ret===call.output.join(""),"unsupported delegated signature");
      lines.push(print({...call,owner},"@fn: (self: @owner): "+ret+" => impl(self.@level).@call(),"));
      continue;
    }
    need(owner[0]===a.complete[0],"unsupported constructor owner");
    const from=bind(row,`pub fn @fn(@partial{@level,@feature,@flag}:@partial,@extra:bool,)->Self{
      Self{@extra,@level,@feature,@flag}
    }`,a);
    if(from){
      lines.push(print(from,`@fn({ @level, @feature, @flag }: @partial, @extra: bool) {
    return { @extra, @level, @feature, @flag }
},`));
      continue;
    }
    const b=read(row,`pub fn @fn(@extra:bool,@parent:@base)->Self{
      Self{@feature:@parent.@feature,@flag:false,@level:@parent.@level,@extra,}
    }`,a);
    need(b.parent[0]!==b.extra[0],"repeated parameter");
    lines.push(print(b,`@fn(@extra: bool, @parent: @base) {
    return {
        @feature: @parent.@feature,
        @flag: false,
        @level: @parent.@level,
        @extra,
    };
},`));
  }
  return "export const "+owner[0]+" = {\n"+indent(lines.join("\n"))+"\n}";
}

function recordPlan(tokens:Row,s:RecordScope){
  if(!["NonZero","RustcVersion","PrintAttribute","concat","matches","Some","None"].every(x=>tokens.includes(x)))return;
  const plan=implementationItems(tokens,["const","impl","struct","enum"]);
  if(!plan||plan.items.map(x=>x.kind).join()!=="const,struct,impl,struct,impl,struct,impl,enum,enum,impl,enum,struct,impl")return;
  const uses=plan.groups.flat();
  const needed=["std::num::NonZero","rustc_ast::attr::version::RustcVersion",
    ...["BlobDecodable","Decodable","Encodable","PrintAttribute","StableHash"].map(n=>"rustc_macros::"+n),
    "rustc_span::Symbol","rustc_span::sym","crate::AttrErrorGuaranteed","crate::PrintAttribute"];
  need(uses.length===needed.length&&uses.every((u,i)=>!u.glob&&u.path.join("::")===needed[i]&&u.local===u.path.at(-1)),"level dependencies");
  const version=definition(s,"RustcVersion","struct","rustc_ast::attr::version");
  signature(version,"pub struct RustcVersion {pub major:u16,pub minor:u16,pub patch:u16,}");
  definition(s,"AttrErrorGuaranteed","struct","rustc_attr_ir::diagnostic");
  definition(s,"Symbol","struct","rustc_span::symbol");
  definition(s,"PrintAttribute","trait","rustc_attr_ir::pretty_printing");
  need(/^(?:std|core)::num::(?:nonzero::)?NonZero$/.test(s.find(["NonZero"])?.external??"")&&
    ["Option","Some","None","Clone","Copy","matches","concat"].every(n=>s.prelude(n))&&
    ["str","bool","u32"].every(n=>s.primitive(n))&&!s.macro(["matches"])&&!s.macro(["concat"]),"level prelude");
  const a=read(plan.items.flatMap(({d})=>d.row.slice(d.start-Number(d.vis==="pub"))),`
    pub const @placeholder:&str=concat!(@@first,@@second);
    pub struct @base{pub @level:@levelType,pub @feature:Symbol,}
    impl @base @@direct
    pub struct @complete{pub @level:@levelType,pub @feature:Symbol,pub @flag:bool,pub @extra:bool,}
    impl @complete @@extended
    pub struct @partial{pub @level:@levelType,pub @feature:Symbol,pub @flag:bool,}
    impl @partial @@incomplete
    pub enum @levelType{
        @unstable{@reason:@reasonType,@issue:Option<NonZero<u32>>,@implied:Option<Symbol>,@old:Option<Symbol>,@internal:bool,},
        @stable{@since:@sinceType,@allow:Option<(Symbol,Symbol)>,},
    }
    pub enum @sinceType{@version(RustcVersion),@current,@err(AttrErrorGuaranteed),}
    impl @levelType @@predicates
    pub enum @reasonType{@none,@default,@some(Symbol),}
    pub struct @other{pub @level:@levelType,pub @feature:Symbol,}
    impl @reasonType{
        pub fn @from(@arg:Option<Symbol>)->Self{
            match @arg{Some(@r)=>Self::@some(@r),None=>Self::@none,}
        }
        pub fn @to(&self)->Option<Symbol>{
            match self{Self::@none=>None,Self::@default=>Some(sym::@key),Self::@some(@v)=>Some(*@v),}
        }
    }`);
  for(const {d,kind} of plan.items){
    if(kind==="impl"||kind==="const"){need(!d.attrs.length,"unexpected function metadata");continue;}
    const seen=new Set<string>();
    for(const attr of d.attrs){
      need(attr[0]==="derive"&&attr[1]==="("&&attr.at(-1)===")","unsupported data attribute");
      for(const row of parts(attr.slice(2,-1))){
        const n=row[0];
        need(row.length===1&&!seen.has(n)&&["BlobDecodable","Decodable","Encodable","PrintAttribute","StableHash","Copy","Clone","PartialEq","Eq","Hash","Debug","PartialOrd","Ord"].includes(n),"unverified derive");
        seen.add(n);
      }
    }
    need(["Copy","Clone","StableHash","PrintAttribute","Encodable"].every(n=>seen.has(n))&&seen.has("Decodable")!==seen.has("BlobDecodable"),"unsupported data derives");
  }
  const symbol=s.find(["sym",a.key[0]])?.symbolValue;
  need(symbol!==undefined,"missing default reason symbol");
  const names=["NonZero","RustcVersion",...uses.slice(2,7).map(u=>u.local==="PrintAttribute"?"$"+u.local:u.local),
    "Symbol","sym","AttrErrorGuaranteed","PrintAttribute","bool","u32","str","Some","None","Option","Cases","concat","matches"];
  const id=(k:string)=>typeName(a[k][0]);
  const cause=typeName(a.reason[0].replace(/^./u,x=>x.toUpperCase()));
  distinct([...names.filter(n=>n[0]!=="$"),"impl",...["base","complete","partial","levelType","sinceType","reasonType","other","placeholder"].map(id),
    id("levelType")+"Value",cause,id("reasonType")+"Impl"]);
  for(const set of ["level feature flag extra","unstable stable","reason issue implied old internal","since allow","version current err","none default some","from to"])
    distinct(set.split(" ").map(k=>a[k][0]));
  a.payload=[id("levelType")+"Value"];a.cause=[cause];a.reasonImpl=[id("reasonType")+"Impl"];
  const literals=[a.first,a.second].map(t=>{
    const value=stringToken(t[0]);
    need(value!==undefined&&t.length===1,"expected placeholder string");
    return JSON.stringify(value);
  });
  const methods=predicates(a),code=(text:string)=>print(a,text);
  const records=(flags:string)=>code(`{\n    @level: @payload,\n    @feature: Symbol,${flags}\n}`);
  const out=[
    "export const "+id("placeholder")+": str = concat("+literals.join(", ")+");",
    code("export interface @base ")+records(""),delegates(a,a.direct,a.base,methods.calls),
    code("export interface @complete ")+records("\n    @flag: bool,\n    @extra: bool,"),delegates(a,a.extended,a.complete,methods.calls),
    code("export interface @partial ")+records("\n    @flag: bool,"),delegates(a,a.incomplete,a.partial,methods.calls),
    code(`export enum @levelType { @unstable, @stable }
export type @payload = Cases<{
    @unstable: {
        @reason: @cause,
        @issue: Option<NonZero<u32>>,
        @implied: Option<Symbol>,
        @old: Option<Symbol>,
        @internal: bool,
    },
    @stable: {
        @since: @sinceType,
        @allow: Option<[Symbol, Symbol]>,
    },
}, typeof @levelType>;`),
    // A positional {tag, data} would share a shape with unrelated syntax
    // tokens, conflating RustcVersion, diagnostics and strings in Bun AOT.
    code("export type @sinceType = Cases<{ @version: { @version: RustcVersion }, @current: [], @err: { @err: AttrErrorGuaranteed } }>;"),
    methods.ts,
    code(`export enum @reasonType { @none, @default, @some }
export type @cause = Cases<{ @none: [], @default: [], @some: { @some: Symbol } }, typeof @reasonType>;`),
    code("export interface @other ")+records(""),
    code(`export const @reasonImpl = {
    @from(@arg: Option<Symbol>): @cause {
        return @arg === None ? { tag: @reasonType.@none } : { tag: @reasonType.@some, @some: @arg };
    },
    @to(self: @cause): Option<Symbol> {
        switch (self.tag) {
            case @reasonType.@none: return None;
            case @reasonType.@default: return Some(sym.@key);
            default:
                if ("@some" in self) return Some(self.@some);
                throw Error();
        }
    }
}`),
  ];
  return {uses,version,symbol,a,names,out,plan};
}

// A bare numeric tag is never a substitute for the full payload. Verify
// each interface and each nested union before dropping opaque type inputs.
export function levelExport(s:RecordScope,name:string,full:string,header:(ts:string,text:string)=>boolean){
  if(!full.includes("export const impl = (self: ")||
    !full.includes("export interface "+name+" {")&&!full.includes("export type "+name+" = Cases<{"))return false;
  const shape=recordPlan(s.source().tokens,s);
  if(!shape)return false;
  const {a,out}=shape;
  return ["base","complete","partial","other","sinceType"].some(k=>a[k][0]===name)&&
    [1,3,5,7,8,10,11].every(i=>header(full,out[i]));
}

export function levelRecords(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("PrintAttribute")||!tokens.includes("RustcVersion"))return;
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const shape=recordPlan(tokens,s);
  if(!shape)return;
  const {uses,version,symbol,a,names,out,plan}=shape;
  const derives=uses.slice(2,7);
  for(const u of derives){
    need(s.find(u.path)?.owner.id==="rustc_macros"&&resolve.isDerive?.(u.local,[]),"record derive "+u.local);
  }
  const imports=resolve({uses:[...derives,uses.at(-1)!],modules:[],derives:new Set(derives.map(u=>u.local))},[]).map(line=>{
    need(line.startsWith("import type { "),"expected erased trait import "+line);
    return line.replace("import type","export type");
  });
  need(ctx.load(version)?.includes("constructor(public major: u16, public minor: u16, public patch: u16)"),"version provider");
  ctx.provide(s,"inputs",[
    'export { type NonZero, type bool, type u32, type str, type Cases, Option, Some, None, concat } from "@rc2ts/compat";',
    'export type { RustcVersion } from '+JSON.stringify(ctx.relative(version))+';',...imports,
    ...uses.slice(7,-1).filter(u=>u.local!=="sym").map(u=>'export type { '+u.local+' } from '+JSON.stringify(ctx.typeImport(s,u.path,true))+';'),
    'export const sym = { '+memberName(a.key[0])+': '+JSON.stringify(symbol)+' };',
    'export function matches<T extends {tag: number}, K extends T["tag"]>(v: T, tag: K): v is Extract<T, {tag: K}> { return v.tag === tag; }',""
  ].join("\n"));
  return ["import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(s,"inputs"))+";",
    ...out.flatMap((text,i)=>["",...plan.notes(plan.items[i].at+plan.items[i].d.row.length),text]),...plan.notes(Infinity),""].join("\n");
}
