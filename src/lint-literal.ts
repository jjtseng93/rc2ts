// Multi-lint visitors over string and array literals. Resolve the symbol
// names and enum discriminants from the current target's declarations.
import {parts,type Row} from "./item-syntax";
import {passBindings,type Handler} from "./lint-block";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Use} from "./use";

function check(test:unknown,what:string):asserts test{
  if(!test)throw SyntaxError("unverified literal lint "+what);
}
const quote=(text:string)=>JSON.stringify(text);

export function literalPayloads(index:RecordIndex,ast:RecordScope){
  signature(ast,"Byte(u8),");
  signature(ast,"Int(Pu128,LitIntType),");
  signature(ast,"ByteStr(ByteSymbol,StrStyle),");
  signature(ast.find(["Pu128"])?.owner,"pub fn get(self)->u128");
  signature(ast.find(["ByteSymbol"])?.owner,"pub fn as_byte_str(&self)->&[u8]");
  return index.provide(ast,"LitKind",[
    variantTags(ast,"LitKind"),
    'export type Literal =',
    '    | { tag: LitKind.Byte; b: number; byte_sym: null; int: null }',
    '    | { tag: LitKind.Int; b: null; byte_sym: null; int: { get(): bigint } }',
    '    | { tag: LitKind.ByteStr; b: null; byte_sym: { as_byte_str(): Uint8Array }; int: null }',
    '    | { tag: Exclude<LitKind, LitKind.Byte | LitKind.Int | LitKind.ByteStr>; b: null; byte_sym: null; int: null };',''
  ].join("\n"));
}

function literalTypes(index:RecordIndex,cx:RecordScope,hir:RecordScope,compat:string){
  const {scope}=index,ast=scope.find(["LitKind"])?.owner,span=scope.find(["Spanned"])?.owner;
  check(ast&&span&&hir.find(["LitKind"])?.owner===ast&&hir.find(["Spanned"])?.owner===span&&
    hir.find(["ExprKind"])?.owner===hir&&scope.find(["ExprKind"])?.owner===hir,"literal owners");
  const error=scope.find(["Utf8Error"])?.external,decoder=scope.find(["std","str","from_utf8"])?.external;
  check((error==="std::str::Utf8Error"&&decoder==="std::str::from_utf8"||
    error==="core::str::error::Utf8Error"&&decoder==="core::str::converts::from_utf8")&&
    ["Option","Some","None","Err","Vec","format"].every(n=>scope.prelude(n))&&!scope.macro(["format"])&&
    scope.primitive("u8"),"standard string API");
  signature(hir,"pub hir_id:HirId,pub kind:ExprKind<'hir>,pub span:Span,");
  signature(hir,"pub type Lit=Spanned<LitKind>;");
  signature(hir,"Call(&'hir Expr<'hir>,&'hir [Expr<'hir>]),");
  signature(hir,"Array(&'hir [Expr<'hir>]),");
  signature(hir,"Path(QPath<'hir>),");
  signature(hir,"AddrOf(BorrowKind,Mutability,&'hir Expr<'hir>),");
  signature(hir,"Lit(Lit),");
  signature(span,"pub struct Spanned<T>{pub node:T,pub span:Span,}");
  signature(cx,"pub tcx:TyCtxt<'tcx>,");
  signature(cx,"pub fn qpath_res(&self,qpath:&hir::QPath<'_>,id:hir::HirId)->Res");
  signature(cx.find(["Res"])?.owner,"pub fn opt_def_id(&self)->Option<DefId>");
  signature(cx.find(["TyCtxt"])?.owner,"pub fn get_diagnostic_name(self,id:DefId)->Option<Symbol>");
  signature(cx,"pub fn expr_or_init_with_outside_body<'a>(&self,mut expr:&'a hir::Expr<'tcx>,)->&'a hir::Expr<'tcx>");
  const literals=literalPayloads(index,ast);
  // Stable property layouts let native Bun track both the expression
  // reached through an address and elements reached through the iterator.
  const slots=new Map([
    ["Call",{path:"Expr",args:"readonly Expr[]"}],["Path",{qpath:"unknown"}],
    ["AddrOf",{inner:"Expr"}],["Lit",{literal:"Spanned"}],["Array",{array:"ByteInputs<Expr>"}]
  ] as [string,Record<string,string>][]);
  const names=[...slots.values()].flatMap(s=>Object.keys(s));
  const variant=(tag:string,payload:Record<string,string>)=>
    "    | { tag: "+tag+"; "+names.map(n=>n+": "+(payload[n]??"null")).join("; ")+" }";
  const expressions=index.provide(hir,"Call",[
    'import type { Literal } from '+quote(literals)+';',
    'import type { ByteInputs } from '+quote(compat)+';',
    variantTags(hir,"ExprKind"),
    'export type Span = unknown;',
    'export interface Spanned { node: Literal }',
    'export interface Expr { hir_id: unknown; span: Span; kind: Kind }',
    'export type Kind =',
    ...[...slots].map(([tag,p])=>variant("ExprKind."+tag,p)),
    variant("Exclude<ExprKind, "+[...slots.keys()].map(k=>"ExprKind."+k).join(" | ")+">",{})+";",""
  ].join("\n"));
  return {literals,expressions};
}

