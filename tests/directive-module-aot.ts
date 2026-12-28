import {AttributeParser,on_const,on_move,on_type_error,on_unknown,on_unmatched_args,on_unimplemented,opaque,do_not_recommend,Mode} from "../output/rustc_attr_parsing/src/attributes/diagnostic/mod";
import {Mode as Projected} from "../output/rustc_attr_parsing/src/attributes/diagnostic/mod.directives";
import type {PathSegment,EmitAttribute,MultiSpan,LintId} from "../output/rustc_attr_parsing/src/attributes/diagnostic/mod.unknown";
import {UNKNOWN_DIAGNOSTIC_ATTRIBUTES} from "../output/rustc_lint_defs/src/builtin";
import type {Level,DiagCtxtHandle} from "types/rustc_errors";
import type {Session} from "types/rustc_session";
import type {SuggestionSpan} from "../output/rustc_errors/src/diagnostic.state_api";

if(Mode!==Projected)throw Error("distinct runtime providers");
console.log("modules",new on_const.OnConstParser().ATTRIBUTES.length,new on_move.OnMoveParser().ATTRIBUTES.length,
    new on_type_error.OnTypeErrorParser().ATTRIBUTES.length,new on_unknown.OnUnknownParser().ATTRIBUTES.length,
    new on_unmatched_args.OnUnmatchedArgsParser().ATTRIBUTES.length,new on_unimplemented.OnUnimplementedParser().ATTRIBUTES.length,
    new opaque.OpaqueParser().ATTRIBUTES.length,do_not_recommend.DoNotRecommendParser.PATH.length);
const sites:string[]=[];
let derived=false,adjacent=true;
const input:Omit<SuggestionSpan,symbol>={
    is_empty(){return false;},
    ctxt(){return {outer_expn_data(){return {call_site:site}}};},
    overlaps_or_adjacent(other:unknown){return adjacent&&other===site;},
    in_derive_expansion(){return derived;}
};
const site=input as SuggestionSpan;
const path:PathSegment={ident:{name:"on_mov"},span(){return site;}};
const dcx={} as DiagCtxtHandle,level={} as Level,sess={} as Session;
const buffered:EmitAttribute[]=[];
function emit_lint(id:LintId,span:MultiSpan,attr:EmitAttribute){
    if(id.lint!==UNKNOWN_DIAGNOSTIC_ATTRIBUTES||span.primary_spans[0]!==site)throw Error("wrong lint");
    buffered.push(attr);
}
let available=false;
const parser=new AttributeParser({enabled(feature){
    sites.push(feature);
    return available&&feature==="diagnostic_on_move";
}});
new AttributeParser(null).unknown_diagnostic_attr(path,emit_lint);
if(buffered.length)throw Error("unexpected lint");
parser.unknown_diagnostic_attr(path,emit_lint);
available=true;
parser.unknown_diagnostic_attr(path,emit_lint);
path.ident.name="on_unimplementd";
available=false;
parser.unknown_diagnostic_attr(path,emit_lint);
path.ident.name="錯誤🥺";
parser.unknown_diagnostic_attr(path,emit_lint);
console.log("checks",sites.length,sites[0],sites[5]);
function drain(index:number){
    const d=buffered[index].v0(dcx,level,sess).diag!;
    if(d.level!==level||d.messages[0][0]!=="unknown diagnostic attribute")throw Error("message");
    const suggestions=d.suggestions.data;
    if(!suggestions.length)return console.log("no suggestion");
    const suggestion=suggestions[0],part=suggestion.substitutions[0].parts[0];
    if(part.span!==site)throw Error("span");
    console.log(suggestion.style,suggestion.applicability,part.snippet,suggestion.msg);
}
for(let i=0;i<4;i++)drain(i);
let consumed=false;
try{drain(0);}catch{consumed=true;}
if(!consumed)throw Error("FnOnce");
path.ident.name="on_unimplementd";
derived=true;
parser.unknown_diagnostic_attr(path,emit_lint);drain(4);
adjacent=false;
parser.unknown_diagnostic_attr(path,emit_lint);drain(5);
