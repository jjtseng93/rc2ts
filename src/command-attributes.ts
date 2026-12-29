import type {RecordIndex,RecordScope} from "./record-index";
import type {Row} from "./item-syntax";
import {requireShape,shape} from "./record-repetitions";
import {sections,definition,distinct} from "./expansion-bridge";
import {localModule} from "./scalar-cursor";
import {signature,variantTags} from "./lint-handler";
import {need} from "./traversal-model";
import {checkSimilarity} from "./similarity";

function parser(s:RecordScope){
  const lib=definition(s,"parse_in","fn","rustc_parse");
  definition(s,"source_str_to_stream","fn",lib.id);
  signature(lib,`pub fn source_str_to_stream(psess:&ParseSess,name:FileName,source:String,override_span:Option<Span>,
    )->Result<TokenStream,Vec<Diag<'_>>>`);
  const source=`pub fn parse_in<'a, T>(
    psess: &'a ParseSess,
    tts: TokenStream,
    name: &'static str,
    mut f: impl FnMut(&mut Parser<'a>) -> PResult<'a, T>,
) -> PResult<'a, T> {
    let mut parser = Parser::new(psess, tts, Some(name));
    let result = f(&mut parser)?;
    if parser.token != token::Eof {
        parser.unexpected()?;
    }
    Ok(result)
}`;
  signature(lib,source);
  const p=lib.child("parser");
  signature(p,`pub fn new(psess:&'a ParseSess,stream:TokenStream,subparser_name:Option<&'static str>,)->Self`);
  // unexpected_any never succeeds. Keep the failed parse and its original
  // error, and only ask for a trailing-token error after a successful parse.
  signature(p,"pub fn unexpected(&mut self)->PResult<'a,()>{self.unexpected_any()}");
  const code=`export function parse_in<T>(
    psess:ParseSess,
    tts:TokenStream,
    name:string,
    f:(p:Parser)=>PResult<T>,
):PResult<T> {
    let parser=psess.Parser.new(psess,tts,Some(name));
    let result=f(parser);
    if(result.is_ok() && parser.token!==token.Eof) return parser.unexpected();
    return result;
}`;
  checkSimilarity(lib.id+"::parse_in",source,code);
  return code;
}
function inputs(ctx:RecordIndex){
  const s=ctx.scope;
  const ast=definition(s,"ast::Crate","struct","rustc_ast::ast");
  definition(s,"ast::Attribute","struct",ast.id);
  signature(ast,"pub attrs:AttrVec,");
  signature(ast,"pub type AttrVec=ThinVec<Attribute>;");
  const span=definition(s,"FileName","enum","rustc_span");
  definition(s,"RealFileName","struct",span.id);
  signature(span,"pub fn cli_crate_attr_source_code(crate_root:Option<RealFileName>,src:&str)->FileName");
  const policy=definition(s,"InnerAttrPolicy","enum","rustc_parse::parser::attr");
  signature(policy,"pub enum InnerAttrPolicy{Permitted,Forbidden(Option<InnerAttrForbiddenReason>),}");
  signature(policy,"pub fn parse_attribute(&mut self,inner_parse_policy:InnerAttrPolicy,)->PResult<'a,ast::Attribute>");
  definition(s,"ParseSess","struct","rustc_session::parse");
  const diag=definition(s,"Diag","struct","rustc_errors::diagnostic");
  signature(diag,"pub fn emit(mut self)");
  need(["String","Vec","None","Some","Ok","Err","Option","Result","format","vec"].every(k=>s.prelude(k))&&
    !s.macro(["format"])&&!s.macro(["vec"]),"attribute input prelude");
  const code=parser(s);
  ctx.provide(s,"api",`import {command as ast, type TokenStream, token} from "@rc2ts/expand";
import {Some} from "@rc2ts/compat";
export {Some, None, type Option, format} from "@rc2ts/compat";
export {ast};
export type String=string;
export type Vec<T>=T[];
export type Diag=ast.Diag;
export type RealFileName=ast.RealFileName;
export type FileName=ast.FileName;
export type Result<T,E>=ast.Result<T,E>;
export type ParseSess=ast.ParseSess<Parser>;
export const Slice=ast.Slice;
export type Slice<T>=ast.Slice<T>;
export const source_str_to_stream=ast.source_str_to_stream;
type PResult<T>=ast.Parsed<T>;
${variantTags(policy,"InnerAttrPolicy")}
export interface Parser {
    token:token;
    parse_attribute(policy:InnerAttrPolicy.Permitted):PResult<ast.Attribute>;
    unexpected():PResult<never>;
}
${code}
`);
}
export function commandAttributes(input:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!input.includes("cli_crate_attr_source_code")||!input.includes("parse_in"))return;
  const {imports,items,header,footer}=sections(input);
  if(items.length!==1||!shape(imports,`use rustc_ast as ast;use rustc_errors::Diag;
    use rustc_parse::parser::attr::InnerAttrPolicy;use rustc_parse::{parse_in,source_str_to_stream};
    use rustc_session::parse::ParseSess;use rustc_span::{FileName,RealFileName};`))return;
  const [item]=items,[template,label,...extra]=item.body.filter(k=>k.startsWith('"'));
  need(template&&label&&!extra.length&&/^"[^"\\]*"$/.test(label),"macro token strings");
  const a:Record<string,string>={};
  requireShape(item.body,`pub fn @fn(@krate:&mut ast::Crate,@session:&ParseSess,@root:Option<RealFileName>,@attrs:&[String],){
    let @list=@attrs.iter().filter_map(|@raw|{
      let @src=format!(${template});
      let @parse=||->Result<ast::Attribute,Vec<Diag<'_>>>{
        let @tokens=source_str_to_stream(@session,FileName::cli_crate_attr_source_code(@root.clone(),@raw),@src,None,)?;
        parse_in(@session,@tokens,${label},|@p|{@p.parse_attribute(InnerAttrPolicy::Permitted)})
          .map_err(|@e|vec![@e])
      };
      match @parse(){Ok(@meta)=>Some(@meta),Err(@errors)=>{for @err in @errors{@err.emit();}None}}
    });
    @krate.attrs.splice(0..0,@list);
  }`,a);
  const {fn,krate,session,root,attrs,list,raw,src,parse,tokens,p,e,meta,err}=a;
  need(template==='"#![{'+raw+'}]"',"crate attribute formatting");
  distinct([fn,krate,session,root,attrs,list,raw,src,parse,tokens,p,e,meta,err,"FileName","None","Some","parse_in",
    "source_str_to_stream","format","InnerAttrPolicy","ast","Diag","ParseSess","RealFileName","Option","String","Slice","Vec","Result"]);
  const ctx=get(),spec=JSON.stringify(localModule(ctx.scope,"api"));
  inputs(ctx);
  return [...header,
    'import type { Diag, ParseSess, FileName, RealFileName } from '+spec+';',
    'import { ast, InnerAttrPolicy, parse_in, source_str_to_stream, Option, String, Result, Vec, Slice, Some, None, format } from '+spec+';',
    "",...item.docs,...item.comments,`export function ${fn}(
    ${krate}: ast.Crate,
    ${session}: ParseSess,
    ${root}: Option<RealFileName>,
    ${attrs}: Slice<String>,
    FileName: FileName,
) {
    let ${list} = ${attrs}.iter().filter_map(${raw} => {
        let ${src} = format("#![{}]", ${raw});
        let ${parse} = (): Result<ast.Attribute, Vec<Diag>> => {
            let ${tokens} = source_str_to_stream(
                ${session},
                FileName.cli_crate_attr_source_code(${root}?.clone() ?? None, ${raw}),
                ${src},
                None,
            );
            if ("Err" in ${tokens}) return ${tokens};
            return parse_in(${session}, ${tokens}.Ok, ${label}, ${p} =>
                ${p}.parse_attribute(InnerAttrPolicy.Permitted)
            ).map_err(${e} => [${e}]);
        };
        let ${meta} = ${parse}();
        if ("Ok" in ${meta}) return Some(${meta}.Ok);
        for (let ${err} of [...${meta}.Err]) {
            ${err}.emit();
        }
        return None;
    });
    ast.attrs(${krate}).splice(0, 0, ${list});
}`,...footer,""].join("\n");
}
