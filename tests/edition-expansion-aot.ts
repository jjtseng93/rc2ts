import {expand_panic,expand_unreachable,use_panic_2021} from "../output/rustc_builtin_macros/src/edition_panic";
import type {Span} from "../output/rustc_builtin_macros/src/@edition_panic";
import {ALL_EDITIONS,Edition} from "../output/rustc_span/src/edition";
import {Ident,kw} from "../output/rustc_span/src/symbol.partial";
import {DelimArgs,MacCall,Path,PathSegment} from "../output/rustc_ast/src/ast.partial";
import {Delimiter} from "../output/rustc_ast/src/token.partial";
import {DelimSpan,TokenStream} from "../output/rustc_ast/src/tokenstream.partial";
import {ExtCtxt} from "../output/rustc_expand/src/build.partial";
import {Session,CompilerInput,new_parser_from_source_str,StripTokens} from "../src/interface";

class Site {
  readonly lo=1;
  readonly hi=6;
  readonly call_site:Site;
  constructor(readonly edition:Edition,readonly allow_internal_unstable:string[]|null=null,parent?:Site){
    this.call_site=parent??this;
  }
  ctxt(){return this;}
  outer_expn_data(){return this;}
}
class Context extends ExtCtxt{
  with_call_site_ctxt(span:Span){return span.ctxt().outer_expn_data().call_site;}
  std_path(span:Span,components:string[]){
    const root=Ident.new(kw.DollarCrate,this.with_def_site_ctxt({lo:0,hi:0}));
    const segments=[PathSegment.from_ident(root)];
    for(const name of components)segments.push(PathSegment.from_ident(Ident.new(name,span)));
    return new Path(span,segments);
  }
  macro_call(span:Span,path:Path,delim:Delimiter,tokens:TokenStream){
    return new MacCall(path,new DelimArgs(DelimSpan.from_single(span),delim,tokens));
  }
}

const input='("測試🦀", x)';
const sess=new Session({input:CompilerInput.Str("input",input)});
const cx=new Context(sess,{id:1,lint_node_id:1,is_trailing_mac:false});
const parser=new_parser_from_source_str(sess.psess,"input",input,StripTokens.Nothing);
const tokens=parser.parse_delim_args().tokens;
for(const edition of ALL_EDITIONS){
  const current=new Site(edition,["other"]);
  const modern=edition>=Edition.Edition2021;
  const opposite=modern?Edition.Edition2015:Edition.Edition2024;
  const parent=new Site(opposite,["edition_panic","extra"],current);
  const nested=new Site(opposite,["edition_panic"],parent);
  const outer=new Site(opposite,[],nested);
  if(use_panic_2021(current)!==modern||use_panic_2021(nested)!==modern||
    use_panic_2021(outer)===modern||use_panic_2021(new Site(opposite))===modern)throw Error("call site");
  for(const key of ["panic","unreachable"]){
    const expanded=key==="panic"?expand_panic(cx,nested,tokens):expand_unreachable(cx,nested,tokens);
    if(!("Ready" in expanded))throw Error("unexpected retry");
    const expr=expanded.Ready.make_expr();
    if(!expr||expr.kind.tag!=="MacCall"||expr.span!==parent)throw Error("expression");
    const call=expr.kind.mac;
    if(!(call.args.dspan instanceof DelimSpan)||call.args.tokens!==tokens||call.args.delim!==Delimiter.Parenthesis||
      call.args.dspan.open!==parent||call.path.span!==parent)throw Error("macro inputs");
    const path=call.path.segments;
    if(path.length!==3||path[0].ident.name!==kw.DollarCrate||path[1].ident.name!=="panic"||
      path[2].ident.name!==key+(modern?"_2021":"_2015"))throw Error("path");
  }
}