function diagnostic(scope:RecordScope,name:string){
  const b=scope.find([name]);
  check(b?.kind==="enum"&&decl(b).attrs.some(a=>shape(a,"derive(Diagnostic)")),"derive");
  const entries=variants(decl(b).row.slice(formals(b).end+1,-1),a=>["diag","label"].includes(a[0]));
  const constructors:Row=[];
  for(const [variant,desc] of entries){
    const fields=desc.fields;
    check(fields?.size===3&&fields.get("method")?.type.join("")==="String"&&
      fields.get("label")?.type.join("")==="Span"&&fields.get("valid_up_to")?.type.join("")==="usize"&&
      b.owner.find(["Span"])?.owner===scope.find(["Expr"])?.owner.find(["Span"])?.owner,"diagnostic fields");
    constructors.push("    "+variant+"(v: Fields) { return { tag: "+constructors.length+
      ", method: v.method, label: v.label, valid_up_to: v.valid_up_to } as const; },");
  }
  return {entries,constructors};
}

function format(c:MethodSyntax,binding:string){
  c.need("{","format","!","(");
  const literal=stringToken(c.take()),suffix="{"+binding+"}";
  check(literal!==undefined&&literal.endsWith(suffix)&&!/[{}]/.test(literal.slice(0,-suffix.length)),"format string");
  c.need(")","}");
  return quote(literal.slice(0,-suffix.length));
}

