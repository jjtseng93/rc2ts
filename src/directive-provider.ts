// Keep a single shared projection of a directive parser. All consumers
// use the same modes, filters, literal parser, constructors and lint ids.
import {choiceDiagnostics} from "./choice-diagnostics";
import {choiceText} from "./choice-text";
import {gates,inputs} from "./directive-contract";
import {directiveFilter} from "./directive-filter";
import {directiveFormat,type Keys} from "./directive-format";
import {directiveItems} from "./directive-items";
import {directiveList,gate} from "./directive-list";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import type {RecordIndex,RecordScope} from "./record-index";
import {projectionUses} from "./record-projection";
import {shape} from "./record-repetitions";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

function module(ctx:RecordIndex,owner:RecordScope,names:Row,api:Row){
  const provider=binding(owner,names[0]).owner;
  for(const id of names)need(binding(owner,id).owner===provider,"mixed providers "+id);
  const source=ctx.load(provider);
  need(source&&api.every(s=>source.includes(s)),"missing provider "+provider.id);
  return ctx.link(provider);
}

export function directiveProvider(ctx:RecordIndex,owner:RecordScope,root:RecordScope,data:string,id:string){
  const {items,implementations,tokens}=owner.source(),decl=items.get("Mode");
  need(decl&&["Some","None","Option","Box","Result","Err","Ok","Vec","Iterator","matches","format","unreachable"].every(n=>owner.prelude(n)),"directive prelude");
  const bodies=implementations.filter(s=>s.row.slice(s.start,s.start+3).join("")==="implMode{");
  need(bodies.length===1,"expected one mode implementation");
  const mode=choiceText(decl,bodies[0]);
  const k:Keys={modes:mode.values,symbols:new Set(),targets:new Set(),warnings:new Set()};
  const features=gates(owner,id),macro=gate(tokens,id,features);
  const list=directiveList(items,k),directives=directiveItems(items,k),format=directiveFormat(items,k),filter=directiveFilter(items,k);
  const records="Directive Filter FilterFormatString Flag FormatArg FormatString LitOrArg Name NameValue Piece Predicate".split(" ");
  for(const n of records)need(binding(owner,n).owner===root,"directive type "+n);
  const diags="FormatWarning IgnoredDiagnosticOption InvalidOnClause MalFormedDiagnosticAttributeLint MissingOptionsForDiagnosticAttribute NonMetaItemDiagnosticAttribute WrappedParserError".split(" ");
  const ds=binding(owner,diags[0],"enum").owner;
  for(const n of diags)need(binding(owner,n).owner===ds,"unverified diagnostic "+n);
  need(owner.find(["crate","diagnostics",macro.diag])?.owner===ds,"unverified gate diagnostic");
  const messages=choiceDiagnostics(ds.source().items,[...diags,macro.diag]);
  for(const warning of k.warnings)need(messages.includes("    "+warning+": (payload:"),"unknown warning "+warning);
  const lintIds=["MALFORMED_DIAGNOSTIC_ATTRIBUTES","MALFORMED_DIAGNOSTIC_FILTERS","MALFORMED_DIAGNOSTIC_FORMAT_LITERALS",macro.lint];
  const lints=module(ctx,owner,lintIds,lintIds.map(n=>"export const "+n+" = new Lint("+JSON.stringify(n)));
  need(lints==="rustc_lint_defs/builtin","lint provider");
  const parse="Argument FormatSpec ParseError ParseMode Parser Position".split(" ");
  const scanner=module(ctx,owner,parse,["export class Parser extends Iterator<Piece>","export enum ParseMode { Format, InlineAsm, Diagnostic }",
    "export class Position","static new(input: str, style: Option<usize>, snippet: Option<string>, appended_newline: bool, mode: ParseMode)"]);
  const parser=owner.find(["Parser"])!.owner,alias=owner.find(["RpfPiece"]);
  need(alias?.owner===parser&&alias.name==="Piece"&&parser.source().items.get("Piece"),"scanner piece");
  const args="ArgParser MetaItemListParser MetaItemOrLitParser MetaItemParser".split(" ");
  const span="Ident InnerSpan Span Symbol kw sym".split(" ");
  const names=["Range","GenericParamKind",...records,"AstTarget",...lintIds,...parse,"RpfPiece",...span,"ThinVec","thin_vec","AcceptContext",...diags,...args];
  const uses=projectionUses(owner,new Map(names.map(id=>[id,{id,value:true}])));
  need(names.every(id=>uses.order.includes(id))&&owner.source().uses.some(r=>shape(r,"use std::ops::Range;")),"directive dependencies");
  const ns=ctx.relative(owner,"arguments"),runtime=ctx.relative(owner,"messages");
  for(const {row} of implementations)for(let i=0;i<row.length;i++)
    if(row[i]==="sym"&&row[i+1]==="::")k.symbols.add("sym."+row[i+2]);
  const input=inputs(ctx,owner,k,features,runtime);
  const header=`import { GenericParamKind, Iterator, Parsed, ParseFailed, ParseResult, Outcome, Success, Failure, Range, usize, Option, bool, None, Some, Slot, Vec, Result, Box, Ok, Err } from "${ns}";
import { ${records.join(", ")} } from "${data}";
import { AstTarget } from "${ns}";
import { ${lintIds.join(", ")} } from "${lints}";
import { Argument, FormatSpec, ParseError, ParseMode, Parser } from "${scanner}";
import { Ident, SourceSpan, Span, Symbol, kw, sym } from "${ns}";
import { ThinVec, thin_vec } from "@rc2ts/collections";
import { AcceptContext, Feature } from "${ns}";
import { ${[...diags,macro.diag].join(", ")} } from "${runtime}";
import { ArgParser, NameValueParser, MetaItemListParser, MetaItemOrLitParser, MetaItemParser } from "${ns}";
export type { Directive } from "${data}";
export { AstTarget, GenericParamKind, MALFORMED_DIAGNOSTIC_ATTRIBUTES };`;
  const rs=[...uses.lines,macro.source,decl.row.join(" "),bodies[0].row.join(" "),
    ...[...items].filter(([name])=>name!=="Mode").map(([name,d])=>{
      need(d.row[d.start]==="fn"&&[list,directives,format,filter].some(section=>section.includes("function "+name+"(")||section.includes("function "+name+"<")),"unprojected directive member "+name);
      return d.row.join(" ");
    })].join("\n");
  const ts=[header,macro.ts,mode.ts.trimEnd(),list,directives,format,filter].join("\n\n")+"\n";
  const spec=owner.id+"::directives";
  checkSimilarity(spec,rs,ts);
  ctx.provide(owner,"messages",'import type { Span, AttrPath, bool, usize } from "'+ns+'";\n\n'+messages);
  ctx.provide(owner,"arguments",input);
  const split=header.length+2;
  ctx.provide(owner,"directives",ts,undefined,undefined,{split,
    names:["AstTarget","GenericParamKind","MALFORMED_DIAGNOSTIC_ATTRIBUTES",id,"Mode","merge_directives","parse_list",
      "parse_directive_items","parse_format_string","parse_filter"],types:["Directive"]});
  return {features,mode,ns,split,names,relative:ctx.relative(owner,"directives"),ts,rs};
}
