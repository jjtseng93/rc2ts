import {identifierToken} from "./rust";

// The renderer compares the skip list with parameter identifiers. Parse
// the complete named-parameter signature before trusting that comparison.
// A custom pattern, ABI, or unsupported type leaves the route symbolic.
const reserved=new Set(("as async await break const continue crate dyn else enum extern false fn for if impl in "+
  "let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while _ "+
  "abstract become box do final macro override priv try typeof unsized virtual yield").split(" "));

export function attributeSignature(t:string[]) {
  let i=0;
  function take(token:string) {
    if(t[i]!==token) return false;
    i++;
    return true;
  }
  function ident() {
    if(!identifierToken(t[i]) || reserved.has(t[i])) return false;
    i++;
    return true;
  }
  function lifetime() {
    return take("'") && (take("static") || take("_") || ident());
  }
  function list(close:string,read:()=>boolean,empty=false):boolean {
    if(empty && take(close)) return true;
    do {
      if(!read()) return false;
      if(take(close)) return true;
      if(!take(",")) return false;
    } while(!take(close));
    return true;
  }
  function path():boolean {
    take("::");
    do {
      if(!take("Self") && !take("self") && !take("crate") && !take("super") && !ident()) return false;
      if(take("<") && !list(">",()=>t[i]==="'" ? lifetime() : type())) return false;
    } while(take("::"));
    return true;
  }
  function bounds():boolean {
    do {
      if(t[i]==="'") {
        if(!lifetime()) return false;
      } else {
        take("?");
        if(!path()) return false;
      }
    } while(take("+"));
    return true;
  }
  function type():boolean {
    if(take("&")) {
      if(t[i]==="'" && !lifetime()) return false;
      take("mut");
      return type();
    }
    if(take("[")) return type() && take("]");
    if(take("(")) return list(")",type,true);
    if(take("dyn") || take("impl")) return bounds();
    return take("!") || path();
  }
  const parameters:string[]=[];
  function parameter() {
    const name=t[i];
    if(!ident() || parameters.includes(name) || !take(":") || !type()) return false;
    parameters.push(name);
    return true;
  }
  function generic() {
    if(t[i]==="'") return lifetime();
    return ident() && (!take(":") || bounds());
  }
  if(!take("fn") || !ident() || take("<") && !list(">",generic)) return;
  if(!take("(") || !list(")",parameter,true)) return;
  if(take("->") && !type()) return;
  if(take("where")) {
    do {
      if(!type() || !take(":") || !bounds()) return;
    } while(take(",") && i<t.length);
  }
  if(i===t.length) return parameters;
}
