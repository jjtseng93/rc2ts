import {groupEnd,identifierToken} from "./rust";
import {turbofish} from "./associated-functions";

// A field in a parenthesized attribute argument, e.g. metadata(key = %T::get()).
// Retain token boundaries so a string, nested call or another field cannot
// accidentally supply the selected path.
export function attributeField(t:string[],open:number,at:number,call:number) {
  const last=groupEnd(t,open)-1;
  for(let i=open+1;i<at;) {
    if(identifierToken(t[i]) && t[i+1]==="(" && (i===open+1 || t[i-1]===",")) {
      const end=groupEnd(t,i+1)-1;
      if(at<end) {
        const sigil=["%","?"].includes(t[at-1]) ? t[at-1] : "";
        const key=at-(sigil ? 3 : 2);
        const after=groupEnd(t,call);
        if(key<=i+1 || !identifierToken(t[key]) || t[key+1]!=="=" ||
            key!==i+2 && t[key-1]!=="," || after>end || after!==end && t[after]!=="," ||
            end+1!==last && t[end+1]!==",") return;
        // The selected expression has to be a direct field value.
        for(let j=i+2;j<key;j++) if(opener(t[j])) {
          j=groupEnd(t,j)-1;
          if(j>=key) return;
        }
        return {group:t[i],key:t[key],sigil,expression:t.slice(at,after)};
      }
    }
    i=opener(t[i]) ? groupEnd(t,i) : i+1;
  }
}

const opener=(t:string)=>["(","[","{"].includes(t);
type Field=NonNullable<ReturnType<typeof attributeField>>;
type Module={file:string;tokens:string[];typeOwner:(path:string[])=>string|undefined};
type Load=(path:string[])=>Module|undefined;

function matches(t:string[],at:number,...parts:string[]) {
  return parts.every((p,i)=>p===t[at+i]);
}

function implementation(t:string[],trait:string,type:string) {
  for(let i=0;i<t.length;i++) {
    if(opener(t[i])) { i=groupEnd(t,i)-1; continue; }
    if(matches(t,i,"impl",trait,"for",type,"{")) return t.slice(i+5,groupEnd(t,i+4)-1);
  }
  return [];
}

// Require both the syn parse and the ToTokens paths. This is evidence of
// forwarding, not an interpreter for arbitrary Rust control flow.
function fieldList(t:string[],type:string,field:Field) {
  const decl=t.findIndex((_,i)=>matches(t,i,"struct",type,"{"));
  if(decl<0) return;
  const structure=t.slice(decl+3,groupEnd(t,decl+2)-1);
  const key=structure.findIndex((_,i)=>matches(structure,i,field.group,":","Option","<"));
  if(key<0 || structure[key+5]!==">") return;
  const list=structure[key+4];
  const options=functionParts(implementation(t,"Parse",type),"parse");
  if(!options?.params[0]) return;
  const parse=options.body;
  if(!parse.some((_,i)=>matches(parse,i,".",field.group,"=","Some","(",options.params[0][0],".","parse","(",")","?",")"))) return;
  const items=implementation(t,"Parse",list);
  if(!items.some((_,i)=>matches(items,i,"parse","::","<","kw","::",field.group,">"))) return;
  const at=items.indexOf("parse_terminated");
  if(at<0 || items[at+1]!=="(" || !matches(items,at+3,"::","parse",",","Token","!","[",",","]")) return;
  const entry=items[at+2];
  if(!t.some((_,i)=>matches(t,i,"Punctuated","<",entry,",","Token","!","[",",","]",">"))) return;
  const render=implementation(t,"ToTokens",list);
  if(!render.some((_,i)=>matches(render,i,"self",".","0",".","to_tokens","("))) return;
  const method=functionParts(implementation(t,"Parse",entry),"parse");
  if(!method?.params[0]) return;
  const parser=method.body,stream=method.params[0][0],emit=implementation(t,"ToTokens",entry);
  const record=t.findIndex((_,i)=>matches(t,i,"struct",entry,"{"));
  if(record<0) return;
  const fields=t.slice(record+3,groupEnd(t,record+2)-1);
  const value=fields.findIndex((_,i)=>matches(fields,i,":","Option","<","Expr",">"));
  if(value<1) return;
  const slot=fields[value-1];
  const branch=parser.findIndex((_,i)=>matches(parser,i,"let",slot,"=","if",stream,".","peek","(","Token","!","[","=","]",")","{"));
  if(branch<0) return;
  const read=parser.slice(branch+15,groupEnd(parser,branch+14)-1);
  if(!read.some((_,i)=>matches(read,i,"Some","(",stream,".","parse","(",")","?",")"))) return;
  if(field.sigil && !read.some((_,i)=>matches(read,i,"parse","::","<","Token","!","[",field.sigil,"]",">"))) return;
  const some=emit.findIndex((_,i)=>matches(emit,i,"if","let","Some","(","ref") &&
    matches(emit,i+6,")","=","self",".",slot,"{"));
  if(some<0) return;
  const block=emit.slice(some+12,groupEnd(emit,some+11)-1);
  if(!block.some((_,i)=>matches(block,i,".","extend","(","quote","!","{","#") &&
      identifierToken(block[i+7]) && matches(block,i+8,"=","#") &&
      identifierToken(block[i+10]) && matches(block,i+11,"#",emit[some+5],"}",")"))) return;
  return {list,entry,slot};
}

