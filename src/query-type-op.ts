import {proofQuery} from "./query-proof";
import {defaultVectorPair,recursiveDrop} from "./query-drop";
// Static calls on a trait bound still dispatch through the selected impl.
// Keep the type argument and its runtime method table together.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {find,same} from "./query-contract";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {readDirective,type Directives,type Use} from "./use";

type Method={name:string;ty:string;row:Row;query?:string;body:string};
function checkImports(scope:RecordScope,items:Use[],local:string){
  const seen=new Set<string>();
  for(const use of items){
    const path=use.path.join("::");
    need(!use.glob&&!use.extern&&use.path.at(-1)===use.local&&!seen.has(use.local),"query input names");
    const provider=scope.find(use.path),got=scope.find([use.local]);
    need(provider&&sameBinding(got,provider)&&(use.local===local?use.vis==="pub":!use.vis),"query binding "+path);
    seen.add(use.local);
  }
  return seen;
}

function common(scope:RecordScope,trait:string){
  need(scope.prelude("Option")&&scope.prelude("Some")&&scope.prelude("None")&&scope.prelude("Result"),"query prelude");
  const api=find(scope,"super::"+trait),owner=api.owner;
  need(api.kind==="trait"&&scope.parent?.()===owner&&api.name===trait,"query trait");
  for(const id of ["InferCtxt","TyCtxt","ParamEnvAnd","CanonicalQueryInput","CanonicalQueryResponse","NoSolution"])
    same(scope,id,binding(owner,id));
  const d=owner.source().items.get(api.name);
  need(d&&d.vis==="pub","query declaration");
  const p=read(d.row.slice(d.start),`trait @trait<'@l>:fmt::Debug+Copy+TypeFoldable<TyCtxt<'@l>>+'@l{
    type @output:TypeFoldable<TyCtxt<'@l>>+PartialEq;
    fn @fast(@infcx:&InferCtxt<'@l>,@key:&ParamEnvAnd<'@l,Self>,)->Option<Self::@output>;
    fn @perform(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,Self>>,)->Result<CanonicalQueryResponse<'@l,Self::@output>,NoSolution>;
    @@@defaults}`,{trait:[trait]});
  // The rest must have implementations, never silently omit an obligation.
  for(let at=0;at<p.defaults.length;){
    const end=itemEnd(p.defaults,at),r=p.defaults.slice(at,end);
    need(end>at&&r[0]==="fn"&&r.at(-1)==="}","unimplemented query requirement");
    at=end;
  }
  const param=binding(scope,"ParamEnvAnd","struct"),canonical=binding(scope,"CanonicalQueryInput","type");
  signature(param.owner,"pub struct ParamEnvAnd<'tcx,T>{pub param_env:ParamEnv<'tcx>,pub value:T,}");
  signature(canonical.owner,"pub type CanonicalQueryInput<'tcx,V>=ir::CanonicalQueryInput<TyCtxt<'tcx>,V>;");
  signature(canonical.owner,"pub type CanonicalQueryResponse<'tcx,T>=&'tcx Canonical<'tcx,QueryResponse<'tcx,T>>;");
  need(canonical.owner===binding(scope,"CanonicalQueryResponse","type").owner,"canonical response");
  const queries=scope.find(["rustc_middle","queries"])?.owner.child("queries");
  need(queries,"missing query API");
  return {queries,trait:p.trait,fast:p.fast,perform:p.perform,output:p.output};
}

