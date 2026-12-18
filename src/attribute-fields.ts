import {groupEnd,identifierToken} from "./rust";
import {quoteOutput,callOutput} from "./attribute-output";
import {derivedDefault,optionWrites} from "./attribute-options";
import {attributeSignature} from "./attribute-signature";
import {checkedExits,syncFlag} from "./attribute-exits";
import {fieldWrites} from "./attribute-rewrite";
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
        return {arguments:args(t,open),group:t[i],key:t[key],sigil,expression:t.slice(at,after)};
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

// Read the tokens emitted for a concrete enum variant. Restrict this to
// a literal quote in the matching arm, with no additional interpolation.
function enumQuote(t:string[],type:string,variant:string) {
  const emit=implementation(t,"ToTokens",type);
  const arms=emit.findIndex((_,i)=>matches(emit,i,"match","self","{"));
  if(arms<0) return;
  for(let i=arms+3;i<groupEnd(emit,arms+2)-1;) {
    if(!matches(emit,i,type,"::") || !matches(emit,i+3,"=>")) return;
    if(emit[i+2]===variant) {
      if(!matches(emit,i+5,".","extend","(","quote","!") || !opener(emit[i+10])) return;
      const end=groupEnd(emit,i+10);
      const tokens=emit.slice(i+11,end-1);
      if(emit[end]!==")" || tokens.includes("#")) return;
      return tokens;
    }
    while(i<emit.length && emit[i]!==",") i=opener(emit[i]) ? groupEnd(emit,i) : i+1;
    i++;
  }
}