type Static={key:string;docs:Row;def:string};
export function literalLint(index:RecordIndex,compat:string,hir:RecordScope,owner:RecordScope,context:RecordScope,
  provider:()=>string,{name,fn,trait,params,notes,body}:Handler,uses:Use[],statics:Static[],keys:Row){
  const {scope}=index,{cx,arg:expr,context:ctx}=params;
  const c=new MethodSyntax(body);
  const until=(end:string)=>{
    const row:Row=[];while(!c.accept(end))row.push(c.take());return row;
  };
  const call=shape(until("&&"),"if let ExprKind::Call(@path,[@arg])=@expr.kind",{expr});
  check(call,"one argument");
  const path=shape(until("&&"),"let ExprKind::Path(ref @qpath)=@path.kind",{...call});
  check(path,"path");
  const resolved=shape(until("&&"),"let Some(@id)=@cx.qpath_res(@qpath,@path.hir_id).opt_def_id()",{...path,cx});
  check(resolved,"path query");
  const result=shape(until("&&"),"let Some(@item)=@cx.tcx.get_diagnostic_name(@id)",{...resolved});
  check(result,"diagnostic query");
  const {item,id,qpath,arg}=result;
  const constants=new Map<string,string>(),allowed=parts(c.group("[")).map(p=>{
    const sym=shape(p,"sym::@name"),value=scope.find(["sym",p[2]])?.symbolValue;
    check(sym&&value!==undefined,"symbol");
    constants.set(typeName(sym.name),value);
    return "sym."+sym.name;
  });
  check(allowed.length,"empty diagnostic list");
  c.need(".","contains","(","&",item,")","{","let");
  const lint=typeName(c.take());c.need("=","|");
  const label=typeName(c.take());c.need(",");
  const error=typeName(c.take());c.need(":","Utf8Error","|","{","let");
  const method=typeName(c.take());
  c.need("=",item,".","as_str","(",")",".","strip_prefix","(");
  const prefix=stringToken(c.take());
  c.need(")",".","unwrap","(",")",";","let",method,"=","if","let","Some","(",method,")","=",method,".","strip_prefix","(");
  const inherent=stringToken(c.take());c.need(")");
  const yes=format(c,method);c.need("else");const no=format(c,method);
  c.need(";","let","valid_up_to","=",error,".","valid_up_to","(",")",";","let");
  const flag=typeName(c.take());c.need("=",item,".","as_str","(",")",".","contains","(");
  const marker=stringToken(c.take());
  check(prefix!==undefined&&inherent!==undefined&&marker!==undefined&&method==="method"&&label==="label","method prefix");
  c.need(")",";",cx,".","emit_span_lint");
  const args=parts(c.group("("),true);
  check(args.length===3&&args[1].join("")===expr+".span","emission");
  const choice=shape(args[0],"if @flag { @first } else { @second }",{flag});
  const diag=shape(args[2],`if @flag {
    @diagnostic::@a { method,valid_up_to,label }
  } else { @diagnostic::@b { method,valid_up_to,label } }`,{flag});
  check(choice&&diag&&keys.length===2&&choice.first!==choice.second&&keys.every(k=>k===choice.first||k===choice.second),"lint choice");
  const {diagnostic:d,a,b}=diag,output=diagnostic(scope,d);
  check(output.entries.has(a)&&output.entries.has(b),"diagnostic choice");
  c.need("}",";","let","mut");
  const init=typeName(c.take());
  c.need("=",cx,".","expr_or_init_with_outside_body","(",arg,")",";","while","let","ExprKind","::","AddrOf","(","..",",");
  const inner=typeName(c.take());
  c.need(")","=",init,".","kind","{",init,"=",cx,".","expr_or_init_with_outside_body","(",inner,")",";","}","match",init,".","kind");
  const cases=new MethodSyntax(c.group("{")),arms:Row[]=[];
  while(cases.peek()!==undefined){
    const pattern:Row=[];
    while(!cases.accept("=>"))pattern.push(cases.take());
    arms.push([...pattern,"=>","{",...cases.group("{"),"}"]);
    cases.accept(",");
  }
  c.need("}");c.done();
  check(arms.length===3&&arms[2].join("")==="_=>{}","match arms");
  const bytes=shape(arms[0],`ExprKind::Lit(Spanned{node:@lit,..})=>{
    if let LitKind::ByteStr(@symbol,_)=&@lit && let Err(@err)=std::str::from_utf8(@symbol.as_byte_str()){
      @lint(@init.span,@err);
    }
  }`,{lint,init});
  const array=shape(arms[1],`ExprKind::Array(@args)=>{
    let @elements=@args.iter().map(|@e| match &@e.kind {
      ExprKind::Lit(Spanned{node:@lit,..})=>match @lit {
        LitKind::Byte(@byte)=>Some(*@byte), LitKind::Int(@number,_)=>Some(@number.get() as u8), _=>None,
      }, _=>None,
    }).collect::<Option<Vec<_>>>();
    if let Some(@elements)=@elements && let Err(@err)=std::str::from_utf8(&@elements){
      @lint(@init.span,@err);
    }
  }`,{lint,init});
  check(bytes&&array,"byte literal or array");
  const imports=new Set(["Utf8Error","LitKind","Expr","ExprKind","declare_lint","declare_lint_pass","Spanned","sym",d,ctx,trait,"LintContext"]);
  check(uses.every(u=>imports.delete(u.local)&&!u.selfImport)&&!imports.size&&statics.every(s=>s.def.includes("new Lint(")),"imports");
  const names=[...keys,...uses.map(u=>u.local),name,cx,expr,path.path,arg,qpath,id,item,lint,init,"as_str","as_u8","std","Some","None","Level","Span"];
  for(const local of [[method,label,error,flag,"valid_up_to","inherent"],[inner],[bytes.lit,bytes.symbol,bytes.err],
    [array.args,array.elements,array.e,array.lit,array.err]]){
    const all=[...names,...local];
    check(all.every(n=>typeName(n)===n)&&new Set(all).size===all.length,"shadowed binding");
  }
  const {literals,expressions}=literalTypes(index,context,hir,compat);
  const lintSpec=provider(),bindings=passBindings(index,owner,lintSpec,compat);
  index.provide(scope,"imports",[
    'import type { Lint } from '+quote(lintSpec)+';',
    'import type { Span, Expr } from '+quote(expressions)+';',
    'export type { Span, Spanned } from '+quote(expressions)+';',
    'export const sym = {',...[...constants].map(([k,v])=>"    "+k+": "+quote(v)+","),'};',
    'type Fields = { method: string; valid_up_to: number; label: Span };',
    'export const '+d+' = {',...output.constructors,'};',
    'export interface '+ctx+' {',
    '    tcx: { get_diagnostic_name(id: {}): string | null };',
    '    qpath_res(path: unknown, id: unknown): { opt_def_id(): {} | null };',
    '    expr_or_init_with_outside_body(e: Expr): Expr;',
    '    emit_span_lint(lint: Lint, span: Span, diagnostic: Fields & { tag: number }): void;',
    '}',
    'export interface '+trait+' { '+fn+'(cx: '+ctx+', expr: Expr): void }',''
  ].join("\n"));
  const test=(input:string,err:string)=>[
    "                let "+err+" = std.str.from_utf8("+input+");",
    "                if (!"+err+".ok) "+lint+"("+init+".span, "+err+".error);"
  ];
  return [
    'import { Utf8Error, std, as_str, as_u8, Some, None } from '+quote(compat)+';',
    'import { LitKind } from '+quote(literals)+';',
    'import { Expr, ExprKind } from '+quote(expressions)+';',
    'import { declare_lint, declare_lint_pass, Level } from '+quote(bindings)+';',
    'import { Span, Spanned, sym, '+d+', '+ctx+', '+trait+' } from '+quote(index.relative(scope,"imports"))+';',
    ...statics.flatMap(s=>["",...s.docs,s.def.replace("new Lint(","declare_lint(")]),"",...notes,
    "export class "+name+" extends declare_lint_pass("+quote(name)+", ["+keys.join(", ")+"]) implements "+trait+" {",
    "    "+fn+"("+cx+": "+ctx+", "+expr+": Expr) {",
    "        if ("+expr+".kind.tag !== ExprKind.Call || "+expr+".kind.args.length !== 1) return;",
    "        let { "+(path.path==="path"?"path":"path: "+path.path)+", args: ["+arg+"] } = "+expr+".kind;",
    "        if ("+path.path+".kind.tag !== ExprKind.Path) return;",
    "        let { "+(qpath==="qpath"?"qpath":"qpath: "+qpath)+" } = "+path.path+".kind;",
    "        let "+id+" = "+cx+".qpath_res("+qpath+", "+path.path+".hir_id).opt_def_id();",
    "        if ("+id+" === null) return;",
    "        let "+item+" = "+cx+".tcx.get_diagnostic_name("+id+");",
    "        if ("+item+" === null || ![",...allowed.map(n=>"            "+n+","),
    "        ].includes("+item+")) return;",
    "        let "+lint+" = ("+label+": Span, "+error+": Utf8Error) => {",
    "            let method = as_str("+item+").strip_prefix("+quote(prefix)+").unwrap();",
    '            let inherent = as_str(method).strip_prefix('+quote(inherent)+');',
    '            method = !inherent.is_none() ? '+yes+' + inherent.unwrap() : '+no+' + method;',
    "            let valid_up_to = "+error+".valid_up_to();",
    '            let '+flag+' = as_str('+item+').contains('+quote(marker)+');',
    "            "+cx+".emit_span_lint("+flag+" ? "+choice.first+" : "+choice.second+", "+expr+".span,",
    "                "+flag+" ? "+d+"."+a+"({ method, valid_up_to, label }) : "+d+"."+b+"({ method, valid_up_to, label }));",
    "        };",
    "        let "+init+" = "+cx+".expr_or_init_with_outside_body("+arg+");",
    "        while ("+init+".kind.tag === ExprKind.AddrOf) {",
    "            let { "+(inner==="inner"?"inner":"inner: "+inner)+" } = "+init+".kind;",
    "            "+init+" = "+cx+".expr_or_init_with_outside_body("+inner+");",
    "        }",
    "        if ("+init+".kind.tag === ExprKind.Lit) {",
    "            let { node: "+bytes.lit+" }: Spanned = "+init+".kind.literal;",
    "            if ("+bytes.lit+".tag === LitKind.ByteStr) {",
    "                let { "+(bytes.symbol==="byte_sym"?"byte_sym":"byte_sym: "+bytes.symbol)+" } = "+bytes.lit+";",
    ...test(bytes.symbol+".as_byte_str()",bytes.err),"            }",
    "        } else if ("+init+".kind.tag === ExprKind.Array) {",
    "            let { array: "+array.args+" } = "+init+".kind;",
    "            let "+array.elements+" = "+array.args+".iter().map("+array.e+" => {",
    "                if ("+array.e+".kind.tag !== ExprKind.Lit) return None;",
    "                let { node: "+array.lit+" }: Spanned = "+array.e+".kind.literal;",
    "                if ("+array.lit+".tag === LitKind.Byte) return Some("+array.lit+".b);",
    "                if ("+array.lit+".tag === LitKind.Int) return Some(as_u8("+array.lit+".int.get()));",
    "                return None;",
    "            }).collect();",
    "            if ("+array.elements+" !== None) {",...test(array.elements,array.err),"            }",
    "        }","    }","}",""
  ].join("\n");
}