function dispatch(scope:RecordScope,decl:Row,a:Captures,queries:RecordScope):Method{
  const p=read(decl,`impl<'@l> @bound<'@l> for @@@target{
    fn @method(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,@op<'@l,Self>>>,)
    ->Result<CanonicalQueryResponse<'@l,Self>,NoSolution> @@block}`,a);
  const target=read(p.target,"@@@path<'@l>",p);
  need(target.path.length===1||target.path.length===3&&target.path[0]==="ty"&&target.path[1]==="::","input type path");
  const name=typeName(target.path.at(-1)!),ty=target.path.join(""),b=find(scope,ty);
  need(b.name===name&&(b.kind==="struct"||b.kind==="type"),"named query receiver");
  const body=inside(p.block),call=bind(body,"@tcx.@query(@input)",p);
  let expression:string,query:string|undefined;
  if(call){
    query=typeName(call.query[0]);
    same(queries,ty,b);
    const tyArg=ty+"<'tcx>";
    signature(queries,"query "+query+"(goal:CanonicalTypeOp"+p.op[0]+"Goal<'tcx,"+tyArg+">)"+
      "->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,"+tyArg+">>,NoSolution,>{");
    expression=print(call,"return @tcx.@query(@input);");
  }else{
    const d=read(body,"unreachable!(@@message)",p),message=stringToken(d.message[0]);
    need(message!==undefined&&!/[{}]/.test(message)&&scope.prelude("unreachable")&&!scope.macro(["unreachable"]),"unreachable body");
    expression="throw Error("+JSON.stringify("internal error: entered unreachable code: "+message)+");";
  }
  const params={...p,name:[name]};
  return {name,ty:b.owner.id+"::"+b.name,row:target.path,query,body:print(params,`export class @name<@l> implements @bound<@l, ty.@name<@l>> {
    @method(
        @tcx: TyCtxt<@l>,
        @input: CanonicalQueryInput<@l, ParamEnvAnd<@l, @op<@l, ty.@name<@l>>>>,
    ): Result<CanonicalQueryResponse<@l, ty.@name<@l>>, NoSolution> {
        `)+expression+"\n    }\n}"};
}

