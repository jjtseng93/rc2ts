import {groupEnd,identifierToken,rustTokens} from "./rust";

// Match an expression structurally, binding local identifiers consistently.
// A change to a method, operator or value must invalidate the proof.
const templates=new Map<string,string[]>();
export function bind(t:string[],at:number,syntax:string,env:Record<string,string>={}) {
  if(at<0) return;
  const values={...env};
  const pattern=templates.get(syntax) ?? rustTokens(syntax);
  templates.set(syntax,pattern);
  for(const token of pattern) {
    const actual=t[at++];
    if(!token.startsWith("__")) {
      if(token!==actual) return;
    } else {
      if(!identifierToken(actual) || values[token] && values[token]!==actual) return;
      values[token]=actual;
    }
  }
  return {values,end:at};
}

// For a known None input, only the else arm can supply a mapping.
// Accept just a pair whose two identifiers come from the same input.
export function identityPairs(t:string[],before:number,list:string,none:Set<string>) {
  const start=t.findLastIndex((s,i)=>i<before && s==="let" && t[i+1]===list);
  if(start<0) return false;
  const end=t.indexOf(";",start);
  if(end<0 || end>before) return false;
  if(t.slice(end+1,before).some((v,i)=>v===list && (t[end+i]==="mut" || t[end+i+2]==="="))) return false;
  const map=t.findLastIndex((s,i)=>i<end && i>start && s==="map" && t[i-1]===".");
  const head=bind(t,map,"map(|(__id, __info)| {");
  if(!head) return false;
  let at=head.end;
  if(t[at]==="if") {
    if(!none.has(t[at+1]) || !bind(t,at,"if __opt.is_some() && __id == ",head.values) ||
       !t[at+9]?.startsWith('"') || t[at+10]!=="{") return false;
    at=groupEnd(t,at+10);
    if(!bind(t,at,"else {")) return false;
    at+=2;
  }
  const pair=bind(t,at,"(__id.clone(), (__id, __info))",head.values);
  if(!pair) return false;
  const tail=bind(t,pair.end,at===head.end ? "}).collect();" : "} }).collect();");
  return tail?.end===end+1;
}

// For a zero-argument path call there are no syn::Type nodes. Restrict
// the identifier hook to copying the paired spelling, and reject other
// hooks that could replace the path or the expression itself.
function identityVisitor(module:string[],name:string,member:string) {
  const start=module.findIndex((s,i)=>s==="impl" && module[i+1]==="VisitMut" && module[i+2]==="for" && module[i+3]===name);
  if(start<0) return false;
  const open=module.indexOf("{",start+4);
  if(open<0) return false;
  const end=groupEnd(module,open)-1;
  let checked=false;
  for(let i=open+1;i<end;) {
    if(module[i]!=="fn") return false;
    const method=module[i+1],body=module.indexOf("{",i+2);
    if(body<0 || body>=end) return false;
    const after=groupEnd(module,body);
    if(method==="visit_ident_mut") {
      const sig=bind(module,i,"fn visit_ident_mut(&mut self, __id: &mut Ident) {");
      if(!sig || checked) return false;
      const action=bind(module,sig.end,`
        for (__old, __new) in &self.__member {
          if __id.to_string() == __old.to_string() { *__id = __new.clone(); }
        }
      `,{...sig.values,__member:member});
      if(action?.end!==after-1) return false;
      checked=true;
    } else if(method!=="visit_type_mut") return false;
    i=after;
  }
  return checked;
}

function visitorBlock(t:string[],open:number,module:string[],none:Set<string>,items:string,slot:string) {
  const init=bind(t,open+1,"let mut __visitor = __type {");
  if(!init) return;
  const names=bind(t,init.end,`
    __member: __list.into_iter().map(|(__a, (__b, _))| (__a, __b)).collect(),
    __types: Vec::new(),
  };`,init.values);
  if(!names || !identityPairs(t,open,names.values.__list,none)) return;
  let i=names.end;
  if(t[i]==="if") {
    const guard=bind(t,i,"if let Some(__value) = __option {");
    if(!guard || !none.has(guard.values.__option)) return;
    i=groupEnd(t,guard.end-1);
  }
  const loop=bind(t,i,`
    for __expr in __items.iter_mut().filter_map(|__f| __f.__slot.as_mut()) {
      syn::visit_mut::visit_expr_mut(&mut __visitor, __expr);
    }
  `,{...names.values,__items:items,__slot:slot});
  if(loop?.end!==groupEnd(t,open)-1 || !identityVisitor(module,names.values.__type,names.values.__member)) return;
  return names.values.__type;
}

export function fieldWrites(t:string[],before:number,arg:string,key:string,slot:string,module:string[],none:Set<string>) {
  const visitors:string[]=[];
  for(let i=0;i<before;i++) {
    if(t[i]!==arg) continue;
    if(t[i-1]==="mut" || t[i+1]==="=" || t[i-1]==="let") return;
    if(t[i+1]!=="." || t[i+2]!==key) continue;
    if(t[i-1]==="&" && t[i+3]===";") continue;
    if(bind(t,i-8,"if let Some(ref __fields) = __arg.__key {",{__arg:arg,__key:key})) continue;
    const guard=bind(t,i-12,"if let Some(__list(ref mut __items)) = __arg.__key {",{__arg:arg,__key:key});
    if(!guard) return;
    const visitor=visitorBlock(t,guard.end-1,module,none,guard.values.__items,slot);
    if(!visitor) return;
    visitors.push(visitor);
  }
  return visitors;
}
