import {CfgEntry} from "../output/rustc_ast/src/attr/data_structures";
import {DEFAULT_EDITION} from "../output/rustc_span/src/edition";
import {Span} from "../src/token-compat";
import {expand_cfg} from "../output/rustc_builtin_macros/src/cfg";
import * as api from "../output/rustc_builtin_macros/src/cfg.api";
import {source_str_to_stream} from "../output/rustc_parse/src/lib.partial";
import {ExtCtxt} from "../output/rustc_expand/src/build.partial";
import {Session,CompilerInput} from "../src/interface";

function check(value:boolean){if(!value)throw Error("cfg! call contract");}
class Word {
  constructor(readonly name:string,readonly position:api.Span){}
  span(){return this.position;}
}
function policy(p:api.ShouldEmit){
  check(p.tag===api.Emission.ErrorsAndLints&&p.recovery===api.Recovery.Allowed);
}
// Exercise the borrowed parsing and evaluation interfaces with a bare word.
// Parsing all nested cfg patterns belongs to rustc_attr_parsing.
export function expand(text:string,enabled:string){
  const sess=new Session({input:CompilerInput.Str("source",text)});
  const stream=source_str_to_stream(sess.psess,"source",text,null);
  const cx=new ExtCtxt(sess,{id:3,lint_node_id:19,is_trailing_mac:false});
  const span={lo:0,hi:Buffer.byteLength(text),edition:DEFAULT_EDITION,def_site:0};
  const features={enabled(name:string){return name===enabled;}};
  const errors:string[]=[];
  const emitted:SyntaxError[]=[];
  function error(message:string){
    const e=SyntaxError(message);
    errors.push(message);emitted.push(e);return e;
  }
  class Reports {
    emit_err=(d:api.PatternError)=>{
      if(!(d instanceof api.PatternError))throw Error("invalid diagnostic");
      check(Span.ctxt(d.span)===3&&d.span.hi===span.hi);
      return error(d.message);
    }
  }
  class Diagnostic {emit_err=()=>{return error("bad pattern");}}
  class Previous {
    constructor(readonly value:SyntaxError){}
    unwrap=()=>{unwraps++;return this.value;}
  }
  const reports=new Reports();
  const ctx:api.ExtCtxt={
    sess,ecfg:{features},current_expansion:cx.current_expansion,
    with_def_site_ctxt(s){return cx.with_def_site_ctxt(s);},
    new_parser_from_tts(s){return cx.new_parser_from_tts(s);},
    expr_bool(s,value){return cx.expr_bool(s,value);},
    dcx(){return reports;}
  };
  let calls=0,unwraps=0;
  const attr:api.attr={
    MetaItemOrLitParser:{parse_single(parser,p,allow){
      policy(p);
      check(allow===api.AllowExprMetavar.Yes);
      try{
        const id=parser.parse_ident();
        return new api.ParsedMeta(api.Ok(new Word(id.name,id.span)));
      }catch(e){
        if(!(e instanceof SyntaxError))throw e;
        return new api.ParsedMeta(new api.MetaError(new Diagnostic()));
      }
    }},
    AttributeParser:{parse_single_args(session,s,inner,style,path,safety,expected,desc,target,node,t,f,p,args,parse,template){
      check(session===sess&&s===inner&&s===target&&node===19&&Span.ctxt(s)===3);
      check(style===api.AttrStyle.Inner&&path.span===s&&path.segments.length===1&&path.segments[0]===api.sym.cfg);
      check(safety===null&&expected===api.AttributeSafety.Normal&&desc===api.ParsedDescription.Macro);
      check(t.tag===api.AstKind.None&&t.target===api.Target.Crate&&f===features);
      check(template===api.CFG_TEMPLATE&&template.list?.[0]==="predicate");
      policy(p);
      return parse({attr_span:s},args);
    }},
    parse_cfg_entry(ac,item){
      check(Span.ctxt(ac.attr_span)===3);
      if(!(item instanceof Word))throw Error("expected a cfg word");
      if(item.name==="invalid"){
        const failure=error("invalid attribute");
        return new api.ParsedCfg(new api.EntryError(new Previous(failure)));
      }
      return new api.ParsedCfg(api.Ok(CfgEntry.NameValue({name:item.name,value:null,span:item.span()})));
    },
    eval_config_entry(session,cfg){
      if(!(cfg instanceof CfgEntry)||cfg.data.tag!=="NameValue"||session!==sess)throw Error("invalid evaluation");
      calls++;
      const active=features.enabled(cfg.data.NameValue.name);
      return {as_bool(){return active;}};
    }
  };
  const r=expand_cfg(ctx,span,stream,attr);
  if(!("Ready" in r))throw Error("unexpected retry");
  const result=r.Ready;
  if(result instanceof api.DummyResult){
    check(Span.ctxt(result.span)===3&&errors.length===1&&calls===0&&result.guar===emitted[0]);
    return {value:"",error:errors[0],unwraps};
  }
  if(!(result instanceof api.MacEager))throw Error("missing result");
  const expr=result.make_expr();
  if(!expr||expr.kind.tag!=="Lit")throw Error("missing bool");
  check(Span.ctxt(expr.span)===3&&calls===1&&errors.length===0);
  return {value:expr.kind.lit.symbol,error:"",unwraps};
}
export function run(){
  check(expand("支援 /* 🦀 */,","支援").value==="true");
  check(expand("linux","android").value==="false");
  check(expand("","").error==="macro requires a cfg-pattern as an argument");
  check(expand("a,b","a").error==="expected 1 cfg-pattern");
  check(expand("invalid","yes").unwraps===1);
  check(expand("123","x").error==="bad pattern");
}
if(import.meta.main)run();
