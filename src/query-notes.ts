// A query over (clause, span) slices. Keep the map eager only when the
// source immediately collects it. Display and Debug dispatch on the real
// payload and clause, respectively, before sorting any diagnostic notes.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {unitAttribute} from "./lint-find";
import {signature} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {ownerQueries} from "./query-attributes";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

function clauses(scope:RecordScope){
  const {queries,ns}=ownerQueries(scope),clause=scope.find(["ty","ClauseKind"]),
    binder=scope.find(["ty","Binder"]),kind=clause?.owner.find(["ir","ClauseKind"]),
    base=binder?.owner.find(["ir","Binder"]);
  need(scope.find(["ty"])?.owner.child("ty")===ns&&clause?.owner.id==="rustc_middle::ty::predicate"&&
    kind?.owner.id==="rustc_type_ir::predicate_kind"&&binder&&base?.owner.id==="rustc_type_ir::binder","clause input");
  signature(clause.owner,"pub type ClauseKind<'tcx> = ir::ClauseKind<TyCtxt<'tcx>>;");
  signature(clause.owner,"pub fn kind(self)->ty::Binder<'tcx,ClauseKind<'tcx>>{");
  signature(binder.owner,"pub type Binder<'tcx,T> = ir::Binder<TyCtxt<'tcx>,T>;");
  signature(base.owner,"pub fn skip_binder(self)->T{self.value}");
  const {row}=decl(kind),all=variants(row.slice(row.indexOf("{")+1,-1));
  // Only single-field outlives variants implement the Display operation
  // selected by this pattern. Give each of their payloads a distinct slot
  // so unrelated implementations never share a dynamic call site.
  const names=new Set<string>();
  for(const [key,v] of all){
    const r=v.tuple?.length===1?v.tuple[0]:undefined;
    if(r&&(shape(r,"ty::OutlivesClause<I,Region<I>>")||shape(r,"ty::OutlivesClause<I,I::Ty>")))
      names.add(typeName(key));
  }
  const cases=Array.from(all,([key,v])=>{
    need(v.tuple?.length,"expected tuple clauses");
    const fields=[...names].map(name=>"readonly "+name+": "+(key===name?"{ to_string(): string }":"null"));
    if(!names.has(key))fields.push(...v.tuple.map((_,i)=>"readonly v"+i+": unknown"));
    return '{ readonly tag: "'+key+'"; '+fields.join("; ")+"; debug(): string }";
  });
  return {queries,names,cases};
}

function renderMatch(body:Row,pred:string,m:ReturnType<typeof clauses>,scope:RecordScope){
  const rows=parts(body,true),fallback=rows.pop()??[],f=shape([...fallback.slice(0,5),...fallback.slice(6)],"@err=>bug!(,@err)");
  const message=stringToken(fallback[5]??"");
  need(f&&message!==undefined&&/^[^{}]*\{:\?\}[^{}]*$/.test(message)&&
    scope.macro(["bug"])?.owner.id==="rustc_span::macros","unexpected clause error");
  const err=typeName(f.err);
  const seen=new Set<string>(),cases:Row=[];
  for(const row of rows){
    const a=shape(row,"ty::ClauseKind::@key(@value)=>@value.to_string()");
    need(a&&m.names.delete(a.key),"unsupported clause display");
    const p=typeName(a.value);
    need(p!==err&&p!==pred&&p!=="bug","shadowed binding");
    cases.push("            "+(seen.has(p)?"":"let ")+p+" = "+err+"."+a.key+";",
      "            if ("+p+") return "+p+".to_string();");
    seen.add(p);
  }
  need(cases.length,"empty clause display");
  return {err,cases:[...cases,"            return bug("+JSON.stringify(message)+", "+err+".debug());"]};
}

