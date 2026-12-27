// Early block visitors can fold a run of unit statements into a span
// and flush it through an &mut Option helper at either exit from the run.
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {helpers} from "./lint-functions";
import {signature,variantTags} from "./lint-handler";
import {MethodSyntax} from "./method-syntax";
import {decl,formals} from "./receiver-types";
import {recordFields,typeName,variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import type {Use} from "./use";

function check(condition:unknown,message:string):asserts condition{
  if(!condition)throw SyntaxError("unverified statement run "+message);
}
export type Handler={key:string;name:string;fn:string;trait:string;params:Capture;docs:Row;notes:Row;def:string;body:Row};
export function passBindings(index:RecordIndex,owner:RecordScope,lint:string,compat:string){
  const text=(code:string)=>JSON.stringify(code);
  return index.provide(owner,"declare_lint",[
    'import { Lint, Level } from '+text(lint)+';',
    'import { declare_lint_pass as Base } from '+text(compat)+';',
    'export { Level };',
    'export function declare_lint(name: string, level: Level, desc: string, opts?: Partial<Lint>) { return new Lint(name, level, desc, opts); }',
    'export function declare_lint_pass(name: string, lints: Lint[]) {',
    '    return class extends Base<Lint> { constructor() { super(name, lints); } };',
    '}',''
  ].join("\n"));
}
export function blockLint(index:RecordIndex,compat:string,ast:RecordScope,owner:RecordScope,provider:()=>string,
  {key,name,fn,trait,params,docs,notes,def,body}:Handler,uses:Use[],helper:ReturnType<typeof helpers>[number]){
  const {scope}=index,{cx,arg,expr,context}=params,flush=helper.name;
  const text=(code:string)=>JSON.stringify(code);
  const local=scope.find(["Span"]),stmt=scope.find(["StmtKind"]);
  check(expr==="Block"&&stmt?.kind==="enum"&&stmt.owner===ast&&local?.kind==="struct"&&local.name==="Span"&&
    sameBinding(ast.find(["Span"]),local)&&scope.find(["rustc_span","DUMMY_SP"])?.owner===local.owner,"inputs");
  check(["Option","None","Some"].every(n=>scope.prelude(n))&&scope.primitive("bool"),"prelude");
  signature(ast,"pub struct Block { pub stmts: ThinVec<Stmt>,");
  signature(ast,"pub struct Stmt { pub id:NodeId, pub kind:StmtKind, pub span:Span, }");
  const span=local.owner;
  signature(span.find(["crate","BytePos"])?.owner,"pub fn to(self,end:Span)->Span");
  signature(span,"pub struct Span(u64);");
  signature(span,"pub fn from_expansion(self)->bool");
  // DUMMY_SP is the packed span with every field and prefix set to zero.
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  signature(span,"impl InlineCtxt {const PREFIX_VALUE:u32=0b0;");
  signature(span,"Some(Span(Self::PREFIX.set(Self::PREFIX_VALUE)|Self::LEN.set(len)|Self::CTXT.set(ctxt)|Self::LO.set(lo),))");
  const m=new MethodSyntax(body);
  m.need("let","mut");
  const seq=typeName(m.take());
  m.need("=","None",";","for");
  const item=typeName(m.take());
  m.need("in",arg,".","stmts",".","iter","(",")");
  const loop=new MethodSyntax(m.group("{"));
  m.need(flush,"(",cx,",","&","mut",seq,")",";");m.done();
  loop.need("match","(","&",item,".","kind",",","&","mut",seq,")");
  const run=shape(loop.group("{"),`
    (StmtKind::@unit,None)=>@seq=Some((@item.span,false)),
    (StmtKind::@unit,Some(@pair))=>*@pair=(@pair.0.to(@item.span),true),
    (_,@rest)=>@flush(@cx,@rest),`,{seq,item,flush,cx});
  loop.done();
  const kinds=variants(decl(stmt).row.slice(formals(stmt).end+1,-1));
  const unit=run&&kinds.get(run.unit);
  check(run&&unit&&!unit.tuple&&!unit.fields,"unit kind");
  const h=shape(helper.args,"@ctx:&@context<'_>,@slot:&mut Option<(Span,bool)>",{context});
  check(h&&helper.returns==="void","helper arguments");
  const comments=helper.body.filter(t=>t.startsWith("//"));
  const pattern=shape(helper.body.filter(t=>!t.startsWith("//")),`
    if let Some((@at,@many))=@slot.take(){
      if @at==rustc_span::DUMMY_SP{return;}
      let @suggestion=if @at.from_expansion(){None}else{
        Some(@sub { @flag:@many,@at })
      };
      @ctx.emit_span_lint(@key,@at,@diag { @many,@suggestion },);
    }`,{slot:h.slot,ctx:h.ctx,key});
  check(pattern,"optional suggestion");
  const {at,many,suggestion,sub,flag,diag}=pattern;
  const diagnostic=(n:string,derive:string)=>{
    const b=scope.find([n]);
    check(b?.kind==="struct"&&decl(b).attrs.some(a=>shape(a,"derive(@d)",{d:derive})),"diagnostic");
    const fields=recordFields(decl(b).row.slice(formals(b).end+1,-1),a=>a[0]==="primary_span"||a[0]==="subdiagnostic");
    check(fields.size===2&&[...fields.values()].every(f=>scope.accessible(b.owner,f.vis)&&!f.initial),"fields");
    return {fields,b};
  };
  const output=diagnostic(diag,"Diagnostic"),child=diagnostic(sub,"Subdiagnostic");
  check(child.fields.get(flag)?.type.join(" ")==="bool"&&child.fields.get(at)?.type.join(" ")==="Span"&&
    sameBinding(child.b.owner.find(["Span"]),local)&&output.fields.get(many)?.type.join(" ")==="bool"&&
    output.fields.get(suggestion)?.type.join(" ")==="Option < "+child.b.name+" >"&&
    sameBinding(output.b.owner.find([child.b.name]),child.b)&&output.b.owner.prelude("Option"),"diagnostic fields");
  const [declaration,pass]=uses.filter(u=>scope.macro([u.local])?.owner===owner).map(u=>u.local);
  const inputs=new Set([expr,"StmtKind","Span",diag,sub,context,trait,declaration,pass]);
  check(declaration==="declare_lint"&&pass==="declare_lint_pass"&&def.includes("new Lint(")&&
    uses.every(u=>inputs.delete(u.local)||scope.find(u.path)?.name==="LintContext")&&!inputs.size,"macro inputs");
  const top=[key,name,flush,expr,"StmtKind",declaration,pass,"Level","Span",diag,sub,context,trait,"rustc_span","Option","Some","None"];
  for(const locals of [[cx,arg,item,seq],[h.ctx,h.slot,at,many,suggestion,"pair"]]){
    const all=[...top,...locals];
    check(all.every(t=>typeName(t)===t)&&new Set(all).size===all.length,"name collision");
  }
  const lint=provider();
  const defs=passBindings(index,owner,lint,compat);
  const block=index.provide(ast,"Block",[
    variantTags(ast,"StmtKind"),
    "export interface Span { readonly _0: bigint; to(end: Span): Span; from_expansion(): boolean }",
    "export interface Stmt { readonly kind: StmtKind; readonly span: Span }",
    "export interface Block { readonly stmts: { iter(): readonly Stmt[] } }",""
  ].join("\n"));
  const helperPath=index.relative(scope,"imports");
  index.provide(scope,"imports",[
    'import type { Lint } from '+text(lint)+';',
    'import type { Span, Block } from '+text(block)+';',
    'import { record, type Option as Opt } from '+text(compat)+';',
    'export { MutableOption as Option, Some, None } from '+text(compat)+';',
    'export type { Span };',
    'export const rustc_span = { DUMMY_SP: 0n } as const;',
    'export interface '+sub+' { '+flag+': boolean; '+at+': Span }',
    'export interface '+diag+' { '+many+': boolean; '+suggestion+': Opt<'+sub+'> }',
    'export const '+sub+' = record<'+sub+'>;',
    'export const '+diag+' = record<'+diag+'>;',
    'interface LintContext { emit_span_lint(lint: Lint, span: Span, decorator: '+diag+'): void }',
    'export interface '+context+' extends LintContext {}',
    'export interface '+trait+' { '+fn+'(cx: '+context+', block: Block): void }',''
  ].join("\n"));
  const match=item+".kind === StmtKind."+unit.name,pair=seq+".value",tuple="Option<[Span, boolean]>";
  return [
    'import { Block, StmtKind } from '+text(block)+';',
    'import { '+declaration+', '+pass+', Level } from '+text(defs)+';',
    'import { Span, '+diag+', '+sub+', '+context+', '+trait+', rustc_span, Option, Some, None } from '+text(helperPath)+';',
    "",...docs,def.replace("new Lint(",declaration+"("),"",...notes,
    "export class "+name+" extends "+pass+"("+text(name)+", ["+key+"]) implements "+trait+" {",
    "    "+fn+"("+cx+": "+context+", "+arg+": Block) {",
    "        let "+seq+" = Option.None<[Span, boolean]>();",
    "        for (let "+item+" of "+arg+".stmts.iter()) {",
    "            if ("+match+" && "+pair+" === None) "+pair+" = Some(["+item+".span, false]);",
    "            else if ("+match+" && "+pair+") {",
    "                "+pair+" = ["+pair+"[0].to("+item+".span), true];",
    "            } else "+flush+"("+cx+", "+seq+");",
    "        }",
    "        "+flush+"("+cx+", "+seq+");",
    "    }","}","",...helper.docs,
    "function "+flush+"("+h.ctx+": "+context+", "+h.slot+": "+tuple+") {",
    "    let pair = "+h.slot+".take();",
    "    if (pair) {",
    "        let ["+at+", "+many+"] = pair;",
    "        if ("+at+"._0 === rustc_span.DUMMY_SP) return;",
    ...comments.map(t=>"        "+t),
    "        let "+suggestion+" = "+at+".from_expansion() ? None : Some("+sub+"({ "+flag+": "+many+", "+at+" }));",
    "        "+h.ctx+".emit_span_lint("+key+", "+at+", "+diag+"({ "+many+", "+suggestion+" }));",
    "    }","}",""
  ].join("\n");
}
