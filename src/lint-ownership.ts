// Ownership diagnostics dispatch on the resolved item, then inspect types
// in guard order. In particular a failed guard must continue to later
// arms for the same item, without evaluating the lazy suggestion.
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {passBindings} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {diagnosticAlternatives} from "./lint-queries";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {threadFlags} from "./thread-flags";
import {need} from "./traversal-model";
import type {Use} from "./use";
import {substitute} from "./visitor-walker";

const quote=(s:string)=>JSON.stringify(s);
type Pass={name:string;keys:Row;statics:{key:string;docs:Row;def:string}[];notes:Row};
type Inputs={scope:RecordScope;symbols:Map<string,string>;diags:Map<string,string>;keys:Set<string>};

function record(state:Inputs,id:string,type:string,fields:Record<string,string>,derive="Diagnostic"){
  const b=binding(state.scope,id,"struct");
  need(b.owner.id==="rustc_lint::diagnostics"&&decl(b).attrs.some(r=>r.join("")==="derive("+derive+")"),"derived diagnostic");
  const f=recordFields(decl(b).row.slice(formals(b).end+1,-1),r=>["label","suggestion_part","subdiagnostic"].includes(r[0]));
  need(f.size===Object.keys(fields).length&&[...f.values()].every(v=>state.scope.accessible(b.owner,v.vis)&&!v.initial),"diagnostic visibility");
  for(const [name,expected] of Object.entries(fields))requireShape(f.get(name)?.type??[],expected,{});
  need(!state.diags.has(id)||state.diags.get(id)===type,"incompatible diagnostic");
  state.diags.set(id,type);
}

function symbol(state:Inputs,key:string){
  const value=state.scope.find(["sym",typeName(key)])?.symbolValue;
  need(value!==undefined,"ownership item");
  state.symbols.set(key,value);
}

function emission(state:Inputs,a:Capture,row:Row,manual:boolean){
  const m=new MethodSyntax(row);
  m.need(a.cx,".","emit_span_lint","(");
  const key=typeName(m.take());
  need(state.keys.has(key),"declared lint");
  m.need(",",a.expr,".","span",",");
  const id=typeName(m.take()),data=m.group("{");
  m.need(",",")",";");m.done();
  const r:Capture={...a,key,id},fields:Row=[];
  if(manual){
    const ctor="krate, arg_ty, label:@arg.span, suggestion:@constructorId { krate, start_span:";
    const direct=shape(data,ctor+"@arg.span.shrink_to_lo(), end_span:@arg.span.shrink_to_hi(), },",r);
    if(!direct)requireShape(data,ctor+`@expr.span.shrink_to_lo().until(@arg.span.shrink_to_lo()),
      end_span:@arg.span.shrink_to_hi().until(@expr.span.shrink_to_hi()), },`,r);
    record(state,id,"Manual",{krate:"&'static str",arg_ty:"Ty<'@lt>",label:"Span",suggestion:r.constructorId});
    record(state,r.constructorId,"Spans",{krate:"&'static str",start_span:"Span",end_span:"Span"},"Subdiagnostic");
    fields.push("krate,","arg_ty,","label: @arg.span,","suggestion: @constructorId({","    krate,",
      direct?"    start_span: @arg.span.shrink_to_lo(),":"    start_span: @expr.span.shrink_to_lo().until(@arg.span.shrink_to_lo()),",
      direct?"    end_span: @arg.span.shrink_to_hi(),":"    end_span: @arg.span.shrink_to_hi().until(@expr.span.shrink_to_hi()),","}),");
  }else{
    const args="fn_path:@path_fn(@cx,@did),arg_ty,label:@arg.span,sugg:@suggest(),";
    const direct=shape(data,args,r);
    if(!direct){
      requireShape(data,args+"from_fn:@item==sym::@from,",r);
      symbol(state,r.from);
    }
    const expected:Record<string,string>={fn_path:"String",arg_ty:"Ty<'@lt>",label:"Span",sugg:a.ignore};
    if(!direct)expected.from_fn="bool";
    record(state,id,direct?"Named":"InPlace",expected);
    fields.push("fn_path: @path_fn(@cx, @did),","arg_ty,","label: @arg.span,","sugg: @suggest(),");
    if(!direct)fields.push("from_fn: @item === sym.@from,");
  }
  return substitute(`return @cx.emit_span_lint(
    @key,
    @expr.span,
    @id({
${indent(indent(fields.join("\n")))}
    }),
);`,r);
}

