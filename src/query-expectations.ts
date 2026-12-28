import {implementationItems,type Entry} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {fulfilledInputs} from "./query-fulfilled";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function collect(entry:Entry,query:RecordScope){
  const p=shape(entry.d.row,`fn @fn(@cx:TyCtxt<'_>,():())->Vec<(StableLintExpectationId,LintExpectation)>{
    let @root=@cx.hir_crate_items(());
    let mut @values=Vec::new();
    for @owner in @root.owners(){
      let @map=@cx.shallow_lint_levels_on(@owner);
      @values.extend_from_slice(&@map.expectations);
    }
    @values
  }`);
  need(p&&new Set([...Object.values(p).map(typeName),"Vec"]).size===7,"owner collection");
  signature(query,"query "+p.fn+"(_:())->&'tcx Vec<(StableLintExpectationId,LintExpectation)>{arena_cache");
  const ty="Vec<[StableLintExpectationId, LintExpectation]>";
  return {fn:p.fn,lines:[
    `function ${p.fn}(${p.cx}: TyCtxt): ${ty} {`,
    `    let ${p.root} = ${p.cx}.hir_crate_items();`,
    `    let ${p.values} = Vec.new<[StableLintExpectationId, LintExpectation]>();`,
    `    for (let ${p.owner} of ${p.root}.owners()) {`,
    `        let ${p.map} = ${p.cx}.shallow_lint_levels_on(${p.owner});`,
    `        ${p.values}.extend_from_slice(${p.map}.expectations);`,
    "    }",`    return ${p.values};`,"}"]};
}

// Match the lookup after macro expansion. A result arm binds a reference
// to the original vector, not a boolean or a copy of all attributes.
function captured(scope:RecordScope,cx:string,id:string,args:Row){
  const p=shape(args,cx+","+id+".hir_id,@key(@value)=>@value");
  need(p&&!scope.find([p.key])&&typeName(p.key)===p.key,"attribute capture");
  const kinds=attributePatterns(scope,"find_attr",args,cx,id+".hir_id",p.key+"("+p.value+")",p.value);
  const tuple=kinds.get(p.key)?.tuple;
  need(tuple?.length===1&&shape(tuple[0],"ThinVec<LintCheck>"),"expected a lint vector");
  const data=scope.find(["rustc_attr_ir","AttributeKind"])?.owner,lint=data?.find(["LintCheck"]);
  const ignored=lint?.owner.find(["HashIgnoredAttrId"]),attr=ignored?.owner.find(["AttrId"]);
  need(lint?.owner.id==="rustc_attr_ir::lint"&&ignored?.owner.id==="rustc_attr_ir::attr"&&attr?.owner.id==="rustc_span"&&
    sameBinding(scope.find(["LintExpectationId"])?.owner.find(["AttrId"]),attr),"attribute index identity");
  signature(lint.owner,"pub attr_id:HashIgnoredAttrId,");
  signature(ignored.owner,"pub struct HashIgnoredAttrId {pub attr_id:AttrId,}");
  const index=[...kinds.keys()].indexOf(p.key);
  const others=[...kinds.values()].flatMap((k,i)=>i!==index&&(k.tuple||k.fields)?[i]:[]);
  return {name:p.key,index,others:others.join(" | ")};
}

function normalize(scope:RecordScope,arms:Row,cx:string,attr:string,idx:string,arg:string){
  const values=parts(arms,true),seen=new Set<string>(),lines:Row=[];
  let field:ReturnType<typeof captured>|undefined;
  for(const arm of values){
    const c=new MethodSyntax(arm);
    c.need("LintExpectationId","::");
    const key=c.take();c.need("(");
    const id=typeName(c.take());c.need(")");
    c.need("=>");
    need(!seen.has(key)&&![cx,attr,idx,arg,"at","find_attr"].includes(id),"bad canonical ID arm");
    seen.add(key);
    lines.push(`            case "${key}": {`,`                let ${id} = ${arg}.${key};`);
    if(key==="Unstable"){
      c.need("(",id,".","attr_id",",",id,".","lint_index",")");
      lines.push(`                [${attr}, ${idx}] = [${id}.attr_id, ${id}.lint_index];`);
    }else{
      need(key==="Stable","unresolved expectation identifier");
      c.need("{","let");
      const checks=typeName(c.take());
      c.need("=","find_attr","!");
      field=captured(scope,cx,id,c.group("("));
      c.need(".","unwrap","(",")",";","let");
      const local=typeName(c.take());
      c.need("=",checks,"[",id,".","lint_index","as","usize","]",".","attr_id",".","attr_id",";",
        "(",local,",",id,".","lint_index",")","}");
      need(![cx,id,attr,idx,"at","find_attr",field.name].includes(checks)&&local===attr,"unexpected attr binding");
      lines.push(`                let ${checks} = find_attr(${cx}, ${id}.hir_id, attr =>`,
        `                    attr.tag === ${field.name} ? attr.${field.name} : null).unwrap();`,
        `                ${attr} = at(${checks}, ${id}.lint_index).attr_id.attr_id;`,
        `                ${idx} = ${id}.lint_index;`);
    }
    c.done();
    lines.push("                break;","            }");
  }
  need(seen.size===2&&field,"incomplete canonicalization");
  return {field,lines};
}

