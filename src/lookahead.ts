import {parts} from "./fragment";

// Use one closure factory for the supported token tests. A single native
// callback target preserves the type returned by Parser.look_ahead.
export function lookPredicate(t:string[]) {
  if(t[0]!=="|") return;
  const end=t.indexOf("|",1);
  if(end<2 || (end!==2 && t.slice(2,end).join("")!==":&Token")) return;
  const arg=t[1],body=t[end+1]==="{"?t.slice(end+2,-1):t.slice(end+1);
  if(body.join("")===arg+".is_lifetime()") return 'looks("is_lifetime")';
  let options:string[][];
  if(body.slice(0,7).join("")==="matches!("+arg+".kind," && body.at(-1)===")")
    options=parts(body.slice(7,-1),"|");
  else if(body.slice(0,4).join("")===arg+".kind==") options=[body.slice(4)];
  else return;
  if(!options.length || !options.every(p=>p.length===3 && p[0]==="token" && p[1]==="::"))
    throw SyntaxError("不支援的前瞻條件 "+body.join(" "));
  return "looks("+options.map(p=>"K."+p[2]).join(", ")+")";
}