function arms(state:Inputs,c:MethodSyntax,a:Capture){
  const chunks:Row=[];
  while(c.peek()==="sym"){
    const r:Capture={...a},names=diagnosticAlternatives(c,id=>symbol(state,id));
    c.need("if");
    const criteria:Row=[];
    const raw=c.accept("let","ty","::","RawPtr","(");
    if(raw){
      r.inner=typeName(c.take());
      c.need(",","_mutbl",")","=","arg_ty",".","kind","(",")","&&");
    }
    const t=raw?r.inner:"arg_ty";
    const manual=c.accept("let","ty","::","Adt","(");
    if(manual){
      r.adt=typeName(c.take());
      c.need(",","_",")","=",t,".","kind","(",")","&&",r.adt,".","is_manually_drop","(",")",
        "&&","let","Some","(","krate",")","=");
      const query=typeName(c.take());
      need(!a.query||a.query===query,"crate query");a.query=r.query=query;
      c.need("(",a.cx,")");
    }else{
      if(c.accept(t,".","is_ref","(",")"))criteria.push(t+".is_ref()");
      else if(!raw&&c.accept(a.copy))criteria.push(a.copy);
      else{
        need(raw,"expected pointer guard");
        c.need(a.cx,".","type_is_copy_modulo_regions","(",t,")");
        criteria.push(a.cx+".type_is_copy_modulo_regions("+t+")");
      }
      if(c.accept("&&")){c.need("!",a.single);criteria.push("!"+a.single);}
    }
    c.need("=>");
    let code=emission(state,r,c.group("{"),manual);
    const env=[...state.keys,...state.diags.keys(),a.ignore,a.cx,a.did,a.item,a.path_fn,a.suggest,a.single,a.expr,a.arg,a.copy,
      "arg_ty","ptr","kind","krate","sym","matches","ty"];
    distinct([...env,...raw?[r.inner]:[],...manual?[r.adt,a.query]:[]]);
    if(manual){
      code=substitute(`let kind = ${t}.kind();
if (kind.tag === ty.Adt) {
    let { ${r.adt==="adt"?"adt":"adt: @adt"} } = kind;
    if (@adt.is_manually_drop()) {
        let krate = @query(@cx);
        if (krate != null) {
${indent(indent(indent(code)))}
        }
    }
}`,r);
    }else if(raw)code="if ("+criteria.join(" && ")+") {\n"+indent(code)+"\n}";
    if(raw)code=substitute(`let ptr = arg_ty.kind();
if (ptr.tag === ty.RawPtr) {
    let { ty: @inner } = ptr;
${indent(code)}
}`,r);
    const condition=["matches("+a.item+", "+names.join(", ")+")",...raw?[]:criteria].join(" && ");
    chunks.push("if ("+condition+") {\n"+indent(code)+"\n}");
  }
  c.need("_","=>","return",",");c.done();
  return chunks.join("\n");
}

