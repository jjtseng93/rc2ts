// Provider pairs collecting a reverse ID map and an ordered symbol table.
// Resolve the map and its diagnostic independently of the query names.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {listedPatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {collect,queryInputs,visibleChain} from "./query-chain";
import {chainRecords,observeInstance,setRecord} from "./query-instances";
import {reportDuplicate} from "./query-duplicates";
import {decl} from "./receiver-types";
import {recordFields,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {Use} from "./use";

function dependencies(ctx:RecordIndex,uses:Use[]){
  const {scope:s}=ctx,{names,take,queries,ty,def,id}=queryInputs(s,uses);
  const owner=id.owner;
  const generic=names.get("GenericArgs"),inst=names.get("Instance");
  const refs=generic&&inst?{generic,inst}:undefined;
  if(refs){
    const foreign=take("ForeignItemId","rustc_hir::hir","struct");
    names.delete("GenericArgs");names.delete("Instance");
    signature(foreign,"pub struct ForeignItemId{pub owner_id:OwnerId,}");
    signature(queries,"query symbol_name(key:ty::Instance<'tcx>)->ty::SymbolName<'tcx>{");
    signature(queries.find(["ty","SymbolName"])?.owner,"pub struct SymbolName<'tcx>{pub name:&'tcx str,}");
    signature(names.get("Symbol")?.owner,"pub fn intern(str:&str)->Self{");
    signature(s.find(["rustc_middle","hir"])?.owner.child("hir"),"pub fn foreign_items(&self)->impl Iterator<Item=ForeignItemId>{");
  }else{
    take("OwnerId",owner.id,"struct");take("CRATE_OWNER_ID",owner.id,"const");
    signature(s.find(["rustc_middle","hir"])?.owner.child("hir"),"pub fn owners(&self)->impl Iterator<Item=OwnerId>{");
    signature(owner,"pub const CRATE_OWNER_ID:OwnerId=OwnerId{def_id:CRATE_DEF_ID};");
  }
  const diag=[...names.values()].find(b=>b.kind==="struct"&&decl(b).attrs.some(a=>shape(a,"derive(Diagnostic)")));
  const record=[...names.values()].find(b=>b.kind==="struct"&&b!==diag);
  const symbol=names.get("Symbol");
  need(diag&&record&&symbol?.symbolType&&names.size===4&&s.prelude("Some")&&s.prelude("Default")&&
    sameBinding(queries.find([record.name]),record)&&sameBinding(record.owner.find(["Symbol"]),symbol)&&
    sameBinding(diag.owner.find(["Symbol"]),symbol)&&record.owner.find(["DefId"])?.owner===def&&
    ctx.recordExport?.(record.owner,record.name,"export class "+record.name+" {"),"query table dependencies");
  const d=decl(record),fields=recordFields(d.row.slice(d.start+3,-1),a=>!!shape(a,"stable_hash(ignore)"));
  if(refs){
    const ts=ctx.load(record.owner);
    need(fields.size===1&&ts&&ts.includes("    static new(): Self {")&&ts.includes("    set(this: Self,")&&
      ts.includes("    iter(this: Self): Iterator<"),"ordered record operations");
    const v=record.owner.find([[...fields.values()][0].type[4]]);
    need(v?.owner===record.owner&&shape(decl(v).row.slice(decl(v).start),"struct "+v.name+"{pub def_id:DefId,pub symbol:Symbol,}"),"ordered entry");
  }else need(d.attrs.some(a=>a[0]==="derive"&&a.includes("Default"))&&fields.size===2,"default table");
  signature(owner,"impl From<OwnerId> for HirId {fn from(owner:OwnerId)->HirId {HirId{owner,local_id:ItemLocalId::ZERO}}}");
  signature(owner,"pub fn to_def_id(self)->DefId{self.def_id.to_def_id()}");
  signature(def,"pub const CRATE_DEF_ID:LocalDefId=LocalDefId{local_def_index:CRATE_DEF_INDEX};");
  signature(def,"const CRATE_DEF_INDEX=0;");
  signature(def,"pub fn to_def_id(self)->DefId{DefId{krate:LOCAL_CRATE,index:self.local_def_index}}");
  signature(queries,"query hir_crate_items(_:())->&'tcx rustc_middle::hir::ModuleItems{");
  signature(queries,"query crate_name(_:CrateNum)->Symbol{");
  const map=s.find(["rustc_middle","hir","map"])?.owner.child("map");
  signature(map,"pub fn hir_attrs(self,id:HirId)->&'tcx [Attribute]{");
  signature(map,"pub fn hir_span_if_local(self,id:DefId)->Option<Span>{");
  signature(ty,"pub fn dcx(self)->DiagCtxtHandle<'tcx>{");
  signature(ty.find(["DiagCtxtHandle"])?.owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed{");
  return {queries,diag,record,fields,refs,table:typeName(record.name)};
}

function register(row:Row,m:ReturnType<typeof dependencies>,report:string){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take()),p=shape(c.group("("),"@cx:TyCtxt<'_>,@items:&mut "+m.table+",@key:Symbol,@id:DefId");
  need(p,"symbol registration");
  const {cx,items,key,id}=p;
  c.need("{",items,".");
  const reverse=typeName(c.take());
  c.need(".","insert","(",id,",",key,")",";","if","let","Some","(");
  const old=typeName(c.take());
  c.need(")","=",items,".");
  const field=typeName(c.take());
  c.need(".","insert","(",key,",",id,")","{","if",old,"!=",id,"{",report,"(",cx,",",key,",",old,",",id,")",";","}","}","}");
  c.done();
  need(shape(m.fields.get(reverse)?.type??[],"DefIdMap<Symbol>")&&shape(m.fields.get(field)?.type??[],"FxIndexMap<Symbol,DefId>")&&
    new Set([...Object.values(p).map(typeName),old,report]).size===6,"table columns");
  return {fn,field,lines:[
    `function ${fn}(${cx}: TyCtxt, ${items}: ${m.table}, ${key}: Symbol, ${id}: DefId) {`,
    `    ${items}.${reverse}.insert(${id}, ${key});`,
    `    let ${old} = ${items}.${field}.insert(${key}, ${id});`,
    `    if (${old} !== null) {`,
    `        if (${old}.krate !== ${id}.krate || ${old}.index !== ${id}.index) {`,
    `            ${report}(${cx}, ${key}, ${old}, ${id});`,
    "        }","    }","}"]};
}

function observe(row:Row,s:RecordScope,table:string,register:string){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take());
  c.need("<","'");
  const lt=typeName(c.take());c.need(">");
  const p=shape(c.group("("),"@cx:TyCtxt<'"+lt+">,@items:&mut "+table+",@owner:OwnerId");
  need(p,"observation inputs");
  const {cx,items,owner}=p;
  c.need("{","let");
  const attrs=typeName(c.take());
  c.need("=",cx,".","hir_attrs","(",owner,".","into","(",")",")",";","if","let","Some","(");
  const key=typeName(c.take());
  c.need(")","=","find_attr","!");
  const args=c.group("("),capture=shape(args,attrs+",@variant(@value)=>@value");
  need(capture&&!s.find([capture.variant]),"tuple variant capture");
  const variant=typeName(capture.variant),kinds=listedPatterns(s,"find_attr",args,attrs,variant+"("+capture.value+")",capture.value);
  const tuple=kinds.get(variant)?.tuple,tag=[...kinds.keys()].indexOf(variant);
  need(tuple?.length===1&&shape(tuple[0],"Symbol")&&new Set([...Object.values(p).map(typeName),key,attrs,variant,register,"find_attr","attr"]).size===9,"attribute payload");
  c.need("{",register,"(",cx,",",items,",","*",key,",",owner,".","to_def_id","(",")",")",";","}","}");c.done();
  const others=[...kinds.values()].flatMap((v,i)=>i!==tag&&(v.fields||v.tuple)?[i]:[]);
  return {fn,tag,variant,api:undefined,others:others.join(" | "),lines:[
    `function ${fn}(${cx}: TyCtxt, ${items}: ${table}, ${owner}: OwnerId) {`,
    `    let ${attrs} = ${cx}.hir_attrs(${owner}.into());`,
    `    let ${key} = find_attr(${attrs}, attr => attr.tag === ${variant} ? attr.${variant} : null);`,
    `    if (${key} !== null) {`,
    `        ${register}(${cx}, ${items}, ${key}, ${owner}.to_def_id());`,
    "    }","}"]};
}

function local(s:RecordScope,a:ReturnType<typeof collect>,observe:string,foreign:boolean){
  const {cx,vec,c,lines}=a;
  c.need("if",cx,".","features","(",")",".","enabled_features","(",")",".","contains","(","&","sym","::");
  const feature=s.find(["sym",c.take()]);
  need(feature?.symbolValue!==undefined&&feature.owner.id==="rustc_span::symbol::sym_generated","feature");
  c.need(")","{","let");
  const root=typeName(c.take());
  c.need("=",cx,".","hir_crate_items","(","(",")",")",";","for");
  const owner=typeName(c.take());
  c.need("in",root,".",foreign?"foreign_items":"owners","(",")");
  if(!foreign)c.need(".","chain","(","std","::","iter","::","once","(","CRATE_OWNER_ID",")",")");
  c.need("{",observe,"(",cx,",","&","mut",vec,",",owner,")",";","}","}",vec,"}");c.done();
  need(new Set([cx,vec,root,owner,observe,"iter","CRATE_OWNER_ID"]).size===7,"local owner shadowing");
  lines.push("",`    if (${cx}.features().enabled_features().contains(${JSON.stringify(feature.symbolValue)})) {`,
    `        let ${root} = ${cx}.hir_crate_items();`,
    foreign?`        for (let ${owner} of ${root}.foreign_items()) {`:
    `        for (let ${owner} of ${root}.owners().chain(iter.once(${cx}.owner(CRATE_OWNER_ID)))) {`,
    `            ${observe}(${cx}, ${vec}, ${owner});`,"        }","    }","",`    return ${vec};`,"}");
}

function aggregate(a:ReturnType<typeof collect>,source:string,add:ReturnType<typeof register>){
  const {cx,vec,c,lines}=a,{item,arg}=visibleChain(c,cx,vec);
  c.need("{","for");
  const p=shape(c.group("("),"&@name,&@id");
  need(p,"borrowed pair");
  const {name,id}=p;
  c.need("in","&",cx,".",source,"(",item,")",".",add.field,"{",add.fn,"(",cx,",","&","mut",vec,",",name,",",id,")",";","}","}",vec,"}");
  c.done();
  need(new Set([cx,vec,item,typeName(id),typeName(name),add.fn]).size===6,"entry shadowing");
  lines.push("",`    for (let ${item} of ${cx}.crates().iter().copied()`,
    `        .filter(${arg} => ${cx}.is_user_visible_dep(${arg}))`,
    "        .chain(iter.once(LOCAL_CRATE))) {",
    `        for (let { key: ${name}, value: ${id} } of ${cx}.${source}(${item}).${add.field}.iter()) {`,
    `            ${add.fn}(${cx}, ${vec}, ${name}, ${id});`,
    "        }","    }","",`    return ${vec};`,"}");
}

export function tableQueries(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  if(!get||!tokens.includes("find_attr")||!tokens.includes("Providers")||!tokens.includes("hir_span_if_local")||
    !(tokens.includes("insert")&&tokens.includes("owners")||tokens.includes("set")&&tokens.includes("foreign_items")))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==6)return;
  const {items:[reader,writer,error,first,next,provide],notes}=plan,ctx=get(),scope=ctx.scope;
  const m=dependencies(ctx,plan.groups.flat()),{table}=m,g=m.refs?"<tcx>":"",report=reportDuplicate(error.d.row,m.diag,g);
  const add=m.refs?setRecord(writer.d.row,table,report.fn):register(writer.d.row,m,report.fn);
  const read=m.refs?observeInstance(reader.d.row,ctx,m.queries,table,add.fn,m.refs):observe(reader.d.row,scope,table,add.fn);
  const api=read.api,init=api?"new":"default";
  const a=collect(first,m.queries,true,table,init,g),b=collect(next,m.queries,false,table,init,g);
  local(scope,a,read.fn,!!api);
  if(api)chainRecords(b,a.fn,add.fn);
  else aggregate(b,a.fn,add);
  const h=shape(provide.d.row,`pub(crate) fn @fn(@table:&mut Providers){
    @table.${a.fn}=${a.fn}; @table.${b.fn}=${b.fn};
  }`);
  need(h&&new Set([typeName(h.fn),typeName(h.table),read.fn,add.fn,report.fn,a.fn,b.fn,read.variant,
    "iter","find_attr","LOCAL_CRATE","CRATE_OWNER_ID",table]).size===13&&
    ![a.cx,b.cx,a.vec,b.vec].includes(table),"provider table");
  const spec=ctx.link(m.record.owner);
  const inputs=api?`import type { Instance } from "${api.instance}";
import type { DefId, TyCtxt as Context } from "${api.types}";
import type { RawOwnerId, HirId, CopySlice, DebugValue } from "@rc2ts/collections";
export type { DefId, HirId };
export type LocalCrate = { readonly tag: "LocalCrate" };
export type Symbol = string;
export interface ForeignItemId {
    readonly owner_id: RawOwnerId & {
        readonly def_id: { into(): DefId; to_def_id(): DefId & DebugValue };
        into(): HirId;
        to_def_id(): DefId;
    };
}
export type Attribute = { readonly tag: 0; readonly v0: number | { readonly tag: number } } | { readonly tag: 1 | 2 };`:
`import type { RawOwnerId, HirId, DefId, Chainable, CopySlice } from "@rc2ts/collections";
export type { DefId, HirId, RawOwnerId };
export type LocalCrate = { readonly tag: "LocalCrate" };
export type Symbol = string;
export interface OwnerId extends RawOwnerId {
    into(): HirId;
    to_def_id(): DefId;
}
type Parsed = { readonly tag: ${read.tag}; readonly ${read.variant}: Symbol }
    | { readonly tag: ${read.others} };
export type Attribute = { readonly tag: 0; readonly v0: number | Parsed } | { readonly tag: 1 | 2 };
`;
  const contract=ctx.inputs(scope,`import type { ${table} } from "${spec}";
${inputs.trimEnd()}
type Span = { readonly lo: number; readonly hi: number };
type Template = ${report.template};
export interface ${m.diag.name} {
    template: Template;
    duplicate_span: Span | null;
    orig_span: Span | null;
    different_crates: boolean;
    crate_name: Symbol;
    orig_crate_name: Symbol;
    name: Symbol;
}
export interface TyCtxt${g}${api?" extends Context<tcx>":""} {
    features(): { enabled_features(): { contains(feature: Symbol): boolean } };
${api?`    symbol_name(item: Instance<tcx>): { readonly name: string };
    hir_crate_items(): { foreign_items(): Iterable<ForeignItemId> };`:
`    owner(id: RawOwnerId): OwnerId;
    hir_crate_items(): { owners(): Chainable<OwnerId> };`}
    hir_attrs(id: HirId): readonly Attribute[];
    hir_span_if_local(id: DefId): Span | null;
    crate_name(krate: number): Symbol;
    crates(): CopySlice<number>;
${api?"":"    is_user_visible_dep(krate: number): boolean;\n"}    ${a.fn}(krate: number): ${table};
    readonly diagnostics: { readonly ${m.diag.name}: Template };
    dcx(): { emit_err(err: ${m.diag.name}): void };
}
export interface Providers${g} {
    ${a.fn}(tcx: TyCtxt${g}, key: LocalCrate): ${table};
    ${b.fn}(tcx: TyCtxt${g}): ${table};
}
`);
  return [...notes(reader.at),`import { ${table} } from "${spec}";`,
    ...(api?[
    `import { has_list_attr as find_attr, Symbol } from "${compat}";`,
    `import { GenericArgs } from "${api.generic}";`,
    `import { Instance } from "${api.instance}";`,
    'import { iter } from "@rc2ts/collections";',
    `import type { LocalCrate, Providers, TyCtxt, DefId, ForeignItemId } from "${contract}";`]:[
    `import { find_list_attr as find_attr } from "${compat}";`,
    'import { CRATE_OWNER_ID, iter } from "@rc2ts/collections";',
    `import type { LocalCrate, Providers, TyCtxt, DefId, Symbol, OwnerId } from "${contract}";`]),"",
    "const LOCAL_CRATE = 0;",`const ${read.variant} = ${read.tag};`,"",
    ...notes(writer.at),...read.lines,"",...notes(error.at),...add.lines,"",...notes(first.at),...report.lines,"",
    ...notes(next.at),...a.lines,"",...notes(provide.at),...b.lines,"",...notes(Infinity),
    `export function ${h.fn}${g}(${h.table}: Providers${g}) {`,
    `    ${h.table}.${a.fn} = ${a.fn};`,`    ${h.table}.${b.fn} = ${b.fn};`,"}",""].join("\n");
}