function normalizable(ctx:RecordIndex,uses:Use[],items:Row[],notes:Row[]){
  const {scope}=ctx;
  const p=read(items[0],`impl<'@l,@T>super::@trait<'@l>for @op<'@l,@T>where @T:@bound<'@l>+'@l,{
    type @output=@T;
    fn @fast(@infcx:&InferCtxt<'@l>,@key:&ParamEnvAnd<'@l,Self>)->Option<@T>{
      let @value=@key.value.value.skip_normalization();
      if !@value.has_aliases(){Some(@infcx.deeply_resolve_ignoring_regions(@value))}else{None}
    }
    fn @perform(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,Self>>,)->
      Result<CanonicalQueryResponse<'@l,Self::@output>,NoSolution>{@T::@method(@tcx,@input)}
  }`);
  const bound={l:p.l,op:p.op,bound:p.bound,method:p.method};
  read(items[1],`pub trait @bound<'@l>:PartialEq+fmt::Debug+TypeFoldable<TyCtxt<'@l>>+Lift<TyCtxt<'@l>>+Copy{
    fn @method(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,@op<'@l,Self>>>,)->
      Result<CanonicalQueryResponse<'@l,Self>,NoSolution>;
  }`,bound);
  need(["PartialEq","Copy"].every(id=>scope.prelude(id))&&
    ["Lift","TypeFoldable","TypeVisitableExt"].every(id=>binding(scope,id,"trait").owner.id.startsWith("rustc_type_ir::")),
    "normalizable supertraits");
  const seen=checkImports(scope,uses,p.op[0]),q=common(scope,p.trait[0]);
  const required=["fmt","NoSolution",p.op[0],"ty","Lift","ParamEnvAnd","TyCtxt","TypeFoldable","TypeVisitableExt",
    "InferCtxt","CanonicalQueryInput","CanonicalQueryResponse"];
  for(const id of required)need(seen.delete(id),"missing query import "+id);
  for(const key of ["fast","perform","output"] as const)need(q[key][0]===p[key][0],"wrong trait member "+key);
  const op=scope.find(p.op);
  need(op?.kind==="struct"&&op.name===p.op[0],"query operator");
  const parent=op.owner.parent?.();
  need(parent,"type op owner");
  const decl=op.owner.inlineSource?.(parent)?.items.get(op.name);
  need(decl&&decl.vis==="pub","type op declaration");
  read(decl.row.slice(decl.start),"struct @op<'@l,@T>{pub value:Unnormalized<'@l,@T>,}",bound);
  same(op.owner,"Unnormalized",find(scope,"ty::Unnormalized"));
  const ir=binding(scope,"TypeVisitableExt","trait").owner;
  signature(ir,"fn has_aliases(&self)->bool{");
  signature(ir.parent?.()?.child("unnormalized"),"pub fn skip_normalization(self)->T{");
  signature(find(scope,"ty::Unnormalized").owner,"pub type Unnormalized<'tcx,T>=ir::Unnormalized<TyCtxt<'tcx>,T>;");
  signature(binding(scope,"InferCtxt").owner,"pub fn deeply_resolve_ignoring_regions<T>(&self,value:T)->T where T:TypeFoldable<TyCtxt<'tcx>>,");
  signature(parent,"pub type CanonicalTypeOp"+op.name+"Goal<'tcx,T>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::"+op.name+"<'tcx,T>>>;");
  const methods=items.slice(2).map(row=>dispatch(scope,row,bound,q.queries));
  for(const m of methods)if(m.row.length===1)seen.delete(m.name);
  need(!seen.size&&new Set(methods.map(m=>m.ty)).size===methods.length,"distinct query impls");
  // Preserve the selected receiver at each call. Splitting the known
  // implementations lets native Bun specialize their virtual calls. The
  // fallback still accepts method tables from downstream implementations.
  const call=print(p,"return @T.@method(@tcx, @input);");
  const dispatches=methods.map(m=>print(p,"if (@T instanceof ")+m.name+") "+call);
  const spec=JSON.stringify(ctx.relative(scope,"imports"));
  ctx.provide(scope,"imports",contracts(ctx,methods,op.name));
  return [`import type { NoSolution, ParamEnvAnd, TyCtxt, InferCtxt, CanonicalQueryInput, CanonicalQueryResponse, TypeVisitableExt, ${op.name} } from ${spec};`,
    `import type * as ty from ${spec};`,`export type { ${op.name} };`,
    'import { Some, None, type Option, type Result } from "@rc2ts/compat";',"",...notes[0],
    print(p,`export function @trait<@l, @T extends TypeVisitableExt>(@T: @bound<@l, @T>) {
    type Self = @op<@l, @T>;
    type @output = @T;
    return {
        @fast(@infcx: InferCtxt<@l>, @key: ParamEnvAnd<@l, Self>): Option<@T> {
            const @value = @key.value.value.skip_normalization();
            if (!@value.has_aliases()) {
                return Some(@infcx.deeply_resolve_ignoring_regions(@value));
            } else {
                return None;
            }
        },
        @perform(
            @tcx: TyCtxt<@l>,
            @input: CanonicalQueryInput<@l, ParamEnvAnd<@l, Self>>,
        ): Result<CanonicalQueryResponse<@l, @output>, NoSolution> {
            ${[...dispatches,call].join("\n            ")}
        },
    };
}`),"",...notes[1],print(p,`export interface @bound<@l, Self> {
    @method(
        @tcx: TyCtxt<@l>,
        @input: CanonicalQueryInput<@l, ParamEnvAnd<@l, @op<@l, Self>>>,
    ): Result<CanonicalQueryResponse<@l, Self>, NoSolution>;
}`),"",...methods.flatMap((m,i)=>[...notes[i+2],m.body,""])].join("\n");
}
function contracts(ctx:RecordIndex,methods:Method[],op:string){
  const {scope}=ctx;
  const target=scope.find([op])!;
  const types=methods.map(m=>"export type "+m.name+"<tcx> = Input<"+JSON.stringify(m.ty)+", tcx> & TypeVisitableExt;");
  const aliases=methods.flatMap(m=>m.query?[
    "    "+m.query+"(key: CanonicalQueryInput<tcx, ParamEnvAnd<tcx, "+op+"<tcx, "+m.name+"<tcx>>>>):",
    "        Result<CanonicalQueryResponse<tcx, "+m.name+"<tcx>>, NoSolution>;",
  ]:[]);
  return commonInputs(scope,`export interface TypeVisitableExt {
    has_aliases(): boolean;
}
${types.join("\n")}
export interface TyCtxt<tcx> {
${aliases.join("\n")}
}
export interface InferCtxt<tcx> {
    deeply_resolve_ignoring_regions<T extends TypeVisitableExt>(value: T): T;
}
`)+`export interface ${target.name}<tcx, T> {
    readonly value: { skip_normalization(): T };
}
`;
}

