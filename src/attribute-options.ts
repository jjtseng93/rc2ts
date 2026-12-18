import {groupEnd} from "./rust";
import {bind} from "./attribute-rewrite";

type OptionSlot={key:string;wrapper?:string};

export function derivedDefault(t:string[],decl:number) {
  for(let i=decl-1;i>=0 && ![";","{","}"].includes(t[i]);i--) {
    if(t[i]!=="#" || !bind(t,i,"#[derive(")) continue;
    const end=groupEnd(t,i+3);
    for(let j=i+4;j<end-1;j+=2)
      if(t[j]==="Default" && (t[j+1]==="," || t[j+1]===")")) return true;
  }
  return false;
}

// Replay the selected branches of a ParseStream keyword loop. The
// individual value parsers are checked separately by the field reader.
export function optionWrites(t:string[],structure:string[],defaults:boolean,stream:string,inputs:string[][],
                             slots:Map<string,OptionSlot>) {
  const init=bind(t,0,"let mut __obj = Self::default();",{__src:stream});
  if(!init || init.values.__obj===stream) return;
  const env=init.values;
  const head=bind(t,init.end,"while !__src.is_empty() {",env);
  const loop=head && bind(t,head.end,"let __look = __src.lookahead1();",env);
  if(head && !loop) return;
  const end=head ? groupEnd(t,head.end-1) : t.length-4;
  if(bind(t,end,"Ok(__obj)",env)?.end!==t.length) return;
  const branches=new Map<string,string[]>();
  if(loop) {
    let at=loop.end;
    while(at<end-1) {
      const cond=bind(t,at,"if __look.peek(",loop.values);
      if(!cond) return;
      const after=groupEnd(t,cond.end-1);
      if(t[after]!=="{") return;
      const key=t.slice(cond.end,after-1).join("");
      // A broader predicate (e.g. Ident) could take the input first.
      if(branches.has(key) || !key.startsWith("kw::") && key!=="LitStr" && key!=="Token![,]") return;
      at=groupEnd(t,after);
      branches.set(key,t.slice(after+1,at-1));
      if(t[at]!=="else") break;
      if(t[++at]==="{") { at=groupEnd(t,at); break; }
    }
    if(at!==end-1) return;
    const comma=branches.get("Token![,]");
    if(inputs.length>1 && (!comma || bind(comma,0,"let _ = __src.parse::<Token![,]>()?;",env)?.end!==comma.length)) return;
  }

  const written=new Set<string>();
  let cursor=init.end;
  for(const [key] of inputs) {
    const slot=slots.get(key);
    const branch=loop ? branches.get("kw::"+key) : t;
    if(!slot || !branch || written.has(slot.key)) return;
    let at=loop ? 0 : cursor;
    // Only skip guards known false on an untouched default field.
    while(branch[at]==="if") {
      const guard=bind(branch,at,"if __obj.__key.is_some() {",env) ??
        bind(branch,at,"if !__obj.__key.is_empty() {",env) ??
        bind(branch,at,"if __obj.__key {",env);
      if(!defaults || !guard || written.has(guard.values.__key)) return;
      const field=structure.findIndex((v,i)=>v===guard.values.__key && structure[i+1]===":");
      const type=branch[at+1]==="!" ? "HashSet" : branch[at+4]==="{" ? "bool" : "Option";
      if(field<0 || structure[field+2]!==type) return;
      at=groupEnd(branch,guard.end-1);
    }
    const values={...env,__key:slot.key};
    const write=slot.wrapper ? bind(branch,at,
      "let __wrapper(__value) = __src.parse()?; __obj.__key = __value;",{...values,__wrapper:slot.wrapper}) :
      bind(branch,at,"__obj.__key = Some(__src.parse()?);",values);
    if(!write || loop && write.end!==branch.length) return;
    cursor=write.end;
    written.add(slot.key);
  }
  if(loop || cursor===end) return [...written];
}
