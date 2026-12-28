// Lower the early parser entry and preserve parse_attribute_list as its
// typed receiver. Other parser passes are outside this projection.
import {definition} from "./expansion-bridge";
import {signature} from "./lint-handler";
import {variants} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {members} from "./scalar-cursor";
import {checkSimilarity} from "./similarity";
import {TraitProjections} from "./trait-projections";
import {need} from "./traversal-model";

function parserBody(p:RecordScope){
  const d=p.source().items.get("AttributeParser");
  need(d?.vis==="pub","attribute parser");
  requireShape(d.row.slice(d.start),`struct AttributeParser<'sess>{
    pub(crate) attr_tools:Option<&'sess RegisteredTools>,
    pub(crate) lint_tools:Option<&'sess RegisteredTools>,
    pub(crate) features:Option<&'sess Features>,
    pub(crate) sess:&'sess Session,
    pub(crate) should_emit:ShouldEmit,
    pub(crate) parse_filter:Option<&'sess dyn Fn(&ast::Attribute)->bool>,
  }`,{});
  const head="impl<'sess> AttributeParser<'sess>";
  const methods=p.source().implementations.flatMap(i=>
    shape(i.row.slice(i.start,i.row.indexOf("{")),head)?members(i.row,head,{}):[]);
  const all=methods.filter(row=>row[row.indexOf("fn")+1]==="parse_limited_all");
  need(all.length===1,"early attribute parser method");
  requireShape(all[0],`    #[inline]
    pub fn parse_limited_all(
        sess: &'sess Session,
        attrs: &[ast::Attribute],
        parse_filter: Option<&dyn Fn(&ast::Attribute) -> bool>,
        ast_target: AstTarget<'_>,
        target_span: Span,
        target_node_id: NodeId,
        features: Option<&'sess Features>,
        should_emit: ShouldEmit,
        attr_tools: Option<&'sess RegisteredTools>,
        lint_tools: Option<&'sess RegisteredTools>,
    ) -> Vec<Attribute> {
        if attrs.len() == 0 {
            return vec![];
        }
        assert!(parse_filter.is_some() || features.is_some());

        let mut p =
            AttributeParser { features, attr_tools, lint_tools, parse_filter, sess, should_emit };
        p.parse_attribute_list(
            attrs,
            target_span,
            ast_target,
            std::convert::identity,
            |lint_id, span, kind| {
                sess.psess.dyn_buffer_lint_sess(lint_id.lint, span, target_node_id, kind.0)
            },
        )
    }
`,{});
  signature(p,`pub fn parse_attribute_list(&mut self,attrs:&[ast::Attribute],target_span:Span,ast_target:AstTarget<'_>,
    lower_span:impl Copy+Fn(Span)->Span,mut emit_lint:impl FnMut(LintId,MultiSpan,EmitAttribute),)->Vec<Attribute>`);
  signature(p,"assert!(parse_filter.is_some()||features.is_some());");
  need(p.find(["std","convert","identity"])?.external==="core::convert::identity","identity callback");
  const source=d.row.join(" ")+head+"{"+all[0].join(" ")+"}";
  const text=`import { Session, ast, Option, AstTarget, Span, NodeId, Features, ShouldEmit,
    RegisteredTools, Attribute, Lower, identity, assert, bool } from "./interface.inputs";

export interface AttributeParser {
    attr_tools: Option<RegisteredTools>
    lint_tools: Option<RegisteredTools>
    features: Option<Features>
    sess: Session
    should_emit: ShouldEmit

    /// *Only* parse attributes that passes this filter.
    ///
    /// Used in cases where we want the lowering infrastructure for parse just limited attributes.
    parse_filter: Option<(attr: ast.Attribute) => bool>
}

export function impl(parse_attribute_list: Lower) {
    return {
        // #[inline]
        parse_limited_all(
            sess: Session,
            attrs: readonly ast.Attribute[],
            parse_filter: Option<(attr: ast.Attribute) => bool>,
            ast_target: AstTarget,
            target_span: Span,
            target_node_id: NodeId,
            features: Option<Features>,
            should_emit: ShouldEmit,
            attr_tools: Option<RegisteredTools>,
            lint_tools: Option<RegisteredTools>,
        ): Attribute[] {
            if (attrs.length == 0) {
                return []
            }

            // Some attributes require access to features to parse.
            // Therefore, if \`parse_filter\` is None, then features *must* be provided.
            assert(parse_filter !== null || features !== null)

            let p: AttributeParser = { features, attr_tools, lint_tools, parse_filter, sess, should_emit }
            return parse_attribute_list(
                p,
                attrs,
                target_span,
                ast_target,
                identity,
                (lint_id, span, kind) => {
                    sess.psess.dyn_buffer_lint_sess(lint_id.lint, span, target_node_id, kind.v0)
                },
            )
        }
    };
}
`;
  checkSimilarity(p.id+"::parse_limited_all",source,text);
  return text;
}

