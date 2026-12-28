// Borrowed HIR walkers with guarded tuple-pattern arms, and crate queries
// returning static strings. Inputs describe the particular APIs read.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {unitAttribute} from "./lint-find";
import {MethodSyntax} from "./method-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {TraitProjections} from "./trait-projections";
import {need} from "./traversal-model";

type State={scope:RecordScope;symbols:Map<string,string>;attributes:Map<string,number>;notes:(at:number)=>Row};
const quote=(s:string)=>JSON.stringify(s);

function inputs(ctx:RecordIndex,s:State){
  const {scope}=ctx,cx=binding(scope,"LateContext","struct").owner,hir=binding(scope,"Expr","struct").owner;
  const tcx=binding(cx,"TyCtxt","struct").owner;
  need(binding(scope,"ExprKind","enum").owner===hir&&hir.id.startsWith("rustc_hir::")&&
    ["matches","Option","Some","None"].every(k=>scope.prelude(k))&&!scope.macro(["matches"])&&scope.primitive("str"),
    "unexpected expression or standard bindings");
  signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"pub fn peel_blocks(&self)->&Self");
  signature(hir,"Cast(&'hir Expr<'hir>,&'hir Ty<'hir>),");
  signature(hir,"MethodCall(&'hir PathSegment<'hir>,&'hir Expr<'hir>,&'hir [Expr<'hir>],Span),");
  signature(hir,"Call(&'hir Expr<'hir>,&'hir [Expr<'hir>]),");
  signature(hir,"Path(QPath<'hir>),");
  const id=binding(hir,"HirId","struct").owner;
  signature(id,"pub struct HirId {pub owner:OwnerId,pub local_id:ItemLocalId,}");
  need(id.source().items.get("HirId")?.attrs.some(a=>a[0]==="derive"&&a.includes("PartialEq")),"HirId equality");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub fn typeck_results(&self)->&'tcx ty::TypeckResults<'tcx>");
  signature(cx.find(["ty","TypeckResults"])?.owner,"pub fn type_dependent_def_id(&self,id:HirId)->Option<DefId>");
  signature(cx,"pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res");
  signature(cx.find(["Res"])?.owner,"pub fn opt_def_id(&self)->Option<DefId>");
  signature(tcx,"pub fn get_diagnostic_name(self,id:DefId)->Option<Symbol>");
  signature(cx,"pub fn expr_or_init<'a>(&self,mut expr:&'a hir::Expr<'tcx>)->&'a hir::Expr<'tcx>");
  const map=tcx.find(["crate","hir","map"])?.owner.child("map");
  signature(map,"pub fn hir_krate_attrs(self)->&'tcx [Attribute]");
  const owner=scope.macro(["find_attr"])!.owner;
  const attr=binding(owner,"Attribute","enum"),kind=binding(owner,"AttributeKind","enum");
  need(map?.find(["Attribute"])?.owner===attr.owner,"unrelated crate attributes");
  const plan=new TraitProjections(ctx);
  const imported=plan.importedEnum(attr,kind,binding(attr.owner,"Span","struct"));
  for(const [name,tag] of s.attributes)
    need(imported.model?.members.get(name)?.tag===tag,"unexpected attribute discriminant");
  plan.publish();
  ctx.provide(scope,"imports",[
    'import { AttributeKind } from '+quote(imported.spec)+';',
    'export const { '+[...s.attributes.keys()].join(", ")+' } = AttributeKind;',
    'export { find_crate_attr as find_attr, Some, None, Option, matchesTag as matches, record_ne as ne } from "@rc2ts/compat";',
    'export const sym = {',
    ...[...s.symbols].map(([k,v])=>"    "+k+": "+quote(v)+","),
    '} as const;',
    // A caller may refine the borrowed HIR with extra fields. Each child
    // and initializer must retain those fields when the walker returns it.
    'export type Expr<T> = ExprView<T> & T;',
    'interface ExprView<T> {',
    '    readonly hir_id: unknown;',
    '    readonly kind: {',
    '        readonly Cast: { expr: Expr<T>; ty: unknown } | null;',
    '        readonly MethodCall: { segment: unknown; expr: Expr<T>; args: readonly Expr<T>[]; span: unknown } | null;',
    '        readonly Call: { path: Expr<T>; args: readonly Expr<T>[] } | null;',
    '        readonly Path: { qpath: unknown } | null;',
    '    };',
    '    peel_blocks(): Expr<T>;',
    '}',
    'export interface LateContextBase {',
    '    readonly tcx: { hir_krate_attrs(): readonly ({ tag: 0; v0: number | { tag: number } } | { tag: 1 | 2 })[] };',
    '}',
    'export interface LateContext<T> {',
    '    readonly tcx: { get_diagnostic_name(id: {}): string | null };',
    '    typeck_results(): { type_dependent_def_id(id: unknown): {} | null };',
    '    qpath_res(path: unknown, id: unknown): { opt_def_id(): {} | null };',
    '    expr_or_init(e: Expr<T>): Expr<T>;',
    '}',""
  ].join("\n"));
}