export function notePlan(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("find_attr")||!tokens.includes("struct_span_err"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||plan.items.length!==1)return;
  const ctx=get(),{scope}=ctx,{notes,items:[{d:{row},at}]}=plan;
  const imports=new Set(["rustc_attr_ir::find_attr","rustc_middle::ty","rustc_middle::ty::TyCtxt","rustc_span::bug","rustc_span::sym"]);
  for(const u of plan.groups.flat()){
    const b=scope.find(u.path);
    need(!u.glob&&u.local===u.path.at(-1)&&imports.delete(u.path.join("::"))&&
      (["bug","find_attr"].includes(u.local)?scope.macro([u.local])?.owner===scope.macro(u.path)?.owner:
        b&&sameBinding(scope.find([u.local]),b)),"unresolved query import");
  }
  need(!imports.size&&scope.prelude("Vec"),"query imports");
  const c=new MethodSyntax(row),model=clauses(scope);
  c.need("pub","(","crate",")","fn");
  const fn=typeName(c.take());c.need("(");
  const cx=typeName(c.take());
  c.need(":","TyCtxt","<","'","_",">",")","{","for");
  const id=typeName(c.take());
  c.need("in",cx,".","hir_free_items","(",")","{","if","!","find_attr","!");
  const args=c.group("("),attr=shape(args,cx+","+id+".owner_id,@key");
  need(attr,"expected owner attribute");
  const name=typeName(attr.key),tag=unitAttribute(scope,"find_attr",args,cx,id+".owner_id",name);
  c.need("{","continue",";","}","let");
  const list=typeName(c.take());
  c.need("=",cx,".");
  const query=typeName(c.take());
  signature(model.queries,"query "+query+"(key:DefId)->&'tcx [(ty::Clause<'tcx>,Span)]{");
  c.need("(",id,".","owner_id",")",";","let","mut",list,":","Vec","<","_",">","=",list,".","iter","(",")",".","map","(","|","(");
  const pred=typeName(c.take());
  c.need(",","_",")","|","match",pred,".","kind","(",")",".","skip_binder","(",")");
  const arm=renderMatch(c.group("{"),pred,model,scope);
  c.need(")",".","collect","(",")",";",list,".","sort","(",")",";","let");
  const span=typeName(c.take());
  c.need("=",cx,".","def_span","(",id,".","owner_id",")",";","let","mut");
  const err=typeName(c.take());
  c.need("=",cx,".","dcx","(",")",".","struct_span_err","(",span,",","sym","::");
  const symbol=scope.find(["sym",c.take()]);
  need(symbol?.owner.id==="rustc_span::symbol::sym_generated"&&symbol.symbolValue!==undefined,"symbol value");
  c.need(".","as_str","(",")",")",";","for");
  const value=typeName(c.take());
  c.need("in",list,"{",err,".","note","(",value,")",";","}",err,".","emit","(",")",";","}","}");
  c.done();
  const locals=[fn,cx,id,list,list+"_",span,err,name,"find_attr","cmp_str","bug"];
  need(new Set(locals).size===locals.length&&value!==err&&arm.err!==pred&&arm.err!=="bug"&&pred!=="bug","shadowed binding");
  const preamble=notes(at);
  const body=[`const ${name} = ${tag};`,"",...notes(Infinity),
    `export function ${fn}(${cx}: TyCtxt) {`,
    `    for (let ${id} of ${cx}.hir_free_items()) {`,
    `        if (!find_attr(${cx}, ${id}.owner_id, ${name})) {`,
    "            continue;","        }","",
    `        let ${list}_ = ${cx}.${query}(${id}.owner_id);`,
    `        let ${list} = ${list}_.map(([${pred}, _]) => {`,
    `            let ${arm.err}: ty.ClauseKind = ${pred}.kind().skip_binder();`,
    ...arm.cases,"        });",
    `        ${list}.sort(cmp_str);`,"",
    `        let ${span} = ${cx}.def_span(${id}.owner_id);`,
    `        let ${err} = ${cx}.dcx().struct_span_err(${span}, ${JSON.stringify(symbol.symbolValue)});`,
    `        for (let ${value} of ${list}) {`,
    `            ${err}.note(${value});`,"        }",
    `        ${err}.emit();`,"    }","}",""].join("\n");
  const contract=`export type ClauseKind =
    ${model.cases.join("\n    | ")};
type Span = { readonly lo: number; readonly hi: number };
interface Clause { kind(): { skip_binder(): ClauseKind } }
interface OwnerId {
    get_attrs(tcx: TyCtxt): readonly ({ readonly tag: 0; readonly v0: number | { readonly tag: number } } | { readonly tag: 1 | 2 })[];
}
interface Diag { note(message: string): void; emit(): void }
export interface TyCtxt {
    hir_free_items(): Iterable<{ readonly owner_id: OwnerId }>;
    ${query}(id: OwnerId): readonly (readonly [Clause, Span])[];
    def_span(id: OwnerId): Span;
    dcx(): { struct_span_err(span: Span, message: string): Diag };
}
`;
  return {ctx,preamble,body,contract,tag};
}
export function queryNotes(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  const plan=notePlan(tokens,get);
  if(!plan)return;
  const spec=plan.ctx.inputs(plan.ctx.scope,plan.contract);
  return [...plan.preamble,'import { find_attr, bug, cmp_str } from "'+compat+'";',
    'import type * as ty from "'+spec+'";','import type { TyCtxt } from "'+spec+'";',"",plan.body].join("\n");
}
