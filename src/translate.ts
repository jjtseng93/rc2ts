import {lowerAggregates} from "./aggregate";
import { resolve } from "node:path";
import type { ResolveUse } from "./use";
import { modulePath } from "./modules";
import { hostCfg, importHeader, rustTokens } from "./rust";
import { translateItems } from "./items";

// Keep comments before the top-level declaration they interrupt, so that
// "pub // ... \n const" still has adjacent pub and const tokens. Nested groups
// have their own comment handling, e.g. parameters and match alternatives.
function itemComments(tokens:string[]) {
  if(!tokens.some(t=>t.startsWith("//")))return tokens;
  const out:string[]=[],head:string[]=[];
  let depth=0,signature=false;
  for(const token of tokens){
    if(token.startsWith("//")){
      // A signature can have comments between any two tokens, including
      // the '&' and 'str' of a borrowed parameter. Keep leading API docs.
      if(signature)continue;
      // Rust ends a line comment at LF. JS has three more line terminators.
      out.push(token.replace(/\r$/,"").replace(/[\r\u2028\u2029]/g,"$&//"));
      continue;
    }
    if(!depth && token==="fn")signature=true;
    if(!depth && (token==="{" || token===";"))signature=false;
    const open=token==="(" || token==="{" || token==="[";
    if(depth || open || token===";"){
      for(const part of head)out.push(part);
      head.length=0;
      out.push(token);
      if(open)depth++;
      else if(token===")" || token==="}" || token==="]")depth--;
    }else{
      head.push(token);
    }
  }
  return out.concat(head);
}

// A free function, including an entry point, is an ordinary Rust item.
export function translate(source: string, target = "main.ts", resolveUse?: ResolveUse, declarations?: ReadonlySet<string>): string {
  if(source.includes("main")&&rustTokens(source).some((t,i,a)=>t==="main"&&a[i-1]==="fn"))source=lowerAggregates(source);
  const offsets:number[]=[];
  const tokens=rustTokens(source,"docs",offsets);
  const incomplete=tokens.indexOf('"');
  if(incomplete!==-1)throw new SyntaxError("第 "+source.slice(0,offsets[incomplete]).split("\n").length+" 行：預期字串常值");
  // Bare functions have always treated even documentation as trivia.
  // Keep documentation for module declarations and public APIs.
  const first=tokens.find(t=>!t.startsWith("//"));
  // Documentation-only modules have no executable item. Keep the original
  // Rust snippets inert even if they contain nested comments or fn main().
  if(first===undefined && tokens.length)return itemComments(tokens).join("\n")+"\n";
  const items=first==="fn" ? tokens.filter(t=>!t.startsWith("//")) : itemComments(tokens);
  const body=first==="#" ? importHeader(items,resolveUse?.cfg ?? hostCfg()) : items;
  let start=0,comments="";
  if(body!==items){
    // Import lowering consumes trivia before use statements.
    while(body[start]?.startsWith("//"))comments+=body[start++]+"\n";
  }
  const path=modulePath(target,resolve(import.meta.dir,"compat"));
  return comments+translateItems(source,path,resolveUse,start ? body.slice(start) : body,declarations);
}
