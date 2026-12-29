import {print,type Captures} from "./choice-head";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";
import {readDirective,visibility,type Directives} from "./use";

// Match comments with their next source anchor. Expand captures in template
// text only: user strings and comments can contain their own @ signs.
export function visitorSource<T extends {a:Captures}>(tokens:Row,grammar:(items:Row)=>T,publicImports:boolean|"restricted"=false){
  const row:Row=[],comments:{at:number;text:string}[]=[],d:Directives={uses:[],modules:[]};
  for(const t of tokens){
    if(t.startsWith("//"))comments.push({at:row.length,text:t});
    else row.push(t);
  }
  let pos=0;
  while(row[pos]==="use"||publicImports&&row[pos]==="pub"&&row[publicImports==="restricted"?visibility(row,pos).end:pos+1]==="use"){
    const end=readDirective(row,pos,d);
    need(end>pos,"invalid visitor use");pos=end;
  }
  const result=grammar(row.slice(pos)),a=result.a;
  let cursor=0;
  const notes=(level:number,...ts:string[])=>{
    const at=ts.length?row.findIndex((_,i)=>i>=cursor&&ts.every((x,j)=>row[i+j]===(a[x]?.[0]??x))):row.length;
    need(at>=0,"visitor comment anchor "+ts.join(" "));
    cursor=at+1;
    let out="";
    while(comments.length&&comments[0].at<=at)out+=" ".repeat(level)+comments.shift()!.text+"\n";
    return out;
  };
  const emit=(code:TemplateStringsArray,...args:string[])=>code.map((part,i)=>print(a,part)+(args[i]??"")).join("");
  return {...result,d,notes,emit};
}