// Verify the key and mode references in the emitted assignment. The
// formatter can change the original sigil, so read its ToTokens arm.
function fieldAssignment(t:string[],field:Field,fields:string[],parser:string[],stream:string,read:string[],block:string[],quote:number,slot:string) {
  if(!field.sigil) return;
  function reference(name:string) {
    const at=block.findIndex((_,i)=>matches(block,i,"let",name,"=","&","self","."));
    if(at<0 || at>=quote || block[at+7]!==";") return;
    const member=block[at+6];
    const decl=fields.findIndex((_,i)=>matches(fields,i,member,":"));
    if(decl>=0) return {member,type:fields[decl+2]};
  }
  const key=reference(block[quote+7]),mode=reference(block[quote+10]);
  if(!key || !mode || !parser.some((_,i)=>matches(parser,i,"Ok","(","Self","{",key.member,",",slot,",",mode.member,"}",")"))) return;
  const name=parser.findIndex((_,i)=>matches(parser,i,"let",key.member,"=","if"));
  if(name<0) return;
  const punct=parser.findIndex((_,i)=>i>name && matches(parser,i,key.type,"::") &&
    matches(parser,i+3,"(","Punctuated","::","parse_separated_nonempty_with","(",stream,",","Ident","::","parse_any"));
  if(punct<0) return;
  const keyEmit=implementation(t,"ToTokens",key.type);
  if(!keyEmit.some((_,i)=>matches(keyEmit,i,key.type,"::",parser[punct+2],"(") &&
      matches(keyEmit,i+5,")","=>",keyEmit[i+4],".","to_tokens","("))) return;
  const branch=read.findIndex((_,i)=>matches(read,i,stream,".","peek","(","Token","!","[",field.sigil,"]",")","{"));
  if(branch<0) return;
  const body=read.slice(branch+11,groupEnd(read,branch+10)-1);
  const set=body.findIndex((_,i)=>matches(body,i,mode.member,"=",mode.type,"::"));
  if(set<0 || body[set+5]!==";" || !body.some((_,i)=>matches(body,i,"parse","::","<","Token","!","[",field.sigil,"]",">"))) return;
  const emitted=enumQuote(t,mode.type,body[set+4]);
  if(emitted) return [field.key,"=",...emitted,...field.expression];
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
  const quote=block.findIndex((_,i)=>matches(block,i,".","extend","(","quote","!","{","#") &&
      identifierToken(block[i+7]) && matches(block,i+8,"=","#") &&
      identifierToken(block[i+10]) && matches(block,i+11,"#",emit[some+5],"}",")"));
  if(quote<0) return;
  const assignment=fieldAssignment(t,field,fields,parser,stream,read,block,quote,slot);
  return {schema:{list,entry,slot,assignment},parse,structure,defaults:derivedDefault(t,decl),stream:options.params[0][0]};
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
      if(i>start || i<end) parts.push(t.slice(start,i));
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

// Match only the shape of quote!(...!(key: #expr, #(other: #optional,)*
// #expr, #(#more,)* #fields)). Keep interpolations symbolic. In particular,
// do not run the token matcher on fabricated values for unknown expressions.
type Shape={prefix:{label?:string;expression:string}[];options:{key:string;present:boolean}[];tail:string;repeated?:string};

type Options=NonNullable<ReturnType<typeof fieldList>>;

function quoteShape(body:string[],arg:string,open:number,options:Options,field:Field):Shape|undefined {
  const end=groupEnd(body,open)-3;
  const shape:Shape={prefix:[],options:[],tail:body[end+1]};
  const {parse:t,structure}=options;
  const init=t.findIndex((_,i)=>matches(t,i,"let","mut") && matches(t,i+3,"=","Self","::","default","(",")",";"));
  for(let i=open+1;i<end;) {
    if(matches(body,i,"#","(")) {
      const after=groupEnd(body,i+1);
      if(body[after]!=="*") return;
      // A variable-length list before the selected field belongs to the
      // trailing token stream, never an assumed number of expressions.
      if(after+1===end && body[i+2]==="#" && identifierToken(body[i+3]) && matches(body,i+4,",",")")) { shape.repeated=body[i+3]; break; }
      if(!identifierToken(body[i+2]) || !matches(body,i+3,":","#") || !identifierToken(body[i+5]) || !matches(body,i+6,",",")")) return;
      const name=body[i+5],label=body[i+2];
      const binding=body.findLastIndex((_,j)=>j<i && matches(body,j,"let",name,"="));
      if(binding<0 || !matches(body,binding+3,arg,".") || !matches(body,binding+6,".","iter","(",")",";")) return;
      const key=body[binding+5];
      if(init<0 || !structure.some((_,j)=>matches(structure,j,key,":","Option","<","Expr",">"))) return;
      const writes=t.flatMap((_,j)=>matches(t,j,t[init+2],".",key,"=") ? [j] : []);
      if(writes.length!==1 || !matches(t,writes[0]+4,"Some","(")) return;
      const guard=t.findIndex((_,j)=>matches(t,j,"peek","(","kw","::",key,")","{"));
      if(guard<0 || guard>=writes[0] || groupEnd(t,guard+6)<=writes[0]) return;
      const attrs=field.arguments.filter(a=>a[0]===key);
      if(attrs.length>1 || attrs.length && (attrs[0][1]!=="=" || attrs[0].length<3)) return;
      shape.options.push({key,present:!!attrs.length});
      if(attrs.length) shape.prefix.push({label,expression:name});
      i=after+1;
      continue;
    }
    const label=body[i+1]===":" ? body[i] : undefined;
    if(label) i+=2;
    if(body[i]!=="#" || !identifierToken(body[i+1]) || body[i+2]!==",") return;
    shape.prefix.push({label,expression:body[i+1]});
    i+=3;
  }
  if(shape.prefix.length) return shape;
}

// The tail contains at least the selected field. Stop if an earlier
// unsupported matcher could take precedence over the compatible rule.
export function attributeRule(shape:Shape,rules:{pattern:string[]}[]) {
  outer: for(const [index,{pattern:p}] of rules.entries()) {
    let i=0;
    for(const {label} of shape.prefix) {
      if(identifierToken(p[i]) && p[i+1]===":") {
        if(label!==p[i]) continue outer;
        i+=2;
      } else if(label && matches(p,i,"$") && p[i+3]==="expr") continue outer;
      if(!p[i]) continue outer;
      if(p[i]!=="$" || !matches(p,i+2,":","expr")) return;
      if(!p[i+4]) continue outer;
      if(p[i+4]!==",") return;
      i+=5;
    }
    if(i===p.length) continue;
    if(matches(p,i,"$","(","$") && matches(p,i+4,":","tt",")") &&
        ["*","+"].includes(p[i+7]) && p.length===i+8) return index+1;
    return;
  }
}

// Evaluate an option accessor backed by a parsed string enum. Follow the
// parser's mapping rather than assuming casing or deriving a constant name.
function optionTokens(t:string[],type:string,options:Options,method:string,input:string[][],used:Set<string>) {
  const start=t.findIndex((_,i)=>matches(t,i,"impl",type,"{"));
  if(start<0) return;
  const access=functionParts(t.slice(start+3,groupEnd(t,start+2)-1),method)?.body;
  if(!access) return;
  const self=access.findIndex((_,i)=>matches(access,i,"self","."));
  if(self<0) return;
  const key=access[self+2],value=input.find(a=>a[0]===key);
  const decl=options.structure.findIndex((_,i)=>matches(options.structure,i,key,":","Option","<"));
  if(decl<0) return;
  if(!value) {
    const fallback=access.findIndex((_,i)=>matches(access,i,"else","{","quote","!","("));
    if(fallback<0 || !matches(access,0,"if","let","Some","(","ref") || !matches(access,self-2,")","=")) return;
    const literal=access.slice(fallback+5,groupEnd(access,fallback+4)-1);
    if(!literal.includes("#")) return literal;
    return;
  }
  if(value.length!==3 || value[1]!=="=" || !/^"[a-zA-Z]+"$/.test(value[2]) ||
    !matches(access,0,"self",".",key,".","clone","(",")",".","unwrap_or","(")) return;
  const enumType=options.structure[decl+4],parse=implementation(t,"Parse",enumType);
  if(!parse.some((_,i)=>matches(parse,i,"parse","::","<","kw","::",key,">")) ||
     !options.parse.some((_,i)=>matches(options.parse,i,".",key,"=","Some","(") && matches(options.parse,i+6,".","parse","(",")","?",")"))) return;
  const text=value[2].slice(1,-1).toLowerCase();
  for(let i=0;i<parse.length;i++) {
    if(!matches(parse,i,"if",parse[i-1],".","eq_ignore_ascii_case","(") ||
       !/^"[a-zA-Z]+"$/.test(parse[i+5]) || parse[i+5].slice(1,-1).toLowerCase()!==text ||
       !matches(parse,i+6,")","=>","Ok","(",enumType,"::")) continue;
    used.add(key);
    return enumQuote(t,enumType,parse[i+12]);
  }
}

// Replay a zero-length quote repetition only when the parsed identifier
// set excludes every named function argument. Destructuring, receivers
// and unknown transformations stay symbolic.
function excludedParams(parser:string[],options:Options,body:string[],arg:string,list:string,field:Field,fn:string[]) {
  const names=attributeSignature(fn);
  if(!names) return;
  if(field.expression.some(name=>names.includes(name) || name==="Self")) return;
  const decl=body.findIndex((_,i)=>matches(body,i,"let",list,":"));
  const end=body.indexOf(";",decl);
  const filter=body.findIndex((_,i)=>i>decl && i<end && matches(body,i,".","filter","(","|","("));
  if(decl<0 || filter<0) return;
  const predicate=body.slice(filter+3,groupEnd(body,filter+2)-1);
  const member=predicate.findIndex((_,i)=>matches(predicate,i,arg,".") &&
    matches(predicate,i+3,".","contains","(",predicate[2],")","{","return","false",";","}"));
  if(member<0) return;
  const key=predicate[member+2],p=options.parse;
  const assign=p.findIndex((_,i)=>matches(p,i,".",key,"="));
  const unpack=p.findLastIndex((_,i)=>i<assign && matches(p,i,"let") && matches(p,i+2,"(",p[assign+3],")","="));
  if(unpack<0 || !matches(p,unpack+7,".","parse","(",")","?",";")) return;
  const parse=implementation(parser,"Parse",p[unpack+1]);
  const kw=parse.findIndex((_,i)=>matches(parse,i,"parse","::","<","kw","::"));
  if(kw<0 || !parse.some((_,i)=>matches(parse,i,"parse_terminated","(","Ident","::","parse_any",","))) return;
  const option=parse[kw+5],values=field.arguments.find(a=>a[0]===option);
  if(!values || values[1]!=="(" || groupEnd(values,1)!==values.length) return;
  const items=args(values,1);
  if(items.length!==names.length || !names.every(n=>items.some(a=>a.length===1 && a[0]===n))) return;
  const equal=body.indexOf("=",decl);
  if(equal<0 || equal>=filter) return;
  return {option,key,wrapper:p[unpack+1],list:body[equal+1],parameters:names};
}

function concreteArguments(parser:string[],type:string,options:Options,body:string[],arg:string,field:Field,
                           fn:string[],names:Set<string>,shape:Shape) {
  const {assignment}=options.schema;
  if(!assignment || !shape.repeated || shape.options.some(o=>o.present)) return;
  const group=field.arguments.find(a=>a[0]===field.group);
  if(!group || group[1]!=="(" || args(group,1).length!==1 || group.at(-2)===",") return;
  const skip=excludedParams(parser,options,body,arg,shape.repeated,field,fn);
  if(!skip) return;
  const used=new Set([field.group,skip.option]),output:string[]=[];
  for(const part of shape.prefix) {
    let name=part.expression;
    let binding=body.findIndex((_,i)=>matches(body,i,"let",name,"="));
    if(binding<0) return;
    if(matches(body,binding+4,".","clone","(",")",";")) {
      name=body[binding+3];
      binding=body.findIndex((_,i)=>matches(body,i,"let",name,"="));
      if(binding<0) return;
    }
    const rhs=binding+3;
    if(!matches(body,rhs,arg,".")) return;
    const key=body[rhs+2];
    if(part.label) output.push(part.label,":");
    if(matches(body,rhs+3,"(",")",";")) {
      const tokens=optionTokens(parser,type,options,key,field.arguments,used);
      if(!tokens) return;
      output.push(...tokens);
    } else {
      const end=body.indexOf(";",rhs);
      const fallback=body.findIndex((_,i)=>i>rhs && i<end && matches(body,i,"unwrap_or_else","(","||","quote","!","(","#"));
      if(fallback<0 || !names.has(body[fallback+7]) || !matches(body,fallback+8,")",")",";") ||
        field.arguments.some(a=>a[0]===key)) return;
      output.push(JSON.stringify(fn[1]));
    }
    output.push(",");
  }
  if(field.arguments.length!==used.size || ![...used].every(k=>field.arguments.some(a=>a[0]===k))) return;
  const slots=new Map([...used].map(key=>[key,key===skip.option ? skip : {key}]));
  const writes=optionWrites(options.parse,options.structure,options.defaults,options.stream,field.arguments,slots);
  if(writes) return {args:[...output,...assignment],skip,writes};
}

function destination(t:string[],arg:string,options:Options,field:Field) {
  for(let i=0;i<t.length;i++) {
    if(t[i]!=="let" || !matches(t,i+2,"=","&",arg,".",field.group,";","quote","!","(","::")) continue;
    const path:string[]=[""];
    let j=i+12;
    while(identifierToken(t[j])) {
      path.push(t[j++]);
      if(t[j]!=="::") break;
      j++;
    }
    if(!matches(t,j,"!","(")) continue;
    const end=groupEnd(t,j+1);
    if(end===groupEnd(t,i+10)-1 && matches(t,end-3,"#",t[i+1],")"))
      return {path,shape:quoteShape(t,arg,j+1,options,field),before:i,output:quoteOutput(t,i+8)};
  }
}

// Follow a parsed options argument through named functions, matching the
// position and type at each hop. Only local modules are opened by the caller.
export function attributeFieldRoute(load:Load,fn:string,field:Field,signature:string[],ordinary:boolean,tail:string[]) {
  const root=load([]);
  const input=root && functionParts(root.tokens,fn);
  if(!input) return;
  const t=input.body;
  const at=t.findIndex((_,i)=>matches(t,i,"parse_macro_input","!","(",input.params[0]?.[0],"as"));
  if(at<0 || t[at+6]!=="::" || t[at+8]!==")") return;
  const parser=load([t[at+5]]),type=t[at+7];
  if(!parser) return;
  const options=fieldList(parser.tokens,type,field);
  if(!options) return;
  const start=t[at-1]==="::" ? at-2 : at;
  if(t[start-1]!=="=" || t[start-3]!=="let") return;
  const slot=options.schema.slot;
  const ctx={ordinary,tail,load,module:[] as string[],stream:input.params[1]?.[0] as string|undefined};
  type Route={checks:string[]|undefined;chain:string[];path:string[];shape:Shape|undefined;visitors:string[]|undefined;
    parameters?:string[];optionWrites?:string[];output:string[]|undefined;replayArgs:string[]|undefined;emitter:string};
  const routes:Route[]=[];
  // Before parsing, neither input may have been replaced or passed to
  // another operation. The remainder is checked as each call is followed.
  const prelude=t.slice(0,start-3);
  const initial=prelude.some(token=>token===input.params[0][0] || token===ctx.stream) ?
    undefined : checkedExits(prelude,ctx,t[start-2],new Set(),false);
  const work=[{checks:initial,ctx,flags:new Set<string>(),seen:new Set<string>(),output:[] as string[]|undefined,
    module:[] as string[],body:t.slice(at+9),arg:t[start-2],chain:[fn],
    names:new Set<string>(),none:new Set<string>(),visitors:[] as string[]|undefined}];
  for(const step of work) {
    const {module,body,arg,chain,names,none}=step;
    // A parameter may be shadowed or reassigned before it reaches the
    // renderer. Never rely on its entry value beyond a possible write.
    for(let k=0;k<body.length;k++) {
      if(matches(body,k,"if","let","Some","(") && identifierToken(body[k+4]) &&
         matches(body,k+5,")","=") && none.has(body[k+7]) && body[k+8]==="{") {
        k=groupEnd(body,k+8)-1;
        continue;
      }
      if(none.has(body[k]) && (body[k+1]==="=" || body[k-1]==="mut" || body[k-1]==="let" ||
         body[k+1]==="." && !["is_some","is_none"].includes(body[k+2]))) none.delete(body[k]);
    }
    function checkedVisitors(before:number) {
      const current=step.visitors && fieldWrites(body,before,arg,field.group,slot,load(module)!.tokens,none);
      return current && step.visitors ? [...step.visitors,...current] : undefined;
    }
    const sink=destination(body,arg,options,field);
    if(sink) {
      const visitors=checkedVisitors(sink.before);
      const simpleCall=field.expression.at(-2)==="(" && field.expression.at(-1)===")";
      const output=step.output && sink.output && [...step.output,...sink.output];
      const concrete=visitors && (!visitors.length || simpleCall) && sink.shape ?
        concreteArguments(parser.tokens,type,options,body,arg,field,signature,names,sink.shape) : undefined;
      const checked=checkedExits(body,step.ctx,arg,step.flags,false,concrete && {...concrete.skip,module:load(module)!.tokens,none});
      const checks=step.checks && checked && [...step.checks,...checked];
      routes.push({output,checks,parameters:concrete?.skip.parameters,optionWrites:concrete?.writes,
        emitter:load(module)!.file,chain,path:sink.path,shape:sink.shape,visitors,
        replayArgs:checks && concrete?.args});
      continue;
    }
    for(let i=0;i<body.length;i++) {
      if(body[i]==="let" && matches(body,i+2,"=")) {
        names.delete(body[i+1]);
        if(matches(body,i+4,".","sig",".","ident",".","to_string","(",")",";")) names.add(body[i+1]);
      }
      if(!identifierToken(body[i]) || body[i+1]!=="(" || body[i-1]==="." || body[i-1]==="!") continue;
      const actual=args(body,i+1);
      const index=actual.findIndex(p=>p[0]===arg && (p.length===1 || p.length===5 && matches(p,1,".","clone","(",")")));
      if(index<0) continue;
      const sub=body[i-1]==="::" ? [...module,body[i-2]] : module;
      if(sub.some(n=>!identifierToken(n))) continue;
      const id=[...sub,body[i],index].join("::");
      if(step.seen.has(id)) continue;
      const source=load(sub);
      const next=source && functionParts(source.tokens,body[i]);
      const param=next?.params[index];
      if(!source || !next || !param || param.at(-1)!==type || !param.includes(":")) continue;
      const declared=param.slice(param.indexOf(":")+1);
      if(!declared.every((p,k)=>k%2 ? p==="::" : identifierToken(p)) ||
          source.typeOwner(declared.filter(p=>p!=="::"))!==parser.file) continue;
      const forwarded=new Set<string>(),absent=new Set<string>(),flags=new Set<string>();
      let stream:string|undefined;
      for(const [j,a] of actual.entries()) {
        const dest=next.params[j];
        if(!dest || dest.indexOf(":")<=0) continue;
        const local=dest[dest.indexOf(":")-1];
        if(a[0]===step.ctx.stream && dest.at(-1)==="TokenStream" &&
          (a.length===1 || a.length===5 && matches(a,1,".","clone","(",")")) &&
          !body.slice(0,i).some((v,k)=>v===a[0] && (body[k-1]==="let" || body[k-1]==="mut" || body[k+1]==="=")))
          stream=local;
        if(dest.at(-1)==="bool" && syncFlag(body,i,a)) flags.add(local);
        if(a.length===1 && dest.includes("Option") && (a[0]==="None" || none.has(a[0]))) absent.add(local);
        if(names.has(a[0]) && (a.length===1 || a.length===5 && matches(a,1,".","as_str","(",")"))) forwarded.add(local);
      }
      const flow=step.output && callOutput(body,i);
      const output=step.output && flow && [...step.output,...flow];
      const checked=checkedExits(body,step.ctx,arg,step.flags,step.output?.at(-1)==="success");
      const checks=step.checks && checked && [...step.checks,...checked];
      work.push({ctx:{...ctx,module:sub,stream},flags,checks,seen:new Set(step.seen).add(id),output,module:sub,body:next.body,
        arg:param[param.indexOf(":")-1],chain:[...chain,body[i]],names:forwarded,none:absent,
        visitors:checkedVisitors(i)});
    }
  }
  const first=routes.find(r=>r.output) ?? routes[0];
  if(!first) return;
  const returns=routes.filter(r=>r.output);
  const consistent=returns.length && returns.every(r=>r.emitter===first.emitter &&
    JSON.stringify(r.path)===JSON.stringify(first.path) && JSON.stringify(r.replayArgs)===JSON.stringify(first.replayArgs));
  // Pair branches at their common caller. An unrelated fallback cannot
  // justify replaying a success path with no matching error path.
  const paired=returns.every(({chain,output})=>output!.every((kind,i)=>{
    if(kind!=="success" && kind!=="fallback") return true;
    const other=kind==="success" ? "fallback" : "success";
    return returns.some(r=>r.output![i]===other && chain.slice(0,i+1).every((s,j)=>r.chain[j]===s) &&
      output!.slice(0,i).every((s,j)=>r.output![j]===s));
  }));
  return {...options.schema,parser:parser.file,...first,
    returnPaths:returns.map(({chain,output,checks})=>({chain,output,checks})),
    replayArgs:consistent && paired ? first.replayArgs : undefined};
}