function names(s:State,vars:Row){
  need(new Set(vars).size===vars.length,"ambiguous guard binding");
  for(const name of vars)need(!s.scope.find([typeName(name)])&&
    !["sym","matches","args","ne","Some","None","find_attr"].includes(name),"shadowed guard name");
}

function option(c:MethodSyntax){
  if(c.accept("None"))return "None";
  c.need("Some","(");
  const value=stringToken(c.take());
  need(value!==undefined,"expected a static string");
  c.need(")");
  return "Some("+quote(value)+")";
}

function query(s:State,entry:Entry){
  const {row,start}=entry.d,open=row.indexOf("{"),a:Capture={};
  requireShape(row.slice(start,open),"fn @name(@cx:&LateContext<'_>)->Option<&'static str>",a);
  names(s,[a.cx]);
  const c=new MethodSyntax(row.slice(open+1,-1)),code:Row=[];
  while(c.accept("if")){
    c.need("find_attr","!");
    const args=c.group("("),b:Capture={cx:a.cx};
    requireShape(args,"@cx.tcx,crate,@member",b);
    const tag=unitAttribute(s.scope,"find_attr",args,a.cx+".tcx","crate",b.member);
    s.attributes.set(b.member,tag);
    c.need("{");
    const result=option(c);
    c.need("}","else");
    code.push((code.length?"else ":"")+"if (find_attr("+a.cx+'.tcx, "crate", '+b.member+")) { return "+result+" }");
  }
  need(code.length,"expected a crate predicate");
  c.need("{");code.push("else { return "+option(c)+" }");c.need("}");c.done();
  return ["export function "+typeName(a.name)+"("+a.cx+": LateContextBase): Option<string> {",
    indent(code.join("\n")),"}"];
}

export function diagnosticAlternatives(c:MethodSyntax,collect:(name:string)=>void){
  const values:Row=[];
  do{
    c.need("sym","::");
    const id=typeName(c.take());
    collect(id);
    values.push("sym."+id);
  }while(c.accept("|"));
  return values;
}

export function diagnosticGroups(plain:Row,collect:(name:string)=>void){
  // Extract each Some(sym::A | sym::B | ...) independently. Reject input
  // containing the placeholder token so no arm can bypass the parser.
  need(plain.every((t,i)=>t!=="#"||plain[i+1]==="["),"unexpected attributes in diagnostic guard");
  const c=new MethodSyntax(plain),out:Row=[],groups:string[]=[];
  while(c.peek()!==undefined){
    if(c.peek()==="Some"&&c.rest()[1]==="("&&c.rest()[2]==="sym"&&c.rest()[3]==="::"){
      c.need("Some","(");
      groups.push(diagnosticAlternatives(c,collect).join(", "));
      c.need(")");
      out.push("Some","(","#",String(groups.length-1),")");
    }else out.push(c.take());
  }
  return {out,groups};
}

function symbols(s:State,c:MethodSyntax,cx:string,def:string){
  c.need("&&","matches","!","(",cx,".","tcx",".","get_diagnostic_name","(",def,")",",","Some","(");
  const values=diagnosticAlternatives(c,name=>{
    const value=s.scope.find(["sym",name])?.symbolValue;
    need(value!==undefined,"expected an interned name");
    s.symbols.set(name,value);
  });
  c.need(")");c.accept(",");c.need(")");
  return def+" != null && matches("+cx+".tcx.get_diagnostic_name("+def+"), "+values.join(", ")+")";
}

