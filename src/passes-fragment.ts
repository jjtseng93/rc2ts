import {resolve} from "node:path";
import {item,top,matchArms,parts} from "./fragment";
import {groupEnd,rustTokens} from "./rust";
import {readDirective,type Directives} from "./use";
import {modulePath} from "./modules";
import {checkSimilarity} from "./similarity";

type Tokens=string[];
function check(ok:unknown,t:Tokens):asserts ok {
  if(!ok)throw SyntaxError("不支援的 parse 階段 "+t.slice(0,30).join(" "));
}
function imports(t:Tokens) {
  const use:Directives={uses:[],modules:[]};
  for(let i=0;t[i]==="use";)i=readDirective(t,i,use);
  const wanted=new Set(["ast","StripTokens","new_parser_from_file","new_parser_from_source_str","unwrap_or_emit_fatal","Session","Input"]);
  const groups=new Map<string,string[]>();
  for(const entry of use.uses) {
    if(!wanted.delete(entry.local))continue;
    const path=entry.path.slice(),name=path.pop()!;
    const group=path.join("::"),names=groups.get(group)??[];
    names.push(name+(name===entry.local?"":" as "+entry.local));
    groups.set(group,names);
  }
  check(!wanted.size,[...wanted]);
  return [...groups].map(([group,names])=>"use "+(group?group+"::":"")+
    (names.length===1?names[0]:"{"+names.join(", ")+"}")+";");
}
function call(t:Tokens) {
  const at=top(t,"(");
  check(at>0 && at<t.length && groupEnd(t,at)===t.length,t);
  const args=parts(t.slice(at+1,-1)).map(p=>p.join("").replace(/^&(?:mut)?/,"")
    .replaceAll("::",".").replace(".clone()",""));
  return t.slice(0,at).join("").replaceAll("::",".")+"("+args.join(", ")+")";
}

export async function passesFragment(input?:string) {
  const path="rustc_interface/src/passes",file=resolve(import.meta.dir,"../compiler",path+".rs"),target=resolve(import.meta.dir,"../output",path+".partial.ts");
  const t=rustTokens(input??await Bun.file(file).text()),{head,body:b}=item(t,"fn","parse");
  const timer=top(b,"("),end=groupEnd(b,timer),semi=top(b,";",end);
  const [label,closure]=parts(b.slice(timer+1,end-1));
  check(head.join("")==="pubfnparse<'a>(sess:&'aSession)->ast::Crate" &&
    b.slice(0,timer).join("")==="letmutkrate=sess.time" && closure[0]==="||" && closure[1]==="{",head);
  check(b.slice(end,semi).join("")===".unwrap_or_else(|parse_error|{letguar:ErrorGuaranteed=parse_error.emit_err();guar.raise_fatal();})",b.slice(end));
  const match=closure.indexOf("match"),block=top(closure,"{",match),after=groupEnd(closure,block);
  check(closure.slice(2,block).join("")==="letmutparser=unwrap_or_emit_fatal(match&sess.io.input" &&
    closure.slice(after,after+2).join("")===");",closure);
  const branches=matchArms(closure.slice(block+1,after-1));
  const [disk,memory]=branches;
  check(branches.length===2 && disk.pattern.join("")==="Input::File(file)" &&
    memory.pattern.join("")==="instr@(Input::Str{input,..}|Input::DocTestStr{input,..})" &&
    disk.value[0]==="new_parser_from_file" && memory.value[1]==="new_parser_from_source_str",closure);
  const root=top(b,"{",semi),rootEnd=groupEnd(b,root),injectEnd=top(b,";",rootEnd+1);
  check(b.slice(semi+1,root).join("")==="letcrate_root=matchsess.io.input.file_name(sess)" &&
    b.slice(root+1,rootEnd-1).join("")==="FileName::Real(path)|FileName::DocTest(path,_)=>Some(path),_=>None," &&
    b[rootEnd]===";" && b.slice(injectEnd+1).join("")==="krate",b.slice(semi));
  // Select file and in-memory inputs. Parse failures already throw.
  const selected=[...head,"{",...b.slice(0,end),...b.slice(semi),"}"].join(" ")
    .replace("| Input :: DocTestStr { input , .. }","").replace("| FileName :: DocTest ( path , _ )","");
  const source=[...imports(t),selected];
  const ts=[
    'import { ast, Session, Input, StripTokens, None, new_parser_from_file, new_parser_from_source_str, unwrap_or_emit_fatal, rustc_builtin_macros } from "'+modulePath(target,resolve(import.meta.dir,"interface"))+'";',"",
    "export async function parse(sess: Session): Promise<ast.Crate> {",
    "    let krate = await sess.time("+label.join("")+", async () => {",
    "        let instr = sess.io.input;",
    "        let parser = unwrap_or_emit_fatal("+closure.slice(match+2,block).join("")+".kind === Input.File",
    "            ? await "+call(disk.value).replace(", file,",", instr.file,"),
    "            : "+call(memory.value.slice(1,-1)).replace(", input,",", instr.input,")+");",
    "        return "+call(closure.slice(after+2,-1))+";","    });",
    "    let crate_root = sess.io.input.kind === Input.File ? sess.io.input.file_name(sess) : None;",
    "    "+call(b.slice(rootEnd+1,injectEnd))+";","    return krate;","}",""].join("\n");
  const report=checkSimilarity(path+".rs 片段",source.join("\n"),ts);
  return {target,ts,report};
}
if(import.meta.main) {
  const {target,ts,report}=await passesFragment();
  console.log(report);
  await Bun.write(target,ts);
}
