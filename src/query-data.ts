// Parameterized query data, inline operation modules and their aliases.
// Resolve the module and lifetime of every member instead of flattening
// similarly named IR and rustc_middle structures into a single type.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {bind,inside,read} from "./choice-head";
import {definition} from "./expansion-bridge";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {collectFields,reportFirst,type Shapes} from "./aggregate-fields";
import {indent} from "./record-code";
import {pathAt,recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";
import {unitWrapper} from "./variant-conditions";

type Arity=Map<string,number>;
const derives=["StableHash","TypeFoldable","TypeVisitable"];
function checkImports(resolve:ResolveUse,uses:Use[],paths:string[]){
  need(uses.length===paths.length&&uses.every((u,i)=>!u.glob&&u.path.join("::")===paths[i]&&
    u.local===u.path.at(-1)&&(u.local==="NoSolution"?u.vis==="pub":!u.vis)),"query data bindings");
  const sources=uses.slice(0,3).map(u=>{
    const info=resolve.deriveType?.(u);
    need(info?.name===u.local&&!info.attribute&&resolve.isDerive?.(u.local,[]),"query derive "+u.local);
    return info.spec;
  });
  need(new Set(sources).size===1,"derive module");
  return sources[0];
}

function type(row:Row,arity:Arity):string{
  if(row[0]==="&"){
    need(row[1]==="'"&&row[2]==="tcx","borrowed query data");
    return row[3]==="["?"readonly "+type(inside(row.slice(3),"["),arity)+"[]":type(row.slice(3),arity);
  }
  const {path,end}=pathAt(row),name=path.join(".");
  const n=arity.get(name);
  need(n!==undefined,"query member type "+name);
  if(n===0){need(end===row.length,"nongeneric "+name);return name;}
  need(row[end]==="<"&&row.at(-1)===">","query type parameters");
  const args=parts(row.slice(end+1,-1));
  need(args.length===n&&(["Vec","Option"].includes(name)||args[0].join("")==="'tcx"),name+" parameters");
  return name+"<"+args.map((a,i)=>i===0&&a.join("")==="'tcx"?"$tcx":type(a,arity)).join(", ")+">";
}
function declare(entries:Entry[],arity:Arity){
  for(const {kind,d} of entries){
    if(kind==="impl"||kind==="mod")continue;
    const id=typeName(d.row[d.start+1]);
    need(d.vis==="pub"&&!arity.has(id),"public data member "+id);
    arity.set(id,d.row[d.start+5]===","?2:1);
  }
}
function attrs(entry:Entry){
  return entry.d.attrs.map(a=>{
    const names=parts(inside(read(a,"derive@@names").names,"(")).map(p=>p.join(""));
    need(names.length&&new Set(names).size===names.length&&names.every(n=>
      ["Copy","Clone","Debug","Hash","PartialEq","Eq","Default",...derives].includes(n)),"query derives");
    return attributeComment(["#","[",...a,"]"]);
  });
}
function record(e:Entry,arity:Arity,records:Shapes,notes:(n:number)=>Row,base=0){
  const {d,at}=e,t=d.row.slice(d.start-1);
  const extra=bind(t,"pub struct @name<'tcx,T>@@body");
  const h=extra??read(t,"pub struct @name<'tcx>@@body"),id=h.name[0];
  const fields=recordFields(inside(h.body));
  const env=new Map(arity);
  if(extra)env.set("T",0);
  const defaults=d.attrs.some(a=>a.includes("Default")),suffix=extra?"<$tcx, T>":"<$tcx>";
  const out=[...notes(at+base+1),...attrs(e),`export ${defaults?"class":"interface"} ${id}${suffix} {`];
  const shapes=new Map<string,string>();
  let offset=base+at+d.row.indexOf("{")+1;
  for(const [k,f] of fields){
    const ty=type(f.type,env);
    need(f.vis==="pub"&&!f.initial&&(!defaults||ty.startsWith("Vec<")),"public query field");
    shapes.set(k,ty);
    out.push(...notes(offset+1).map(s=>"    "+s),`    ${typeName(k)}: ${ty}${defaults?" = [];":","}`);
    offset+=f.type.length+4;
  }
  records.set(id,shapes);
  return [...out,"}"].join("\n");
}

// A two-payload pattern uses the same descriptive field names as the
// outlives iterator consumers. Constructor, tag and operand order come
// from the enum so no data passes through an array of mixed values.
function binaryCases(e:Entry,arity:Arity,notes:(n:number)=>Row){
  const h=read(e.d.row.slice(e.d.start-1),"pub enum @name<'tcx>@@body"),name=h.name[0];
  const map=variants(inside(h.body)),tags:Row=[],members:Row=[],build:Row=[],types:Row=[];
  const labels=new Map([["ty.Region<$tcx>","r_b"],["ty.ParamTy","param_b"],["ty.AliasTy<$tcx>","alias_b"]]);
  for(const [k,v] of map){
    const key=typeName(k);
    need(v.tuple?.length===2,"binary relation");
    const [left,right]=v.tuple.map(t=>type(t,arity)),label=labels.get(right);
    need(left==="ty.Region<$tcx>"&&label,"outlives relation");
    tags.push(key+': "'+key+'"');
    types.push(`    ${key}: [${left}, ${right}],`);
    members.push(`    | {tag:"${key}"; r_a:T["${key}"][0]; ${label}:T["${key}"][1]}`);
    build.push(`    ${key}<$tcx>(r_a: ${left}, ${label}: ${right}): source.${name}<$tcx> {
        return {tag: "${key}", r_a, ${label}}
    },`);
  }
  return {name,code:[...notes(e.at+1),...attrs(e),`export type ${name}<$tcx> = Variant<{`,...types,"}>",
    `export const ${name} = constructors`].join("\n"),
    api:`export type Variant<T extends Record<${Array.from(map.keys(),k=>JSON.stringify(k)).join("|")}, [unknown, unknown]>> =
${members.join("\n")}
export const ${name} = {
    Tag: {${tags.join(", ")}} as const,
${build.join("\n")}
}`};
}

function api(ctx:RecordIndex){
  const s=ctx.scope;
  const diag=definition(s,"DropCheckOverflow","struct","rustc_middle::diagnostics");
  signature(diag,`pub(crate) struct DropCheckOverflow<'tcx> {
    #[primary_span] pub span:Span, pub ty:Ty<'tcx>, pub overflow_ty:Ty<'tcx>,
  }`);
  need(ctx.load(diag)?.includes("export interface DropCheckOverflow<"),"overflow diagnostic");
  ctx.link(diag);
  const diagPath=ctx.relative(diag);
  const cx=definition(s,"TyCtxt","struct","rustc_middle::ty::context");
  signature(cx,"pub fn dcx(self)->DiagCtxtHandle<'tcx>");
  const unit=s.find(["NoSolution"]),wrapper=unit?.owner.find(["NoSolutionOrRerunNonErased"]);
  need(unit?.owner.id==="rustc_type_ir::solve"&&wrapper,"unit reexport");
  const unitPath=unitWrapper(ctx,unit,wrapper,unit.name);
  const project=(names:string[])=>{
    const specs=names.map(n=>ctx.typeImport(s,n.split("::"),true));
    need(new Set(specs).size===1,"shared type module");
    return specs[0];
  };
  const canonical=project(["Canonical","CanonicalQueryInput","QueryResponse"].map(k=>"crate::infer::canonical::"+k));
  const ty=project(["GenericArg","Ty","ParamEnvAnd","AliasTerm","AliasTy","Term","Predicate","Region","ParamTy","UserType","Unnormalized"].map(k=>"ty::"+k));
  const solve=project(["solve::PredefinedOpaques"]);
  return {diagPath,unitPath,ty,solve,canonical,span:project(["rustc_span::Span"])};
}

export function queryData(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["FromIterator","CanonicalQueryInput","DropCheckOverflow","emit_err","NoSolution"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["mod","struct","type","enum","impl"],true,true);
  need(plan&&plan.items[0].kind==="mod"&&plan.items.at(-1)?.kind==="enum","query module with relation");
  const {items,groups,notes}=plan,ctx=resolve.recordIndex(),s=ctx.scope;
  const paths=derives.map(k=>"rustc_macros::"+k);
  const macros=checkImports(resolve,groups.flat(),[...paths,"rustc_span::Span","crate::diagnostics::DropCheckOverflow",
    ...["Canonical","CanonicalQueryInput","QueryResponse"].map(k=>"crate::infer::canonical::"+k),
    "crate::traits::solve","crate::traits::solve::NoSolution",...["ty","ty::GenericArg","ty::Ty","ty::TyCtxt"].map(k=>"crate::"+k)]);
  for(const d of derives)need(s.find([d])?.owner.id==="rustc_macros","derive provider");
  need(["Vec","Option","Some","FromIterator","IntoIterator","vec"].every(k=>s.prelude(k))&&s.primitive("usize")&&s.primitive("bool"),"query prelude");
  const entry=items[0],m=read(entry.d.row,"pub mod @module@@body"),mod=typeName(m.module[0]);
  const child=implementationItems(inside(m.body),["struct"],false);
  need(child&&child.items.length,"operation records");
  const opTypes=["Predicate","Ty","Unnormalized","UserType"];
  need(checkImports(resolve,child.groups.flat(),[...paths,...opTypes.map(k=>"crate::ty::"+k)])===macros,"nested derives");
  const sub:Arity=new Map(opTypes.map(k=>[k,k==="Unnormalized"?2:1]));
  const arity:Arity=new Map([
    ...["bool","usize","ty.ParamTy"].map(k=>[k,0] as const),
    ...["Vec","Option","Ty","GenericArg","ty.Region","ty.GenericArg","ty.AliasTy","ty.AliasTerm","ty.Term","ty.Predicate","solve.PredefinedOpaques"].map(k=>[k,1] as const),
    ...["Canonical","CanonicalQueryInput","QueryResponse","ty.ParamEnvAnd"].map(k=>[k,2] as const),
  ]);
  declare(child.items,sub);
  for(const [key,n] of sub)if(!opTypes.includes(key))arity.set(mod+"."+key,n);
  declare(items,arity);
  const {diagPath,unitPath,ty,solve,canonical,span}=api(ctx);
  const code=[...notes(entry.at+1),`import type {StableHash, TypeFoldable, TypeVisitable} from "${macros}"
import type {Span} from "${span}"
import type {DropCheckOverflow} from "${diagPath}"
import type {Canonical, CanonicalQueryInput, QueryResponse} from "${canonical}"
import type * as solve from "${solve}"
export {NoSolution} from "${unitPath}"
import type * as ty from "${ty}"
import type {GenericArg, Ty} from "${ty}"`];
  const relation=items.at(-1)!;
  code.push(`import {TyCtxt, Vec, Option, bool, usize, Variant, ${typeName(relation.d.row[relation.d.start+1])} as constructors} from "${ctx.relative(s,"api")}"
import type {Predicate, Unnormalized, UserType} from "${ty}"`);
  const inner=child.items.map(e=>record(e,sub,new Map(),notes,entry.at+entry.d.row.indexOf("{")+1));
  code.push(`export namespace ${mod} {
${indent(inner.join("\n"))}
}`);
  const shapes:Shapes=new Map();
  let impls=0;
  for(let j=1;j<items.length-1;j++){
    const e=items[j];
    if(e.kind==="struct")code.push(record(e,arity,shapes,notes));
    else if(e.kind==="type"){
      const row=e.d.row,extra=bind(row,"pub type @name<'tcx,T>=@@@ty;");
      const h=extra??read(row,"pub type @name<'tcx>=@@@ty;");
      const env=new Map(arity);
      if(extra)env.set("T",0);
      code.push(...notes(e.at+1),`export type ${h.name[0]}${extra?"<$tcx, T>":"<$tcx>"} =\n    ${type(h.ty,env)};`);
    }else{
      need(e.kind==="impl"&&impls<2,"query implementation");
      code.push(...notes(e.at+1));
      if(impls++===0){
        const owner=e.d.row[e.d.start+5];
        const prev=code.findLastIndex(t=>t.includes("export class "+owner+"<$tcx> {"));
        need(prev!==-1,"default query record receiver");
        code[prev]=code[prev].slice(0,-1)+reportFirst(e.d,shapes);
      }
      else{
        need(items[j+1]?.kind==="impl","matching FromIterator");
        code.push(collectFields(e.d,items[++j].d,shapes));
      }
    }
  }
  need(impls===2,"query methods");
  const data=binaryCases(relation,arity,notes);
  ctx.provide(s,"api",`import type * as source from "${ctx.relative(s)}"
import type * as ty from "${ty}"
import type {DropCheckOverflow} from "${diagPath}"
export type {Option, bool, usize} from "@rc2ts/compat"
export type Vec<T> = T[]
export interface TyCtxt<I> { dcx(): {emit_err(error: DropCheckOverflow<I>): void} }
${data.api}
`);
  return [...code,data.code,...notes(Infinity),""].join("\n");
}
