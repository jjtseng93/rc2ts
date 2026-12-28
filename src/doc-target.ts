// An attribute target check can produce a hard error or enqueue a lint.
// Do not build or capture a diagnostic context until that callback runs.
import {inside,print,read,type Captures} from "./choice-head";
import {caller,emitAttribute} from "./directive-diagnostic";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {targetPolicy} from "./target-policy";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

const q=(s:string)=>JSON.stringify(s);

function diagnostic(ctx:RecordIndex,source:string,a:Captures){
  const {scope}=ctx,parser=binding(scope,"AttributeParser","struct").owner;
  const {origin,multi,provider,session,emit}=emitAttribute(ctx,parser);
  const {owner}=binding(scope,a.message[0],"struct");
  const {items}=owner.source();
  need(binding(scope,a.help[0],"enum").owner===owner&&binding(owner,"Span").owner===binding(scope,"Span").owner,"diagnostic fields");
  const main=read(items.get(a.message[0])!.row,`#[derive(Diagnostic)]#[diag(@@title)]
    pub(crate) struct @message{
      #[subdiagnostic]pub sub:@help,
      pub target:&'static str,
      #[primary_span]#[label(@@text)]pub label:Span,
      #[context]pub context:Span,
    }`,a);
  const sub=read(items.get(a.help[0])!.row,`#[derive(Subdiagnostic)]pub(crate) enum @help{
    #[help(@@first)]@one,#[help(@@second)]@two,
  }`,a);
  need(new Set([sub.one[0],sub.two[0]]).size===2&&[a.line,a.block].every(([k])=>sub.one[0]===k||sub.two[0]===k),"help alternatives");
  const [title,label,first,second]=[main.title,main.text,sub.first,sub.second].map(([literal])=>{
    const text=stringToken(literal);
    need(text&&!/[{}]/.test(text.replaceAll("{$target}","")),"literal diagnostic");
    return q(text);
  });
  signature(parser,"pub(crate) should_emit:ShouldEmit,");
  signature(parser,"pub(crate) fn dcx(&self)->DiagCtxtHandle<'sess>");
  signature(binding(parser,"DiagCtxtHandle").owner,"pub fn emit_err(self,err:impl Diagnostic<'a>)->ErrorGuaranteed");
  const span=binding(scope,"Span","struct").owner;
  signature(span,"pub fn ctxt(self)->SyntaxContext");
  signature(span.find(["crate","BytePos"])?.owner,"pub fn shrink_to_lo(self)->Span");
  const ast=binding(scope,"AttrKind","enum").owner;
  signature(ast,"pub enum AttrKind{Normal(Box<NormalAttr>),DocComment(CommentKind,Symbol),Synthetic(Box<SyntheticAttr>),Generated(GeneratedAttr),}");
  need(scope.find(["rustc_ast","Attribute"])?.owner===ast,"AST attribute");
  const comment=binding(scope,"CommentKind","enum").owner;
  signature(comment,"pub enum CommentKind{Line,Block,}");
  need(binding(ast,"CommentKind").owner===comment,"comment identity");
  const lint=binding(scope,a.lint[0]).owner;
  need(ctx.load(lint)?.includes("export const "+a.lint[0]+" = new Lint("+q(a.lint[0])),"missing lint provider");
  const at=caller(ctx,source),there=caller(ctx,source,"emit_err");
  return `import type { DiagCtxtHandle, Level } from ${q(origin)};
import type { Session } from ${q(session)};
import { Diag } from ${q(provider)};
import { MultiSpan } from ${q(multi)};
import type { Span as RawSpan } from ${q(ctx.typeImport(scope,["rustc_span","Span"],true))};
import { ${a.lint[0]} as lint } from ${q(ctx.link(lint))};
import { Location } from "@rc2ts/host";
import { Mut } from "@rc2ts/compat";
export { lint as ${a.lint[0]}, MultiSpan, Mut };

${variantTags(binding(scope,"ShouldEmit","enum").owner,"ShouldEmit")}
${variantTags(ast,"AttrKind")}
${variantTags(comment,"CommentKind")}
export type Span = RawSpan & { ctxt(): number; shrink_to_lo(): RawSpan };
export interface Attribute {
    span: Span;
    kind: { tag: AttrKind.DocComment; comment: CommentKind } | { tag: Exclude<AttrKind, AttrKind.DocComment>; comment?: never };
}
export interface AttributeParser {
    readonly should_emit: ShouldEmit;
    dcx(): { emit_err(diag: Message): void };
}
export const mem = {
    replace<T>(place: Mut<T>, value: T): T {
        const previous = place.v;
        place.v = value;
        return previous;
    }
};
${emit}export enum ${a.help[0]} { ${sub.one[0]}, ${sub.two[0]} }
type Payload = { sub: ${a.help[0]}; target: string; label: RawSpan; context: RawSpan };
export function ${a.message[0]}(payload: Payload) { return new Message(payload); }
export class Message {
    constructor(readonly payload: Payload) {}
    into_diag<a>(dcx: DiagCtxtHandle<a>, level: Level, at = ${there}) {
        const { sub, target, label, context } = this.payload;
        const diag = Diag.new(dcx, level, { inline: ${title} }, at);
        diag.help({ inline: sub === ${a.help[0]}.${sub.one[0]} ? ${first} : ${second} });
        diag.arg("target", target);
        diag.span(label);
        diag.span_label(label, { inline: ${label} });
        diag.span_context(context);
        return diag;
    }
}
export const lint_site = ${at};
`;
}

