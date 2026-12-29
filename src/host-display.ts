// Synchronous, short-circuiting Display of string fields. The source
// checker limits arguments to plain captures and literal escapes.
import {type fmt,Ok} from "./compat";
export {type fmt,Some,None,Ok,type str,type bool} from "./compat";
export {Cell} from "./lint-runtime";
export {thread_local} from "./flow";

export function withGuard<M,G,T>(guard:{with(mode:M):G;drop(prev:G):void},mode:M,evalExpr:()=>T){
  const prev=guard.with(mode);
  try{return evalExpr()}finally{guard.drop(prev)}
}

export function write(f:fmt.Write,pattern:string,a="",b="",c=""):fmt.Result{
  let text="",arg=0;
  for(let i=0;i<pattern.length;i++){
    const ch=pattern[i];
    if(ch!=="{"&&ch!=="}"){text+=ch;continue;}
    if(pattern[i+1]===ch){text+=ch;i++;continue;}
    if(ch!== "{"||arg===3)throw Error("unexpected Display argument");
    if(text.length){
      const r=f.write_str(text);
      if(!r.ok)return r;
      text="";
    }
    i=pattern.indexOf("}",i+1);
    if(i<0)throw Error("unclosed Display argument");
    const r=f.write_str(arg===0?a:arg===1?b:c);
    if(!r.ok)return r;
    arg++;
  }
  return text.length?f.write_str(text):Ok(undefined);
}

export function format(pattern:string,a:string,b:string){
  const open=pattern.indexOf("{"),close=pattern.indexOf("}",open+1);
  if(open<0||close<0)throw Error("missing Display argument");
  const rest=pattern.slice(close+1),next=rest.indexOf("{");
  return pattern.slice(0,open)+a+(next<0?rest:rest.slice(0,next)+b+rest.slice(rest.indexOf("}",next+1)+1));
}
export function bug(pattern:string,value:{to_string():string}):never{
  throw Error(format(pattern,value.to_string(),""));
}