function commonInputs(scope:RecordScope,types="",paramEnv?:string){
  const ty=binding(scope,"ParamEnvAnd").owner;
  const id=(key:string)=>{
    const b=find(scope,key);
    return JSON.stringify(b.owner.id+"::"+b.name);
  };
  return `import type { Result } from "@rc2ts/compat";
declare const rust: unique symbol;
type Input<Name extends string, Region, T = never> = { readonly [rust]: readonly [Name, Region, T] };
export type NoSolution = Input<${id("NoSolution")}, never>;
export type CanonicalQueryInput<tcx, T> = Input<${id("CanonicalQueryInput")}, tcx, T>;
export type CanonicalQueryResponse<tcx, T> = Input<${id("CanonicalQueryResponse")}, tcx, T>;
${types}export interface ParamEnvAnd<tcx, T> {
    readonly param_env: ${paramEnv??"Input<"+JSON.stringify(find(ty,"ParamEnv").owner.id+"::ParamEnv")+", tcx>"};
    readonly value: T;
}
`;
}

function defaultQuery(ctx:RecordIndex,uses:Use[],item:Row){
  const {scope}=ctx,a=read(item,`impl<'@l>super::@trait<'@l> for @op<'@l>{
    type @output=@result<'@l>;
    fn @fast(@infcx:&InferCtxt<'@l>,@key:&ParamEnvAnd<'@l,Self>,)->Option<Self::@output>{
      @predicate(@infcx.tcx,@key.value.@field).then(@result::default)
    }
    fn @perform(@tcx:TyCtxt<'@l>,@input:CanonicalQueryInput<'@l,ParamEnvAnd<'@l,Self>>,)->
      Result<CanonicalQueryResponse<'@l,Self::@output>,NoSolution>{@tcx.@query(@input)}
  }`);
  const q=common(scope,a.trait[0]),seen=checkImports(scope,uses,"");
  for(const id of ["NoSolution",a.op[0],a.result[0],a.predicate[0],"ParamEnvAnd","TyCtxt",
    "InferCtxt","CanonicalQueryInput","CanonicalQueryResponse"])need(seen.delete(id),"missing query import "+id);
  for(const key of ["fast","perform","output"] as const)need(q[key][0]===a[key][0],"wrong trait member "+key);
  const op=scope.find(a.op),result=binding(scope,a.result[0],"struct"),predicate=binding(scope,a.predicate[0],"fn");
  need(!seen.size&&op?.kind==="struct"&&op.owner.parent?.()===result.owner&&op.name===a.op[0],"canonical op definition");
  const d=op.owner.inlineSource?.(result.owner)?.items.get(op.name);
  need(d&&d.vis==="pub","operation fields");
  read(d.row.slice(d.start),"struct @op<'@l>{pub @field:Ty<'@l>,}",a);
  same(op.owner,"Ty",binding(predicate.owner,"Ty","struct"));
  same(q.queries,a.result[0],result);
  signature(result.owner,print(a,"pub type GOAL<'tcx>=CanonicalQueryInput<'tcx,ty::ParamEnvAnd<'tcx,type_op::@op<'tcx>>>;").replace("GOAL","Canonical"+op.name+"Goal"));
  signature(q.queries,print(a,"query @query(goal:GOAL<'tcx>)->Result<&'tcx Canonical<'tcx,canonical::QueryResponse<'tcx,@result<'tcx>>>,NoSolution,>{").replace("GOAL","Canonical"+op.name+"Goal"));
  signature(binding(scope,"InferCtxt").owner,"pub tcx:TyCtxt<'tcx>,");
  const defaults=defaultVectorPair(ctx,result),test=recursiveDrop(ctx,predicate);
  const spec=JSON.stringify(ctx.relative(scope,"imports"));
  const types=commonInputs(scope);
  ctx.provide(scope,"imports",types+`
import type { Ty, TyCtxt as Context } from ${JSON.stringify(test.input)};
import { ${a.result[0]} } from ${JSON.stringify(defaults)};
export { ${a.result[0]} };
export { ${a.predicate[0]} } from ${JSON.stringify(test.module)};
export { type Result, type Option } from "@rc2ts/compat";
`+print(a,`export interface @op<tcx> { readonly @field: Ty<tcx> }
export type TyCtxt<tcx> = Context<tcx> & {
    @query(key: CanonicalQueryInput<tcx, ParamEnvAnd<tcx, @op<tcx>>>):
        Result<CanonicalQueryResponse<tcx, @result<tcx>>, NoSolution>;
};
export interface InferCtxt<tcx> { readonly tcx: TyCtxt<tcx> }
`));
  return print(a,`import { @result, NoSolution, ParamEnvAnd, TyCtxt, InferCtxt, CanonicalQueryInput, CanonicalQueryResponse, @predicate, @op, Option, Result } from `)+spec+print(a,`;

export function @trait<@l>() {
    type Self = @op<@l>;
    type @output = @result<@l>;
    return {
        @fast(
            @infcx: InferCtxt<@l>,
            @key: ParamEnvAnd<@l, Self>,
        ): Option<@output> {
            return @predicate(@infcx.tcx, @key.value.@field) ? new @result<@l>() : null;
        },
        @perform(
            @tcx: TyCtxt<@l>,
            @input: CanonicalQueryInput<@l, ParamEnvAnd<@l, Self>>,
        ): Result<CanonicalQueryResponse<@l, @output>, NoSolution> {
            return @tcx.@query(@input);
        },
    };
}`);
}

