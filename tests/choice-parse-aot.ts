import {Branch} from "./parser-branches-aot";
import {ParseSess} from "../src/parse-compat";
import {source_str_to_stream} from "../output/rustc_parse/src/lib.partial";
import {Session,CompilerInput} from "../src/interface";
import {TokenKind} from "../output/rustc_ast/src/token.partial";
import {parse_cfg_select,CfgSelectPredicate} from "../output/rustc_attr_parsing/src/attributes/cfg_select";
import * as api from "../output/rustc_attr_parsing/src/attributes/cfg_select.api";
import {ThinVec} from "../output/rustc_ast/src/attr/data_structures.api";

function check(x:boolean){if(!x)throw Error("invalid branch")}
class Report implements api.BufferLint{
 labels:string[]=[]
 dyn_buffer_lint(lint:typeof api.UNREACHABLE_CFG_SELECT_PREDICATES,span:api.Span,node:number,callback:api.Callback){
   check(lint===api.UNREACHABLE_CFG_SELECT_PREDICATES&&node===29)
   const rendered=callback({diag(level:number,message:string,labels:api.Label[]){
      check(level===4&&message==="unreachable configuration predicate"&&labels[0].span===span)
      return labels.length+":"+span.lo
   }},4)
   this.labels.push(rendered)
 }
}
class Word{
 constructor(readonly name:string,readonly source:api.Span){}
 span(){return this.source}
}
class Failure{
 constructor(private error:SyntaxError){}
 unwrap(){return this.error}
 emit_err(){return this}
}
class Parser extends Branch{
 readonly lint_session=new Report()
 recover_from_outer_attributes(target:string){
    check(target==="`cfg_select` branches")
    if(this.token.kind===TokenKind.Pound)throw SyntaxError("unexpected attribute")
 }
 emit_err(error:SyntaxError){return new Failure(error)}
 readonly attr:api.AttributeService={
   MetaItemOrLitParser:{parse_single(p,emit,allow){
     check(emit.recovery===api.Recovery.Allowed&&allow===api.AllowExprMetavar.Yes)
     try {
       const id=p.parse_ident()
       return new api.ParsedMeta(new Word(id.name,id.span),null)
     }catch(e){
       if(!(e instanceof SyntaxError))throw e
       return new api.ParsedMeta(null,new Failure(e))
     }
   }},
   AttributeParser:{parse_single_args(sess,span,inner,style,path,safety,expected,desc,target,id,ast,features,emit,meta,parse,template){
     check(span===inner&&span===target&&id===29&&path.span===span&&path.segments[0]==="cfg_select")
     check(safety===null&&style===api.AttrStyle.Inner&&expected===api.AttributeSafety.Normal)
     check(desc===api.ParsedDescription.Macro&&ast.target===api.Target.Crate&&features===null)
     check(emit.recovery===api.Recovery.Allowed&&template.docs===null&&!template.word&&template.one_of.length===0)
     return parse({attr_span:span},meta)
   }},
   parse_cfg_entry(cx,meta){
     if(!(meta instanceof Word))throw Error("word")
     const span=cx.attr_span
     if(meta.name==="invalid")return api.Err(new Failure(SyntaxError("predicate")))
     if(meta.name==="yes"||meta.name==="no")return api.ValueCfg(api.CfgEntry.Bool(meta.name==="yes",span))
     const item=api.CfgEntry.NameValue({name:meta.name==="neg"?"x":meta.name,value:null,span})
     return api.ValueCfg(meta.name==="neg"?api.CfgEntry.Not(item,span):item)
   }
 }
}
function parse(text:string){
 const sess=new Session({input:CompilerInput.Str("test",text)})
 const s=new ParseSess(sess.files)
 const parser=Parser.new(s,source_str_to_stream(s,"test",text,null),null)
 const value=parse_cfg_select(parser,sess,null,29)
 return {value,s:parser.lint_session}
}

function evalBranch(cfg:api.CfgEntry):api.EvalConfigResult{
 const v=cfg.data
 if(v.tag===api.Tags.NameValue&&v.NameValue.name==="中文")return api.Evaluation.yes()
 return api.Evaluation.no(api.CfgEntry.Bool(false,cfg.span()))
}
function run(text:string){
 const {value,s}=parse(text)
 if("Err" in value)throw value.Err.unwrap()
 const selected=value.Ok.pop_first_match(evalBranch)
 const tags:string[]=[]
 for(const branch of value.Ok.into_iter_tts())tags.push(branch.cfg.data.tag+"("+branch.tts.len()+")")
 console.log(s.labels.join(","),selected?.tts.len(),tags.join(" "))
}
run("x => 1, 中文 => f(2), _ => {3}, z => 4, _ => 5")
run("x => 1, x => 2, neg => 3, _ => 4")
run("neg => 1, x => 2, no => 3")
run("no => 1, yes => 2, x => 3")
for(const text of ["z 1","x => 1 +","invalid => 2","1 => f","#[x] y=>2"]){
 const {value}=parse(text)
 check("Err" in value&&value.Err.unwrap() instanceof SyntaxError)
}
const v={lo:2,hi:3};
const a=api.CfgEntry.All(ThinVec.collect([api.CfgEntry.Not(api.CfgEntry.Bool(true,v),v)]),v)
const b=CfgSelectPredicate.clone(CfgSelectPredicate.Cfg(a)).cfg_entry!
b.lower_spans(s=>({lo:s.lo+1,hi:s.hi+1}))
const x=a.data.All!.as_slice()[0].data.Not!
const y=b.data.All!.as_slice()[0].data.Not!
console.log(a.span().lo,b.span().lo,x.span().lo,y.span().lo)
check(x!==y&&a!==b)