function verify(ctx:RecordIndex,a:Capture){
  const s=ctx.scope,cx=definition(s,"LateContext","struct","rustc_lint::context");
  const hir=definition(s,"Expr","struct","rustc_hir::hir");
  definition(s,"LintContext","trait",cx.id);
  definition(s,"DefId","struct","rustc_span::def_id");
  definition(s,"Arm","struct",hir.id);
  const id=binding(hir,"HirId","struct");
  signature(id.owner,"pub struct HirId {pub owner:OwnerId,pub local_id:ItemLocalId,}");
  need(decl(id).attrs.some(r=>r[0]==="derive"&&r.includes("PartialEq")),"HIR identity");
  for(const id of ["ExprKind","Node","StmtKind"])definition(s,id,"enum",hir.id);
  for(const text of ["pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,","Call(&'hir Expr<'hir>,&'hir [Expr<'hir>]),",
    "MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),","Path(QPath<'hir>),",
    "Stmt(&'hir Stmt<'hir>),","Semi(&'hir Expr<'hir>),","Arm(&'hir Arm<'hir>),","pub body:&'hir Expr<'hir>,",
    "pub fn can_have_side_effects(&self)->bool"])signature(hir,text);
  for(const text of ["pub fn type_is_copy_modulo_regions(&self,ty:Ty<'tcx>)->bool",
    "pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res",
    "fn emit_span_lint<S:Into<MultiSpan>>(&self,lint:&'static Lint,span:S,decorator:impl for<'a>Diagnostic<'a>,)"])signature(cx,text);
  signature(cx.find(["Res"])?.owner,"pub fn opt_def_id(&self)->Option<DefId>");
  const tcx=cx.find(["TyCtxt"])?.owner,results=cx.find(["ty","TypeckResults"])?.owner;
  signature(results,"pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>");
  signature(results,"pub fn expr_ty(&self,expr:&hir::Expr<'_>)->Ty<'tcx>");
  signature(tcx,"pub fn get_diagnostic_name(self,id:DefId)->Option<Symbol>");
  const map=tcx?.find(["crate","hir","map"])?.owner.child("map");
  signature(map,"pub fn parent_hir_node(self,hir_id:HirId)->Node<'tcx>");
  signature(map,"pub fn hir_parent_iter(self,current_id:HirId)->impl Iterator<Item=(HirId,Node<'tcx>)>");
  const span=hir.find(["Span"])?.owner.parent?.();
  for(const text of ["pub fn find_ancestor_inside_same_ctxt(mut self,outer:Span)->Option<Span>",
    "pub fn shrink_to_hi(self)->Span","pub fn shrink_to_lo(self)->Span","pub fn until(self,end:Span)->Span"])signature(span,text);
  const sty=definition(s,"ty::TyKind","type","rustc_middle::ty::sty"),types=sty.find(["ir","TyKind"])?.owner;
  need(types?.id==="rustc_type_ir::ty_kind"&&tcx?.parent?.()===sty.parent?.(),"type definitions");
  signature(sty,"pub fn is_ref(self)->bool");
  signature(sty.parent?.()?.child("adt"),"pub fn is_manually_drop(self)->bool");
  for(const id of ["RawPtr","Adt"])need(s.variant(["ty",id])?.owner===types,"type pattern");
  signature(types,"RawPtr(I::Ty,Mutability),");signature(types,"Adt(I::AdtDef,I::GenericArgs),");
  const flag=binding(s,a.flag,"fn"),macro=s.macro([a.flag]);
  need(macro?.owner===flag.owner&&macro.name===flag.name&&flag.owner.parent?.()?.parent?.()===tcx?.parent?.(),"path printers");
  signature(flag.owner,"pub fn def_path_str(self,def_id:impl IntoQueryKey<DefId>)->String");
  const query=binding(s,a.query,"fn"),dep=ctx.load(query.owner),d=decl(query);
  need(query.owner.find(["LateContext"])?.owner===cx&&dep?.includes("export function "+query.name+"(")&&
    dep.includes(": LateContextBase): Option<string> {"),"translated crate query");
  requireShape(d.row.slice(d.start,d.row.indexOf("{")),"fn @query(@cx:&LateContext<'_>)->Option<&'static str>",{query:a.query});
  const ignore=binding(s,a.ignore,"enum");
  need(ignore.owner.id==="rustc_lint::diagnostics"&&decl(ignore).attrs.some(r=>r.join("")==="derive(Subdiagnostic)"),"ignore diagnostic");
  const v=variants(decl(ignore).row.slice(formals(ignore).end+1,-1),r=>["multipart_suggestion","suggestion_part","note"].includes(r[0]));
  const note=v.get(a.note),fields=v.get(a.suggestion)?.fields;
  need(v.size===2&&note&&!note.tuple&&!note.fields&&fields?.size===2&&
    ["start_span","end_span"].every(k=>fields.get(k)?.type.join("")==="Span"),"suggestion cases");
  need(s.prelude("String")&&s.prelude("Some")&&s.primitive("bool"),"standard inputs");
  return {hir,types,flag,query,index:[...v.keys()].indexOf(a.note)};
}