export function queryOperation(tokens:Row,get:()=>RecordIndex){
  const proof=tokens.includes("register_obligation")&&tokens.includes("WellFormed");
  const defaults=tokens.includes("then")&&tokens.includes("default")&&!tokens.includes("trait");
  if(!tokens.includes("try_fast_path")||!tokens.includes("perform_query")||!tokens.includes("impl")||
    !defaults&&!proof&&(!tokens.includes("skip_normalization")||!tokens.includes("has_aliases")||!tokens.includes("trait")))return;
  const imports:Directives={uses:[],modules:[]},items:Row[]=[],notes:Row[]=[];
  let pending:Row=[];
  for(let at=0;at<tokens.length;){
    if(tokens[at].startsWith("//")){pending.push(tokens[at++]);continue;}
    if(!items.length&&(tokens[at]==="use"||tokens[at]==="pub"&&tokens[at+1]==="use")){
      const end=readDirective(tokens,at,imports);need(end>at,"invalid query import");at=end;continue;
    }
    const end=itemEnd(tokens,at);
    need(end>at,"unbalanced query declaration");
    const raw=tokens.slice(at,end);
    items.push(raw.filter(t=>!t.startsWith("//")));
    notes.push([...pending,...raw.filter(t=>t.startsWith("//"))]);pending=[];at=end;
  }
  if(proof&&items.length===2&&!imports.modules.length){
    const ctx=get(),s=ctx.scope;
    const result=proofQuery(ctx,items,notes,a=>{
      const q=common(s,a.trait[0]),seen=checkImports(s,imports.uses,a.op[0]);
      for(const id of ["Obligation","ObligationCause","NoSolution",a.op[0],"ty","ParamEnvAnd","TyCtxt",
        "InferCtxt","CanonicalQueryInput","CanonicalQueryResponse","ObligationCtxt",a.helper[0]])need(seen.delete(id),"missing query import "+id);
      for(const key of ["fast","perform","output"] as const)need(q[key][0]===a[key][0],"wrong trait member "+key);
      need(!seen.size,"unused proof import");
      return {queries:q.queries,types:commonInputs(s,"","ty.ParamEnv<tcx>")};
    });
    return [result,...pending,""].join("\n");
  }
  if(defaults&&items.length===1&&!imports.modules.length)return [...notes[0],defaultQuery(get(),imports.uses,items[0]),...pending,""].join("\n");
  need(items.length>=3&&!imports.modules.length,"associated query items");
  return [normalizable(get(),imports.uses,items,notes),...pending,""].join("\n").trimEnd()+"\n";
}