function field(name:string,local:string){return name===local?name:name+": "+local;}
function branch(s:State,c:MethodSyntax,cx:string,e:string){
  c.need("let","ExprKind","::");
  const kind=c.take(),pattern=c.group("("),a:Capture={};
  c.need("=",e,".","kind");
  const ref=e+".kind."+kind,code:Row=[];
  let target:string;
  if(kind==="Cast"){
    requireShape(pattern,"@arg,_",a);target=a.arg;
    code.push("if ("+ref+") {","    let { "+field("expr",target)+" } = "+ref+";");
  }else if(kind==="MethodCall"){
    requireShape(pattern,"_,@arg,[],_",a);target=a.arg;
    c.need("&&","let","Some","(");
    const id=a.id=c.take();
    c.need(")","=",cx,".","typeck_results","(",")",".","type_dependent_def_id","(",e,".","hir_id",")");
    code.push("if ("+ref+") {","    let { "+field("expr",target)+", args } = "+ref+";",
      "    if (!args.length) {",
      "        let "+id+" = "+cx+".typeck_results().type_dependent_def_id("+e+".hir_id);",
      "        if ("+symbols(s,c,cx,id)+") {");
  }else{
    need(kind==="Call","expected a call pattern");
    requireShape(pattern,"@path,[@arg]",a);target=a.arg;
    c.need("&&","let","ExprKind","::","Path","(","ref");
    const path=a.path,q=a.q=c.take();
    c.need(")","=",path,".","kind","&&","let","Some","(");
    const id=a.id=c.take();
    c.need(")","=",cx,".","qpath_res","(",q,",",path,".","hir_id",")",".","opt_def_id","(",")");
    code.push("if ("+ref+" && "+ref+".args.length === 1) {",
      "    let { "+field("path",path)+", args: ["+target+"] } = "+ref+";",
      "    if ("+path+".kind.Path) {",
      "        let { "+field("qpath",q)+" } = "+path+".kind.Path;",
      "        let "+id+" = "+cx+".qpath_res("+q+", "+path+".hir_id).opt_def_id();",
      "        if ("+symbols(s,c,cx,id)+") {");
  }
  names(s,[e,cx,...Object.values(a)]);
  c.need("{",target,"}","else");
  const statement=e+" = "+target+"; continue";
  if(kind==="Cast")code.push("    "+statement);
  else code.push("            "+statement,"        }","    }");
  code.push("}");
  return code;
}

function walker(s:State,entry:Entry){
  const {row,start}=entry.d,open=row.indexOf("{"),a:Capture={};
  requireShape(row.slice(start,open),`fn @name<'@lt>(@cx:&LateContext<'@lt>, mut @e:&'@lt Expr<'@lt>,)->&'@lt Expr<'@lt>`,a);
  const {cx,e}=a,T="$"+typeName(a.lt),ty="Expr<"+T+">";
  const c=new MethodSyntax(row.slice(open+1,-1));
  c.need("loop","{",e,"=",e,".","peel_blocks","(",")",";");
  const out:Row=[e+" = "+e+".peel_blocks();"];
  c.need(e,"=");
  while(c.accept("if")){
    out.push(...s.notes(entry.at+row.length-c.rest().length-1),...branch(s,c,cx,e));
  }
  need(out.length>1,"expected guarded peeling");
  requireShape(c.rest(),`{ let @init = @cx.expr_or_init(@e);
    if @init.hir_id != @e.hir_id { @init } else { break; }
  }; } @e`,a);
  names(s,[e,cx,a.init]);
  out.push("let "+a.init+" = "+cx+".expr_or_init("+e+");",
    "if (ne("+a.init+".hir_id, "+e+".hir_id)) { "+e+" = "+a.init+"; } else { break; }");
  return ["export function "+typeName(a.name)+"<"+T+">("+cx+": LateContext<"+T+">, "+e+": "+ty+"): "+ty+" {",
    "    for (;;) {",indent(indent(out.join("\n"))),"    }","    return "+e,"}"];
}

export function lateFunctions(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("peel_blocks")||!tokens.includes("find_attr"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan)return;
  const {items,groups,notes}=plan;
  const imports=groups.flat();
  if(imports.some(u=>u.glob||u.local!==u.path.at(-1))||imports.map(u=>u.path.join("::")).sort().join()!==
    "crate::LateContext,rustc_attr_ir::find_attr,rustc_hir::Expr,rustc_hir::ExprKind,rustc_span::sym")return;
  const ctx=index(),s:State={scope:ctx.scope,attributes:new Map(),symbols:new Map(),notes},out:Row=[];
  const declared=new Set<string>();
  for(const item of items){
    const {d,at}=item,name=d.row[d.start+1];
    need(!declared.has(name)&&!d.attrs.length&&(d.vis==="pub"||d.vis==="crate"),"unsupported helper declaration");
    declared.add(name);
    out.push("",...notes(at+1),...(d.row.includes("peel_blocks")?walker(s,item):query(s,item)),...notes(at+d.row.length));
  }
  const ids=["find_attr","Expr","sym","LateContext","LateContextBase","matches","ne","Some","None","Option",...s.attributes.keys()];
  need(s.symbols.size&&s.attributes.size&&new Set([...ids,...declared]).size===ids.length+declared.size,"invalid helper imports");
  inputs(ctx,s);
  return ['import { '+ids.join(", ")+' } from '+quote(ctx.relative(ctx.scope,"imports"))+';',...out,...notes(Infinity),""].join("\n");
}