function contracts(a:Capture,state:Inputs,index:number){
  return substitute(`export type DefId={};
export interface Span {
    shrink_to_lo():Span;
    shrink_to_hi():Span;
    until(end:Span):Span;
    find_ancestor_inside_same_ctxt(outer:Span):Span|null;
}
export interface Ty {
    is_ref():boolean;
    kind():{tag:ty.RawPtr;ty:Ty}|{tag:ty.Adt;adt:{is_manually_drop():boolean}}|{tag:Exclude<ty,ty.RawPtr|ty.Adt>;node:unknown};
}
export interface Expr<T>{
    hir_id:unknown;
    span:Span;
    can_have_side_effects():boolean;
    kind:{tag:ExprKind.Call;path:Expr<T>;args:readonly Expr<T>[]}|{tag:ExprKind.MethodCall;arg:Expr<T>}
        |{tag:ExprKind.Path;qpath:unknown}|{tag:Exclude<ExprKind,ExprKind.Call|ExprKind.MethodCall|ExprKind.Path>;node:unknown};
}
export interface Arm<T>{body:Expr<T>}
type Stmt<T>={kind:{tag:StmtKind.Semi;e:Expr<T>}|{tag:Exclude<StmtKind,StmtKind.Semi>;node:unknown}};
type Parent<T>={tag:Node.Stmt;stmt:Stmt<T>}|{tag:Node.Arm;arm:Arm<T>}|{tag:Exclude<Node,Node.Stmt|Node.Arm>;node:unknown};
type Range={start_span:Span;end_span:Span};
type Spans=Range & {krate:string};
export type @ignore={tag:${index}} | ({tag:${1-index}} & Range);
export const @ignore={
    @note:{tag:${index} as const},
    @suggestion(v:Range):@ignore{return {tag:${1-index},start_span:v.start_span,end_span:v.end_span};}
};
type Base={arg_ty:Ty;label:Span};
type Named=Base & {fn_path:string;sugg:@ignore};
type InPlace=Named & {from_fn:boolean};
type Manual=Base & {krate:string;suggestion:Spans};
${[...state.diags].map(([id,type])=>"export const "+id+" = record<"+type+">;").join("\n")}
export interface LateContext<T> {
    tcx: Parameters<typeof @query>[0]["tcx"] & {
        def_path_str(did:DefId):string;
        parent_hir_node(id:unknown):Parent<T>;
        hir_parent_iter(id:unknown):{nth(n:number):readonly [unknown,Parent<T>]|null};
        get_diagnostic_name(did:DefId):string|null;
    };
    qpath_res(qpath:unknown,id:unknown):{opt_def_id():DefId|null};
    typeck_results():{
        expr_ty(e:Expr<T>):Ty;
        type_dependent_def_id(id:unknown):DefId|null;
    };
    type_is_copy_modulo_regions(t:Ty):boolean;
    emit_span_lint(lint:Lint,span:Span,diag:Named|InPlace|Manual):void;
}
export interface LateLintPass {
    name():string;
    get_lints():Lint[];
    check_expr<T>(cx:LateContext<T>,expr:Expr<T>):void;
}`,a);
}

