import {target_check_doc_comment,DOC_TARGETS} from "../output/rustc_attr_parsing/src/attributes/doc_comment";
import {AttrKind,CommentKind,ShouldEmit,Target,Mut,MultiSpan,AllowedResult,AllowedTargets,Warn,Allow,UNUSED_DOC_COMMENTS,
    type Span,type Attribute,type AttributeParser,type Message,type LintId,type EmitAttribute} from "../output/rustc_attr_parsing/src/attributes/doc_comment.imports";
import {AstTarget,ExprKind,GenericParamKind} from "../output/rustc_attr_ir/src/target.classify_input";
import {AllowedTargets as Check} from "../output/rustc_attr_parsing/src/target_checking.allowed";
import type {DiagCtxtHandle,Level} from "types/rustc_errors";
import type {Session} from "types/rustc_session";
import type {DiagMessage} from "../src/host-diagnostics";

const site={} as Span;
function span(n:number){
    const value:Omit<Span,symbol>={ctxt(){return n;},shrink_to_lo(){return site;}};
    return value as Span;
}
const attr:Attribute={span:span(4),kind:{tag:AttrKind.DocComment,comment:CommentKind.Line}};
const dcx={} as DiagCtxtHandle,level={} as Level,sess={} as Session;
const errors:Message[]=[],deferred:EmitAttribute[]=[];
const parser:AttributeParser={should_emit:ShouldEmit.ErrorsAndLints,dcx(){return {emit_err(message){errors.push(message);}};}};
function emit(id:LintId,affected:MultiSpan,diag:EmitAttribute){
    if(id.lint!==UNUSED_DOC_COMMENTS||affected.primary_spans[0]!==attr.span)throw Error("lint");
    deferred.push(diag);
}
const seen=new Mut(false);
target_check_doc_comment({should_emit:ShouldEmit.Nothing,dcx:parser.dcx},attr,{tag:AstTarget.Param},span(4),emit,seen);
if(seen.v)throw Error("disabled");
function check(target:AstTarget,expected:AllowedResult,ctx=4){
    const matched=Target.from_ast_target(target);
    if(DOC_TARGETS.is_allowed(matched)!==expected)throw Error(matched.name());
    console.log(matched.name(),matched.plural_name());
    target_check_doc_comment(parser,attr,target,span(ctx),emit,new Mut(false));
}
check({tag:AstTarget.ForeignFn},AllowedResult.Allowed);
check({tag:AstTarget.Impl,data:{}},AllowedResult.Allowed);
check({tag:AstTarget.Method,data:{Trait:{body:true}}},AllowedResult.Allowed);
check({tag:AstTarget.AssocTy,data:{Impl:{of_trait:false}}},AllowedResult.Allowed);
check({tag:AstTarget.None,data:Target.Method("TraitImpl")},AllowedResult.Allowed);
check({tag:AstTarget.Expression,expr:{kind:ExprKind.Paren,inner:{kind:ExprKind.ForLoop}}},AllowedResult.Warn);
attr.kind={tag:AttrKind.DocComment,comment:CommentKind.Block};
check({tag:AstTarget.GenericParam,data:GenericParamKind.Type},AllowedResult.Warn,5);
attr.kind={tag:AttrKind.Normal};
check({tag:AstTarget.Delegation,data:true},AllowedResult.Error);
target_check_doc_comment(parser,attr,{tag:AstTarget.Param},span(4),emit,seen);
target_check_doc_comment(parser,attr,{tag:AstTarget.Param},span(4),emit,seen);
if(!seen.v||errors.length!==2||deferred.length!==2)throw Error("count");
function text(s:DiagMessage){return typeof s==="string"?s:s.inline;}
function inspect(d:ReturnType<Message["into_diag"]>,context:Span){
    const value=d.diag!,{span}=value;
    if(!(span instanceof MultiSpan))throw Error("expected MultiSpan");
    if(value.level!==level||span.primary_spans[0]!==attr.span||MultiSpan.span_context(span)[0]!==context||span.span_labels[0][0]!==attr.span)
        throw Error("spans");
    console.log(text(value.messages[0][0]),text(span.span_labels[0][1]),value.args.get("target"),
        text(value.children[0].messages[0][0]),value.emitted_at.line);
}
const issue = deferred[0].v0;
inspect(issue(dcx,level,sess),site);
inspect(deferred[1].v0(dcx,level,sess),attr.span);
inspect(errors[0].into_diag(dcx,level),site);
inspect(errors[1].into_diag(dcx,level),site);
let consumed=false;
try{deferred[1].v0(dcx,level,sess);}catch{consumed=true;}
if(!consumed)throw Error("FnOnce");
const item=Target.from_ast_target({tag:AstTarget.ForeignFn});
if(AllowedTargets.AllowList([Warn(item.raw),Allow(item.raw)]).is_allowed(item)!==AllowedResult.Allowed||
    AllowedTargets.AllowList([{AllowSilent:item.raw}]).is_allowed(item)!==AllowedResult.Allowed)throw Error("priority");
let unreachable=false;
try{new Check(null).is_allowed(item);}catch{unreachable=true;}
if(!unreachable)throw Error("manual");
const joined=MultiSpan.from(attr.span);
joined.push_primary_span(site);
if(joined.primary_spans.length!==2||joined.primary_spans[1]!==site||MultiSpan.span_context(joined).length)throw Error("primary spans");