function verify(scope:RecordScope,entry:Entry,collect:string,model:ReturnType<typeof fulfilledInputs>){
  const c=new MethodSyntax(entry.d.row);
  c.need("fn");
  const fn=typeName(c.take());c.need("(");
  const cx=typeName(c.take());c.need(":","TyCtxt","<","'","_",">",",");
  const filter=typeName(c.take());c.need(":","Option","<","Symbol",">",")","{","let");
  const list=typeName(c.take());c.need("=",cx,".",collect,"(","(",")",")",";","let");
  const found=typeName(c.take());c.need("=",cx,".","dcx","(",")",".","steal_fulfilled_expectation_ids","(",")",";","let");
  const normalizeId=typeName(c.take());c.need("=","|");
  const arg=typeName(c.take());c.need(":","&","LintExpectationId","|","{","let","(");
  const attr=typeName(c.take());c.need(",");
  const idx=typeName(c.take());c.need(")","=","match","*",arg);
  const match=normalize(scope,c.group("{"),cx,attr,idx,arg);
  c.need(";","(",attr,",",idx,")","}",";","let",found,":","FxHashSet","<","_",">","=",found,".","iter","(",")",".",
    "map","(",normalizeId,")",".","collect","(",")",";","for","(");
  const id=typeName(c.take());c.need(",");
  const value=typeName(c.take());c.need(")","in",list,"{","let");
  const hir=typeName(c.take());c.need("=",id,".","hir_id",";","let",id,"=",normalizeId,"(","&","LintExpectationId","::","Stable","(","*",id,")",")",";",
    "if","!",found,".","contains","(","&",id,")","&&",filter,".","is_none_or","(","|");
  const key=typeName(c.take());c.need("|",value,".","lint_tool","==","Some","(",key,")",")","{","let","rationale","=",value,".","reason",".",
    "map","(","|","rationale","|","ExpectationNote","{","rationale","}",")",";","let","note","=",value,".","is_unfulfilled_lint_expectations",";",
    cx,".","emit_node_span_lint","(",model.lint.name,",",hir,",",value,".","emission_span",",","Expectation","{","rationale",",","note","}",",",")",";","}","}","}");
  c.done();
  const locals=[cx,filter,list,found,found+"_",normalizeId,match.field.name,"find_attr","at","Option","Some","FxHashSet",model.lint.name];
  for(const group of [[arg,attr,idx],[id,id+"_",value,hir,key,"rationale","note"]]){
    const set=[...locals,...group];
    need(new Set(set).size===set.length,"shadowed expectation binding");
  }
  signature(model.query,"query "+fn+"(key:Option<Symbol>){eval_always");
  const lines=[
    `function ${fn}(${cx}: TyCtxt, ${filter}: Option<Symbol>) {`,
    `    let ${list} = ${cx}.${collect}();`,
    `    let ${found}_ = ${cx}.dcx().steal_fulfilled_expectation_ids();`,"",
    `    let ${normalizeId} = (${arg}: LintExpectationId): [number, number] => {`,
    `        let ${attr}, ${idx};`,
    `        switch (${arg}.tag) {`,...match.lines,"        }",
    `        return [${attr}, ${idx}];`,"    };","",
    `    let ${found} = FxHashSet.collect(${found}_.iter().map(${normalizeId}));`,"",
    `    for (let { key: ${id}_, value: ${value} } of ${list}.iter()) {`,
    `        let ${hir} = ${id}_.hir_id;`,
    `        let ${id} = ${normalizeId}({ tag: "Stable", Stable: ${id}_ });`,"",
    `        if (!${found}.contains(${id}) &&`,
    `            Option(${filter}).is_none_or(${key} => ${value}.lint_tool === Some(${key}))) {`,
    `            let rationale: Option<ExpectationNote> = Option(${value}.reason).map(rationale => ({ rationale })).value;`,
    `            let note = ${value}.is_unfulfilled_lint_expectations;`,
    `            ${cx}.emit_node_span_lint(`,
    `                ${model.lint.name}, ${hir}, ${value}.emission_span,`,
    `                { rationale, note, template: ${cx}.diagnostics.Expectation } satisfies Expectation,`,
    "            );","        }","    }","}"];
  return {fn,field:match.field,lines};
}