export function docTarget(input:Row,index:()=>RecordIndex,source:string){
  if(!["from_ast_target","is_allowed","EmitAttribute","AttrKind","plural_name","AllowedTargets"].every(k=>input.includes(k)))return;
  const ctx=index(),scope=ctx.scope,{uses}=scope.source();
  const tokens=input.filter(t=>!t.startsWith("//")),importsEnd=uses.flat().length;
  need(tokens.slice(0,importsEnd).join(" ")===uses.flat().join(" ")&&source,"unresolved target checker");
  const d:Directives={uses:[],modules:[]};
  for(const u of uses)need(readDirective(u,0,d)===u.length,"unsupported import");
  const a=read(tokens.slice(importsEnd),`pub(crate) fn @method(
    @parser:&AttributeParser<'_>,@attr:&rustc_ast::Attribute,@arg:&AstTarget<'_>,@span:Span,
    @emit:&mut impl FnMut(LintId,MultiSpan,EmitAttribute),@seen:&mut bool,
  ){
    if matches!(@parser.should_emit,ShouldEmit::Nothing{..}){return;}
    if mem::replace(@seen,true){return;}
    let @item=Target::from_ast_target(@arg);
    let @result=@table.is_allowed(@item);
    if @result==AllowedResult::Allowed{return;}
    let sub=match @attr.kind{
      AttrKind::DocComment(CommentKind::Line,_)|AttrKind::Normal(..)=>{@help::@line}
      AttrKind::DocComment(CommentKind::Block,_)=>@help::@block,
      AttrKind::Synthetic(..)|AttrKind::Generated(..)=>unreachable!(),
    };
    let context=if @attr.span.ctxt()==@span.ctxt(){@span.shrink_to_lo()}else{@attr.span};
    let @label=@attr.span;
    let @diag=@message{sub,target:@item.plural_name(),label:@label,context};
    match @result{
      AllowedResult::Allowed=>unreachable!(@@why),
      AllowedResult::Warn=>{
        @emit(LintId::of(@lint),@label.into(),
          EmitAttribute(Box::new(move|@dcx,@level,_|@diag.into_diag(@dcx,@level))),);
      }
      AllowedResult::Error=>{@parser.dcx().emit_err(@diag);}
    }
  }
  pub(crate) const @table:AllowedTargets<'static>={AllowedTargets::AllowList(&@@entries)};`);
  need(["core::mem::replace","std::mem::replace"].includes(scope.find(["mem","replace"])?.external??"")&&scope.prelude("Box")&&scope.prelude("FnMut"),"unverified std operations");
  need(a.why.length===1&&stringToken(a.why[0])!==undefined&&a.item[0]===a.arg[0],"unreachable label or shadow");
  const {rows,names,typescript}=targetPolicy(ctx,a.table[0],inside(a.entries,"["));
  const expected=new Set(["mem","AttrKind","CommentKind","AssocCtxt","AstTarget","MethodKind","Target","Diagnostic","MultiSpan",
    "LintId",a.lint[0],"Span",...names,a.message[0],a.help[0],"AllowedResult","AllowedTargets","AttributeParser","EmitAttribute","ShouldEmit"]);
  need(d.uses.every(u=>!u.vis&&!u.glob&&!u.extern&&!u.selfImport&&u.path.at(-1)===u.local&&expected.delete(u.local))&&!expected.size,"unsupported check imports");
  const imports=d.uses.map(u=>u.local).filter(k=>k!=="Diagnostic").concat("Attribute","Mut","lint_site");
  ctx.provide(scope,"imports",typescript+diagnostic(ctx,source,a));
  const notes=input.filter(t=>t.startsWith("//"));
  const list=notes.findIndex(t=>t.startsWith("// "));
  return [
    'import { '+imports.join(", ")+' } from '+q(ctx.relative(scope,"imports"))+';',
    '',
    print(a,`export function @method(
    @parser: AttributeParser,
    @attr: Attribute,
    @arg: AstTarget,
    @span: Span,
    @emit: (lint: LintId, span: MultiSpan, diag: EmitAttribute) => void,
    @seen: Mut<boolean>,
) {
    if (@parser.should_emit === ShouldEmit.Nothing) {
        return;
    }
    if (mem.replace(@seen, true)) {
        return;
    }
    const item = Target.from_ast_target(@arg);
    const @result = @table.is_allowed(item);
    if (@result === AllowedResult.Allowed) {
        return;
    }

    let sub: @help;
    const { tag, comment } = @attr.kind;
    switch (tag) {
        case AttrKind.DocComment:
            sub = comment === CommentKind.Line ? @help.@line : @help.@block;
            break;
        case AttrKind.Normal:
            sub = @help.@line;
            break;
        case AttrKind.Synthetic: case AttrKind.Generated: throw Error("unreachable");
    }

    const context =
        @attr.span.ctxt() === @span.ctxt() ? @span.shrink_to_lo() : @attr.span;

    const @label = @attr.span;
    const @diag =
        @message({ sub, target: item.plural_name(), label: @label, context });
    switch (@result) {
        case AllowedResult.Warn:
            @emit(
                LintId.of(@lint),
                MultiSpan.from(@label),
                EmitAttribute((@dcx, @level, _) => @diag.into_diag(@dcx, @level, lint_site)),
            );
            break;
        case AllowedResult.Error:
            @parser.dcx().emit_err(@diag);
    }
}`),'',
    ...notes.slice(0,list<0?notes.length:list),
    print(a,"export const @table: AllowedTargets = AllowedTargets.AllowList(["),
    ...(list<0?[]:notes.slice(list,list+1).map(t=>"    "+t)),...rows,
    ...(list<0?[]:notes.slice(list+1).map(t=>"    "+t)),"]);",""
  ].join("\n");
}