function args(t:string[],open:number) {
  const parts:string[][]=[];
  const end=groupEnd(t,open)-1;
  let start=open+1;
  for(let i=start;i<=end;i++) {
    if(opener(t[i])) { i=groupEnd(t,i)-1; continue; }
    if(t[i]==="<") {
      const parsed=turbofish(t,i);
      if(parsed) { i=parsed.next-1; continue; }
    }
    if(i===end || t[i]===",") {
      if(i>start) parts.push(t.slice(start,i));
      start=i+1;
    }
  }
  return parts;
}

function functionParts(t:string[],name:string) {
  for(let i=0;i<t.length;i++) {
    if(opener(t[i])) { i=groupEnd(t,i)-1; continue; }
    if(!matches(t,i,"fn",name)) continue;
    const open=t[i+2]==="<" ? turbofish(t,i+2)?.next : i+2;
    if(!open || t[open]!=="(") return;
    const body=t.indexOf("{",groupEnd(t,open));
    if(body<0) return;
    return {params:args(t,open),body:t.slice(body+1,groupEnd(t,body)-1)};
  }
}

function destination(t:string[],arg:string,key:string) {
  for(let i=0;i<t.length;i++) {
    if(t[i]!=="let" || !matches(t,i+2,"=","&",arg,".",key,";","quote","!","(","::")) continue;
    const path:string[]=[""];
    let j=i+12;
    while(identifierToken(t[j])) {
      path.push(t[j++]);
      if(t[j]!=="::") break;
      j++;
    }
    if(!matches(t,j,"!","(")) continue;
    const end=groupEnd(t,j+1);
    if(end===groupEnd(t,i+10)-1 && matches(t,end-3,"#",t[i+1],")")) return path;
  }
}

// Follow a parsed options argument through named functions, matching the
// position and type at each hop. Only local modules are opened by the caller.
export function attributeFieldRoute(load:Load,fn:string,field:Field) {
  const root=load([]);
  const input=root && functionParts(root.tokens,fn);
  if(!input) return;
  const t=input.body;
  const at=t.findIndex((_,i)=>matches(t,i,"parse_macro_input","!","(",input.params[0]?.[0],"as"));
  if(at<0 || t[at+6]!=="::" || t[at+8]!==")") return;
  const parser=load([t[at+5]]),type=t[at+7];
  if(!parser) return;
  const schema=fieldList(parser.tokens,type,field);
  if(!schema) return;
  const start=t[at-1]==="::" ? at-2 : at;
  if(t[start-1]!=="=" || t[start-3]!=="let") return;
  const work=[{module:[] as string[],body:t.slice(at+9),arg:t[start-2],chain:[fn]}];
  const seen=new Set<string>();
  for(const step of work) {
    const {module,body,arg,chain}=step;
    const path=destination(body,arg,field.group);
    if(path) return {...schema,parser:parser.file,emitter:load(module)!.file,chain,path};
    for(let i=0;i<body.length;i++) {
      if(!identifierToken(body[i]) || body[i+1]!=="(" || body[i-1]==="." || body[i-1]==="!") continue;
      const actual=args(body,i+1);
      const index=actual.findIndex(p=>p[0]===arg && (p.length===1 || p.length===5 && matches(p,1,".","clone","(",")")));
      if(index<0) continue;
      const sub=body[i-1]==="::" ? [...module,body[i-2]] : module;
      if(sub.some(n=>!identifierToken(n))) continue;
      const id=[...sub,body[i],index].join("::");
      if(seen.has(id)) continue;
      seen.add(id);
      const source=load(sub);
      const next=source && functionParts(source.tokens,body[i]);
      const param=next?.params[index];
      if(!source || !next || !param || param.at(-1)!==type || !param.includes(":")) continue;
      const declared=param.slice(param.indexOf(":")+1);
      if(!declared.every((p,k)=>k%2 ? p==="::" : identifierToken(p)) ||
          source.typeOwner(declared.filter(p=>p!=="::"))!==parser.file) continue;
      work.push({module:sub,body:next.body,arg:param[param.indexOf(":")-1],chain:[...chain,body[i]]});
    }
  }
}
