import {groupEnd} from "./rust";

// A lifetime-only alias can specialize a generic wrapper with another
// type using the same region. Resolve both paths in the alias's module.
export function regionAlias(tokens:string[],open:number) {
  if (tokens[open]!=="=") return;
  const region=tokens[open-2];
  let i=open+1;
  function path() {
    const parts=[tokens[i++]];
    while (tokens[i]==="::") { i++; parts.push(tokens[i++]); }
    return parts;
  }
  const wrapper=path();
  if (tokens.slice(i,i+4).join(" ")!=="< ' "+region+" ,") return;
  i+=4;
  const argument=path();
  if (tokens.slice(i,i+6).join(" ")==="< ' "+region+" > > ;") return {wrapper,argument};
}

// Record a borrowed target only when the impl covers every parameter
// and returns a direct borrow. Tuple projections stay inside the wrapper.
export function borrowedTarget(tokens:string[],start:number,end:number) {
  if (tokens[start+1]!=="<" || tokens[start+2]!=="'" || tokens[start+4]!=="," ||
      tokens.slice(start+6,start+9).join(" ")!=="> Deref for") return;
  const name=tokens[start+9],region=tokens[start+3],args=tokens.slice(start+1,start+7).join(" ");
  if (tokens.slice(start+10,start+16).join(" ")!==args || tokens[start+16]!=="{") return;
  const body=tokens.slice(start+17,end-1).join(" ");
  const m=/^type Target = (& ' (\w+) (\w+) < (\w+(?: , \w+)*) >) ; fn deref \( & self \) -> & ?(?:Self :: Target|\1) \{ & self (?:\. \w+ )+\}$/.exec(body);
  if (m && m[2]===region) return {name,args,target:m[3],params:m[4].split(" , ")};
}

// Require the same bounds on the inherent impl as on the struct. A
// specialized impl cannot promise a method for every instantiation.
export function genericHeader(tokens:string[],start:number) {
  if (tokens[start]!=="<") return;
  let i=start+1;
  while (i<tokens.length && /^(?:\w+|'|:|,)$/.test(tokens[i])) i++;
  if (tokens[i]===">") return {args:tokens.slice(start,i+1).join(" "),next:i+1};
}

export function inherentPredicates(tokens:string[],start:number,end:number) {
  const head=genericHeader(tokens,start+1);
  if (!head || tokens[head.next+1]!=="<") return;
  const receiver=genericHeader(tokens,head.next+1);
  if (!receiver || tokens[receiver.next]!=="{" || head.args.replace(/ : \w+/g,"")!==receiver.args) return;
  const names:string[]=[],methods:string[]=[];
  for (let i=receiver.next+1;i<end-1;i++) {
    if (["(","[","{"].includes(tokens[i])) { i=groupEnd(tokens,i)-1; continue; }
    if (tokens[i]==="fn") methods.push(tokens[i+1]);
    if (tokens[i]==="pub" && tokens[i+1]==="fn" &&
        tokens.slice(i+3,i+10).join(" ")==="( & self ) -> bool {") names.push(tokens[i+2]);
  }
  if (methods.length) return {name:tokens[head.next],args:head.args,names,methods};
}
