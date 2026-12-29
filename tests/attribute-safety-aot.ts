import {check_attribute_safety as check} from "../output/rustc_attr_parsing/src/safety";
import {Safety,AttributeSafety,ShouldEmit,UNSAFE_ATTR_OUTSIDE_UNSAFE,UNSAFE_CODE,
  type AttributeParser,type AttrPath,type Span,type Message,type MultiSpan,type LintId,type EmitAttribute} from "../output/rustc_attr_parsing/src/safety.inputs";
import type {MultipartSpan} from "../output/rustc_errors/src/diagnostic.state_api";
import {Edition} from "../output/rustc_span/src/edition";
import type {DiagCtxtHandle,Level} from "types/rustc_errors";
import type {Session} from "types/rustc_session";

const dcx={} as DiagCtxtHandle,level={} as Level,sess={} as Session;
const errors:Message[]=[],deferred:EmitAttribute[]=[];
let text:string|null=null,delayed=0,clones=0;
const parser:AttributeParser={
    should_emit:ShouldEmit.ErrorsAndLints,
    emit_err(diag){errors.push(diag);},
    sess:{
        dcx(){return {span_delayed_bug(){delayed++;}};},
        source_map(){return {span_to_snippet(){return text;}};}
    }
};
class Site implements Omit<Span,symbol>, Omit<MultipartSpan,symbol> {
    constructor(private version:Edition,private expanded:boolean,private index:number){}
    lo(){return this.index;}
    hi(){return this.index;}
    is_empty(){return true;}
    overlaps(){return false;}
    in_derive_expansion(){return false;}
    overlaps_or_adjacent(){return false;}
    ctxt(){return this;}
    outer_expn_data():{call_site:Span}{return {call_site:site};}
    edition(){return this.version;}
    from_expansion(){return this.expanded;}
    shrink_to_lo(): MultipartSpan{return edge1;}
    shrink_to_hi(): MultipartSpan{return edge2;}
}
const site = new Site(Edition.Edition2024,true,0) as Omit<Span,symbol> as Span;
const earlier = new Site(Edition.Edition2021,false,0) as Omit<Span,symbol> as Span;
const edge1 = new Site(Edition.Edition2024,false,1) as Omit<MultipartSpan,symbol> as MultipartSpan;
const edge2 = new Site(Edition.Edition2024,false,14) as Omit<MultipartSpan,symbol> as MultipartSpan;
const path:AttrPath={span:earlier,clone(){clones++;return this;},full_string(){return "工具::🚀";}};
function lint(id:LintId,affected:MultiSpan,d:EmitAttribute){
    if(id.lint===UNSAFE_CODE){
        if(affected.primary_spans[0]!==site)throw Error("outer");
    }else if(id.lint!==UNSAFE_ATTR_OUTSIDE_UNSAFE||affected.primary_spans[0]!==earlier)throw Error("inner");
    deferred.push(d);
}
const actual:Safety=Safety.Default,unused:Safety=Safety.Unsafe(earlier);
const expected:AttributeSafety=AttributeSafety.Unsafe("reason",Edition.Edition2024);
check({...parser,should_emit:ShouldEmit.Nothing},path,site,actual,expected,lint);
check(parser,path,site,actual,AttributeSafety.Normal,lint);
check(parser,path,site,actual,expected,lint);
text="#\u2003 [工具]";
check(parser,{...path,span:site},site,actual,expected,lint);
check(parser,path,site,unused,AttributeSafety.Normal,lint);
check(parser,path,site,Safety.Safe(earlier),expected,lint);
check(parser,path,site,unused,expected,lint);
function drain(i:number){return deferred[i].v0(dcx,level,sess).diag!;}
const warn=drain(0);
const safety=drain(1);
const hard=errors[0].into_diag(dcx,level).diag!;
const unexpected=errors[1].into_diag(dcx,level).diag!;
const parts=warn.suggestions.data[0].substitutions[0].parts;
let consumed=false;
try{drain(0);}catch{consumed=true;}
if(!consumed)throw Error("repeated use of FnOnce");
console.log(errors.length,deferred.length,delayed,clones,parts[0].snippet,parts[1].snippet,
    parts[0].span.is_empty(),hard.suggestions.data.length,safety.args.get("attr_path"),safety.args.get("note"),
    unexpected.args.get("name"),unexpected.span.primary_spans[0]===earlier,
    warn.span.primary_spans.length,warn.span.span_labels[0][0]===earlier);