function analyze(tokens:Row,a:Capture,state:Inputs){
  const notes:Row[]=[],plain:Row=[];
  let pending:Row=[];
  for(const t of tokens){
    if(t.startsWith("//"))pending.push(t);
    else{
      if(pending.length){notes.push(pending);pending=[];}
      plain.push(t);
    }
  }
  const at=plain.findIndex((t,i)=>t==="{"&&plain[i-2]==="match");
  need(at>0,"diagnostic item match");
  const c=new MethodSyntax(plain.slice(at)),branches=c.group("{");
  requireShape([...plain.slice(0,at),"{","}",...c.rest()],`impl<'@lt> LateLintPass<'@lt> for @name {
    fn check_expr(&mut self,@cx:&LateContext<'@lt>,@expr:&'@lt Expr<'@lt>){
      let (@did,@arg)=match @expr.kind {
        ExprKind::Call(path,[@arg]) if let ExprKind::Path(ref qpath)=path.kind=>{
          (@cx.qpath_res(qpath,path.hir_id).opt_def_id(),@arg)
        }
        ExprKind::MethodCall(_,@arg,_,_)=>{(@cx.typeck_results().type_dependent_def_id(@expr.hir_id),@arg)}
        _=>return,
      };
      if let Some(@did)=@did &&let Some(@item)=@cx.tcx.get_diagnostic_name(@did){
        let arg_ty=@cx.typeck_results().expr_ty(@arg);
        let @copy=@cx.type_is_copy_modulo_regions(arg_ty);
        let @single=@single_fn(@cx,@arg,@expr);
        let @suggest=||{
          if let Some((_,@node))=@cx.tcx.hir_parent_iter(@expr.hir_id).nth(0)
            &&let Node::Stmt(stmt)=@node
            &&let StmtKind::Semi(e)=stmt.kind
            &&e.hir_id==@expr.hir_id
            &&let Some(@span)=@arg.span.find_ancestor_inside_same_ctxt(@expr.span){
              @ignore::@suggestion{start_span:@expr.span.shrink_to_lo().until(@span),
                end_span:@span.shrink_to_hi().until(@expr.span.shrink_to_hi()),}
          }else{@ignore::@note}
        };
        match @item {};
      }
    }
  }
  fn @single_fn<'@lt>(@cx:&LateContext<'@lt>,@arg:&'@lt Expr<'_>,@drop:&'@lt Expr<'_>,)->bool{
    if @arg.can_have_side_effects(){
      if let Node::Arm(Arm{body,..})=@cx.tcx.parent_hir_node(@drop.hir_id){return body.hir_id==@drop.hir_id;}
    }
    false
  }
  fn @path_fn(@cx:&LateContext<'_>,@did:DefId)->String{@flag!(@cx.tcx.def_path_str(@did))}`,a);
  const body=arms(state,new MethodSyntax(branches),a);
  need(a.query&&state.diags.size&&state.symbols.size,"incomplete diagnostic inputs");
  return {body,notes,pending};
}

function render(a:Capture,keys:Row,body:string,notes:Row[]){
  const code=substitute(`export class @name extends declare_lint_pass("@name", [${keys.join(", ")}]) implements LateLintPass {
    check_expr<$@lt>(@cx: LateContext<$@lt>, @expr: Expr<$@lt>) {
        let @did: DefId | null, @arg: Expr<$@lt>;
        if (@expr.kind.tag === ExprKind.Call && @expr.kind.args.length === 1) {
            let { path } = @expr.kind;
            if (path.kind.tag !== ExprKind.Path) return;
            let { qpath } = path.kind;
            @did = @cx.qpath_res(qpath, path.hir_id).opt_def_id();
            @arg = @expr.kind.args[0];
        }
        else if (@expr.kind.tag === ExprKind.MethodCall) {
            @did = @cx.typeck_results().type_dependent_def_id(@expr.hir_id);
            @arg = @expr.kind.arg;
        }
        else return;
        if (@did == null) return;
        let @item = @cx.tcx.get_diagnostic_name(@did);
        if (@item == null) return;
        let arg_ty = @cx.typeck_results().expr_ty(@arg);
        let @copy = @cx.type_is_copy_modulo_regions(arg_ty);
        let @single = @single_fn(@cx, @arg, @expr);
        let @suggest = () => {
            let parent = @cx.tcx.hir_parent_iter(@expr.hir_id).nth(0);
            if (parent != null) {
                let [, @node] = parent;
                if (@node.tag === Node.Stmt) {
                    let { stmt } = @node;
                    if (stmt.kind.tag === StmtKind.Semi) {
                        let { e } = stmt.kind;
                        if (eq(e.hir_id, @expr.hir_id)) {
                            let @span = @arg.span.find_ancestor_inside_same_ctxt(@expr.span);
                            if (@span != null) {
                                return @ignore.@suggestion({
                                    start_span: @expr.span.shrink_to_lo().until(@span),
                                    end_span: @span.shrink_to_hi().until(@expr.span.shrink_to_hi()),
                                })
                            }
                        }
                    }
                }
            }
            return @ignore.@note
        };
${indent(indent(body))}
    }
}

function @single_fn<$@lt>(@cx: LateContext<$@lt>, @arg: Expr<$@lt>, @drop: Expr<$@lt>): boolean {
    if (@arg.can_have_side_effects()) {
        let @node = @cx.tcx.parent_hir_node(@drop.hir_id);
        if (@node.tag === Node.Arm) {
            let { body } = @node.arm;
            return eq(body.hir_id, @drop.hir_id)
        }
    }
    return false
}

function @path_fn(@cx: LateContext<"_">, @did: DefId): string {
    let _guard = @flag.new();
    try { return @cx.tcx.def_path_str(@did); }
    finally { _guard.drop(); }
}`,a);
  const anchor=["if ("+a.expr+".kind.tag === ExprKind.Call","else if ("+a.expr+".kind.tag === ExprKind.MethodCall",
    "function "+a.single_fn,"function "+a.path_fn];
  const lines=code.split("\n").flatMap(line=>{
    const t=line.trimStart(),pad=line.slice(0,line.length-t.length);
    if(!t.startsWith(anchor[0]??"###"))return [line];
    anchor.shift();
    return [...(notes.shift()??[]).map(c=>pad+c),line];
  });
  return [...lines,...notes.flat()];
}