export function expectationPlan(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("LintExpectationId")||!tokens.includes("steal_fulfilled_expectation_ids")||!tokens.includes("Providers"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==3)return;
  const ctx=get(),input=fulfilledInputs(ctx,plan.groups.flat()),{notes,items:[first,create,last]}=plan;
  const a=collect(create,input.query),b=verify(ctx.scope,last,a.fn,input);
  const provider=shape(first.d.row,`pub(crate) fn @name(@p:&mut Providers){ *@p=Providers{${a.fn},${b.fn},..*@p}; }`);
  need(provider&&new Set([a.fn,b.fn,typeName(provider.p),typeName(provider.name),"Object"]).size===5,"provider update");
  const preamble=notes(first.at),body=[
    `const ${b.field.name} = ${b.field.index};`,"",
    `export function ${provider.name}(${provider.p}: Providers) {`,
    `    Object.assign(${provider.p}, { ${a.fn}, ${b.fn} });`,"}","",
    ...notes(create.at),...a.lines,"",...notes(last.at),...notes(Infinity),...b.lines,""].join("\n");
  function publish(){
    const lint=ctx.link(input.lint.owner),name=input.lint.name;
    const contract=ctx.inputs(ctx.scope,`import type { ${name} } from "${lint}";

type Span = { readonly lo: number; readonly hi: number };
type LintCheck = { readonly attr_id: { readonly attr_id: number } };
export type Attribute = { readonly tag: 0; readonly v0: number |
    { readonly tag: ${b.field.index}; readonly ${b.field.name}: readonly LintCheck[] } |
    { readonly tag: ${b.field.others} } } | { readonly tag: 1 | 2 };
export interface HirId { get_attrs(cx: TyCtxt): readonly Attribute[] }
export type StableLintExpectationId = { readonly hir_id: HirId; readonly lint_index: number };
export type LintExpectationId =
    { readonly tag: "Stable"; readonly Stable: StableLintExpectationId }
    | { readonly tag: "Unstable"; readonly Unstable: { readonly attr_id: number; readonly lint_index: number } };
export interface LintExpectation {
    readonly reason: string | null;
    readonly emission_span: Span;
    readonly is_unfulfilled_lint_expectations: boolean;
    readonly lint_tool: string | null;
    clone(): LintExpectation;
}
type Template = ${input.template};
export type ExpectationNote = { rationale: string };
export type Expectation = { rationale: ExpectationNote | null; note: boolean; template: Template };
type List = import("@rc2ts/collections").ClonePairs<[StableLintExpectationId, LintExpectation]>;
type OwnerId = { readonly def_id: { readonly local_def_index: number } };
export interface TyCtxt {
    hir_crate_items(): { owners(): Iterable<OwnerId> };
    shallow_lint_levels_on(owner: OwnerId): { expectations: List };
    ${a.fn}(): List;
    dcx(): { steal_fulfilled_expectation_ids(): { iter(): readonly LintExpectationId[] } };
    diagnostics: { Expectation: Template };
    emit_node_span_lint(lint: typeof ${name}, id: HirId, span: Span, decorator: Expectation): void;
}
export interface Providers {
    ${a.fn}(tcx: TyCtxt): List;
    ${b.fn}(tcx: TyCtxt, filter: string | null): void;
}
`);
    return {lint,name,contract};
  }
  return {preamble,body,publish,field:b.field};
}
export function queryExpectations(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  const plan=expectationPlan(tokens,get);
  if(!plan)return;
  const {lint,name,contract}=plan.publish();
  return [...plan.preamble,
    `import { find_value_attr as find_attr, Option, Some, Symbol } from "${compat}";`,
    `import { ClonePairs as Vec, PairSet as FxHashSet, slice_index as at } from "@rc2ts/collections";`,
    `import { ${name} } from "${lint}";`,
    `import type { LintExpectationId, StableLintExpectationId, LintExpectation, Providers, TyCtxt, Expectation, ExpectationNote } from "${contract}";`,
    "",plan.body].join("\n");
}