function tag(owner:RecordScope,name:string,kind:string){
  const d=owner.source().items.get(name);
  need(d?.vis==="pub","attribute parser enum");
  const names=variants(d.row.slice(d.row.indexOf("{")+1,-1));
  need(names.has(kind),"attribute parser variant");
  return [...names.keys()].indexOf(kind);
}

export function limitedParser(ctx:RecordIndex,all:string[],selected:Map<string,number>,symbols:Map<string,string>){
  const s=ctx.scope;
  const ast=definition(s,"ast::Attribute","struct","rustc_ast::ast");
  const node=definition(s,"DUMMY_NODE_ID","const","rustc_ast::node_id");
  const span=definition(s,"DUMMY_SP","const","rustc_span::span_encoding");
  signature(node,"pub const DUMMY_NODE_ID:NodeId=NodeId::MAX;");
  signature(span,"pub const DUMMY_SP:Span=InlineCtxt::try_new_span(0,0,0).unwrap();");
  signature(ast.parent?.()?.child("attr"),"pub fn has_any_name(&self,names:&[Symbol])->bool{names.iter().any(|&name|self.has_name(name))}");
  const owner=definition(s,"AttributeParser","struct","rustc_attr_parsing::interface");
  const emitter=definition(s,"ShouldEmit","enum","rustc_attr_parsing::context");
  const targets=definition(s,"AstTarget","enum","rustc_attr_ir::target");
  definition(s,"Target","enum",targets.id);
  const wordOwner=definition(s,"Limit","struct","rustc_structures::limit");
  const session=definition(s,"Limits","struct","rustc_session::session");
  definition(s,"Session","struct",session.id);
  const feature=definition(s,"Features","struct","rustc_feature::unstable");
  signature(feature,"pub fn enabled(&self,feature:Symbol)->bool");
  const attr=s.find(["Attribute"]);
  need(attr?.kind==="enum"&&owner.find(["Attribute"])?.owner===attr.owner&&
    owner.find(["ast","Attribute"])?.owner===ast&&owner.find(["Session"])?.owner===session&&
    owner.find(["Features"])?.owner===feature&&owner.find(["ShouldEmit"])?.owner===emitter&&
    owner.find(["AstTarget"])?.owner===targets&&session.find(["Limit"])?.owner===wordOwner,
    "early parser imports");
  signature(session,"pub struct Limits{pub recursion_limit:Limit,pub move_size_limit:Limit,pub type_length_limit:Limit,pub pattern_complexity_limit:Limit,}");
  signature(session,"pub opts:config::Options,");
  signature(session,"pub psess:ParseSess,");
  const options=session.parent?.()?.child("options");
  for(const f of ["min_recursion_limit","move_size_limit"])signature(options,f+":Option<usize>=");
  signature(targets,"None(Target),");
  signature(targets,"Crate,");
  signature(emitter,"EarlyFatal{also_emit_lints:bool},");
  const astTag=tag(targets,"AstTarget","None"),earlyTag=tag(emitter,"ShouldEmit","EarlyFatal");
  const graph=new TraitProjections(ctx);
  const target=graph.importedType(s,s.find(["Target"])!).spec;
  graph.publish();
  const ts=ctx.load(wordOwner);
  need(ts?.includes("export const Limit = impl.Limit({")&&ts.includes("unlimited(): Self")&&
    ts.includes("new(value: usize): Self"),"limit word");
  const word=ctx.link(wordOwner,"rustc_structures::limit::Limit");
  const tags=[...selected.values()].join("|"),rest=all.flatMap((name,i)=>selected.has(name)?[]:[i]).join("|");
  const constants=[...selected].map(([name,i])=>name+"="+i).join(",");
  const fields=[...symbols].map(([k,v])=>"    readonly "+k+"="+JSON.stringify(v)+";").join("\n");
  const body=parserBody(owner);
  ctx.provide(owner,"inputs",`import { type Option, type Symbol } from "@rc2ts/compat";
import { type Span } from "@rc2ts/expand";
import type { Limit } from ${JSON.stringify(word)};
import type { AttributeParser } from "./interface.limited";
export { Option, assert, type bool } from "@rc2ts/compat";
export type { Span } from "@rc2ts/expand";
export type NodeId=number;
export function identity(span:Span){return span;}
export interface Features {enabled(feature:Symbol):boolean}
export namespace ast {export interface Attribute {has_any_name(names:readonly Symbol[]):boolean}}
export type RegisteredTools=ReadonlyMap<object,object>;
export type Attribute={tag:0;v0:number|Parsed}|{tag:1|2};
type Parsed={tag:${tags};v0:{limit:Limit}}|{tag:${rest}};
export type ShouldEmit={tag:${earlyTag};v0:{also_emit_lints:boolean}};
export const ShouldEmit={EarlyFatal(v0:ShouldEmit["v0"]):ShouldEmit{return {tag:${earlyTag},v0};}};
export type AstTarget={tag:${astTag};v0:number};
export const AstTarget={None(v0:number):AstTarget{return {tag:${astTag},v0};}};
type Decorate=(dcx:object,level:object,sess:Session)=>object;
export interface Session {
    opts:{unstable_opts:{move_size_limit:Option<bigint>;min_recursion_limit:Option<bigint>}};
    psess:{dyn_buffer_lint_sess(lint:object,span:object,node:NodeId,callback:Decorate):void};
}
export type Lower=(p:AttributeParser,attrs:readonly ast.Attribute[],target_span:Span,ast_target:AstTarget,
    lower_span:(s:Span)=>Span,emit_lint:(id:{lint:object},span:object,kind:{v0:Decorate})=>void)=>Attribute[];
`);
  ctx.provide(owner,"limited",body);
  const inputs=ctx.relative(owner,"inputs"),methods=ctx.relative(owner,"limited");
  ctx.provide(s,"api",`import { Option, find_list_attr } from "@rc2ts/compat";
import { type Limit } from ${JSON.stringify(word)};
import type { Attribute } from ${JSON.stringify(inputs)};
import type { impl } from ${JSON.stringify(methods)};
export { type ast, type Features, type Attribute, type Session, AstTarget, ShouldEmit } from ${JSON.stringify(inputs)};
export { Limit } from ${JSON.stringify(word)};
export { DUMMY_SP, DUMMY_NODE_ID } from "@rc2ts/expand";
export { Option, Some, None } from "@rc2ts/compat";
export { Target } from ${JSON.stringify(target)};
export type AttributeParser=ReturnType<typeof impl>;
export interface Limits {
    recursion_limit:Limit;
    move_size_limit:Limit;
    type_length_limit:Limit;
    pattern_complexity_limit:Limit;
}
export const ${constants};
class Symbols {
${fields}
}
export const sym=new Symbols();
export function max(a:bigint,b:bigint){return a>b?a:b;}
export function find_attr(attrs:readonly Attribute[],tag:${tags}):Option<Limit>{
    return find_list_attr(attrs,value=>value.tag===tag&&"v0" in value?value.v0.limit:null);
}
`);
  return target;
}
