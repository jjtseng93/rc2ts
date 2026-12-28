// Item-producing expanders. Resolve payloads and diagnostic templates in
// their declaring modules instead of inventing a diagnostic from the name.
import type {RecordIndex,RecordScope} from "./record-index";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {rustTokens} from "./rust";
import {definition,distinct,sections} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

function namedDiagnostic(s:RecordScope,span:RecordScope,fields:Capture){
  const d=s.find(["diagnostics",fields.diagnostic]);
  need(d&&d.kind==="struct"&&d.name===fields.diagnostic&&d.owner.local&&d.owner.find(["Span"])?.owner===span,"named diagnostic");
  const def=decl(d),attr=def.attrs[1];
  need(def.attrs.length===2&&def.attrs[0].join("")==="derive(Diagnostic)"&&attr?.length===4&&
    attr[0]==="diag"&&attr[1]==="("&&attr[3]===")","primary span message");
  requireShape(def.row.slice(def.start),"struct @diagnostic<'@life>{#[primary_span] pub span:Span,pub @name:&'@life str,}",
    {diagnostic:d.name,name:fields.name});
  const text=stringToken(attr[2]),parts=text?.split("{$"+fields.name+"}");
  need(parts?.length===2&&!/[{}]/.test(parts.join("")),"single named argument");
  need(fields.name==="name","named span field");
  return JSON.stringify(text);
}

export function itemExpansion(ctx:RecordIndex,r:ReturnType<typeof sections>,
    deps:{base:RecordScope;span:RecordScope;parser:RecordScope;ast:RecordScope;diag:RecordScope}){
  const {base,span,parser,ast,diag}=deps,s=ctx.scope;
  const vec=s.find(["SmallVec"]),tokens=vec?.owner.packageTokens?.();
  const from=rustTokens("pub fn from_buf(buf:A)->SmallVec<A>");
  need(vec?.name==="SmallVec"&&vec.owner.id==="smallvec"&&vec.owner.registry?.startsWith("smallvec-")&&
    tokens?.some((t,i)=>t==="pub"&&from.every((x,j)=>x===tokens[i+j])),"fixed size smallvec");
  definition(s,"MacEager","struct",base.id);
  definition(s,"AttrVec","type",ast.id);
  signature(base,"pub fn items(v:SmallVec<[Box<ast::Item>;1]>)->Box<dyn MacResult>{Box::new(MacEager{items:Some(v),..Default::default()})}");
  signature(base.parent?.()?.child("build"),"pub fn item(&self,span:Span,attrs:ast::AttrVec,kind:ast::ItemKind)->Box<ast::Item>");
  signature(diag.parent?.(),"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  signature(ast,"pub type AttrVec=ThinVec<Attribute>;");
  const a:Capture=Object.create(null),[entry]=r.items;
  let name:string|undefined;
  const row=entry.body.map(t=>{
    const text=stringToken(t);
    if(text===undefined)return t;
    need(name===undefined,"single macro name");
    name=text;
    return '"$0"';
  });
  requireShape(row,"pub(crate) fn @entry<'@life>(@cx:&'@life mut ExtCtxt<'_>,span:Span,@tt:TokenStream,)->MacroExpanderResult<'@life>{"+
    'let @name="$0";let mut @p=@cx.new_parser_from_tts(@tt);if @p.token==token::Eof{'+
    "@cx.dcx().emit_err(diagnostics::@diagnostic{span,@name});};"+
    "let @item=match @p.@parse(){Ok(@expr)=>@expr,Err(@diag)=>{let @guar=@diag.emit_err();return ExpandResult::Ready(DummyResult::any(span,@guar));}};"+
    "if @p.token!=token::Eof{@cx.dcx().emit_err(diagnostics::@diagnostic{span:@p.token.span,@name});}"+
    "let @item=@cx.item(span,AttrVec::default(),ast::ItemKind::@kind(@item));"+
    "ExpandResult::Ready(Box::new(MacEager{expr:None,items:Some(SmallVec::from_buf([@item])),ty:None,}))}",a);
  const {cx,tt,p,guar,kind,item,parse}=a;
  distinct(["ExtCtxt","Span","ItemKind","MacroExpanderResult","DummyResult","ExpandResult","MacEager","TokenStream","token",a.entry,"span","diagnostics","named","result","Some","None","SmallVec","Box","AttrVec",cx,tt,p,a.name,item,guar]);
  const {ItemKind}:typeof import("../output/rustc_ast/src/ast.partial")=require("../output/rustc_ast/src/ast.partial");
  need(name!==undefined&&s.prelude("None")&&Object.hasOwn(ItemKind,kind),"item result");
  signature(ast,kind+"(Box<"+kind+">),");
  signature(parser.child("item"),"pub fn "+parse+"(&mut self)->PResult<'a,Box<"+kind+">>");
  const message=namedDiagnostic(s,span,a);
  const spec=ctx.inputs(s,[
    'import type {TokenStream, Token, Span, AttrVec, ItemKind, Item, '+kind+', PResult} from "@rc2ts/expand";',
    'interface Parser {',
    '    readonly token: Token;',
    '    '+parse+"(): PResult<"+kind+">;",
    '}',
    'export interface ExtCtxt {',
    '    new_parser_from_tts(stream: TokenStream): Parser;',
    '    dcx(): {emit_err(diag: {span: Span; '+a.name+': string; message: string}): SyntaxError};',
    '    item(span: Span, attrs: AttrVec, kind: ItemKind): Item;',
    '}',''
  ].join("\n"));
  const emit=(loc:string)=>cx+".dcx().emit_err(diagnostics."+a.diagnostic+"({ "+loc+", "+a.name+" }));";
  return [...r.header,'import { TokenStream, AttrVec, ItemKind, token, DummyResult, ExpandResult, makeEager as MacEager, MacroExpanderResult, Span, SmallVec, named, Box, None, Some } from "@rc2ts/expand";',
    'import type { ExtCtxt } from '+JSON.stringify(spec)+';',"",
    "const diagnostics = { "+a.diagnostic+": named("+message+") };","",...entry.docs,
    "export function "+a.entry+"("+cx+": ExtCtxt, span: Span, "+tt+": TokenStream): MacroExpanderResult {",
    ...entry.comments.map(t=>"    "+t),
    "    let "+a.name+" = "+JSON.stringify(name)+";",
    "    let "+p+" = "+cx+".new_parser_from_tts("+tt+");",
    "    if ("+p+".token.kind === token.Eof) {",
    "        "+emit("span"),"    }",
    "    let result = "+p+"."+parse+"();",
    "    if (!result.ok) {",
    "        let "+guar+" = result.error.emit_err();",
    "        return ExpandResult.Ready(DummyResult.any(span, "+guar+"));","    }",
    "    if ("+p+".token.kind !== token.Eof) {",
    "        "+emit("span: "+p+".token.span"),"    }",
    "    let "+item+" = "+cx+".item(span, AttrVec.default(), ItemKind."+kind+"(result.value));",
    "    return ExpandResult.Ready(Box.new(MacEager({",
    "        expr: None,",
    "        items: Some(SmallVec.from_buf(["+item+"])),",
    "        ty: None,",
    "    })));",
    "}",...r.footer,""].join("\n");
}