export function ownershipLint(ctx:RecordIndex,compat:string,owner:RecordScope,provider:()=>string,pass:Pass,uses:Use[],row:Row,method:(fn:string)=>void){
  const s=ctx.scope,a:Capture={name:pass.name};
  const state:Inputs={scope:s,diags:new Map(),symbols:new Map(),keys:new Set(pass.keys)};
  const {body,notes,pending}=analyze(row,a,state);
  method("check_expr");
  const deps=verify(ctx,a);
  const allowed=new Set(["DefId","Arm","Expr","ExprKind","Node","StmtKind","declare_lint","declare_lint_pass","ty",
    a.flag,"sym",...state.diags.keys(),a.ignore,a.query,"LateContext","LateLintPass","LintContext"]);
  need(uses.every(u=>allowed.delete(u.local))&&!allowed.size,"ownership bindings");
  const names=uses.map(u=>u.local).filter(k=>k!=="LintContext"),levels=new Set<string>();
  const statics=pass.statics.flatMap(({def,docs})=>{
    const level=/new Lint\("[^"]+", Level\.(\w+),/.exec(def)?.[1];
    need(level,"lint level");levels.add(level);
    return [...docs,def.replace("new Lint(","declare_lint(").replace("Level."+level,level),""];
  });
  names.push(...levels,"matches","eq");
  distinct([...names,...pass.keys,pass.name,a.cx,a.expr,a.did,a.arg,a.item,a.copy,a.single,a.single_fn,a.suggest,a.node,a.span,
    a.path_fn,a.drop,"arg_ty","path","qpath","parent","stmt","e","body","_guard","krate","kind","ptr","record","Level","LateContextBase"]);
  const flags=threadFlags(deps.flag.owner,a.flag,compat);
  const spec=provider(),shared=passBindings(ctx,owner,spec,compat),query=ctx.link(deps.query.owner);
  const guard=ctx.provide(deps.flag.owner,"thread_flags",flags.ts);
  ctx.provide(s,"imports",[
    "import { Level, type Lint } from "+quote(spec)+";",
    "import { record } from "+quote(compat)+";",
    "import { "+a.query+" } from "+quote(query)+";",
    "export { "+a.query+" };",
    "export { "+a.flag+" } from "+quote(guard)+";",
    "export { matchesTag as matches } from "+quote(compat)+";",
    "export { declare_lint, declare_lint_pass } from "+quote(shared)+";",
    "export function eq(a:unknown,b:unknown){ return Bun.deepEquals(a,b); }",
    ...[...levels].map(id=>"export const "+id+" = Level."+id+";"),
    "export const sym = {",...[...state.symbols].map(([k,v])=>"    "+k+": "+quote(v)+","),"} as const;",
    ...["Node","StmtKind","ExprKind"].map(id=>variantTags(deps.hir,id)),variantTags(deps.types,"TyKind","ty"),
    contracts(a,state,deps.index)
  ].join("\n"));
  return ["import { "+names.join(", ")+" } from "+quote(ctx.relative(s,"imports"))+";","",...statics,...pass.notes,
    ...render(a,pass.keys,body,notes),...pending,""].join("\n");
}
