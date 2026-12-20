// Inherent methods on enums with named data. The declaration supplies
// discriminants and field types. Patterns may only select declared fields.
import {functionHeader,parts,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {indent} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes} from "./record-index";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {visibility} from "./use";

export type EnumFields=Map<string,Map<string,string>|undefined>;
type Local={field:string;type:string;borrow:boolean};
type Locals=Map<string,Local>;

// Use the same provisional layout during discovery and emission. Every
// method must still be parsed before a consumer can import the class.
export function enumImplStart(tokens:Row,i:number,name:string){
  while(tokens[i]?.startsWith("//"))i++;
  return tokens[i]==="impl"&&tokens[i+1]===name&&tokens[i+2]==="{"?i:-1;
}

function bindings(input:Row,fields:Map<string,string>,shared:boolean){
  const seen=new Set<string>(),locals:Locals=new Map();
  let rest=false;
  for(const p of parts(input)){
    if(rest||!p.length)throw SyntaxError("invalid field after ..");
    if(p[0]===".."&&p.length===1){rest=true;continue;}
    const field=p[0],type=fields.get(field);
    if(!type||seen.has(field))throw SyntaxError("unknown or duplicate enum field "+field);
    seen.add(field);
    if(p.length!==1&&(p.length!==3||p[1]!==":"))throw SyntaxError("unsupported variant binding");
    const id=p.at(-1)!;
    if(id==="_"&&p.length===3)continue;
    const name=typeName(id);
    if(["self","None","this","arguments"].includes(name)||locals.has(name))throw SyntaxError("conflicting enum binding "+name);
    locals.set(name,{field,type,borrow:shared});
  }
  if(!rest&&seen.size!==fields.size)throw SyntaxError("incomplete enum field pattern");
  return locals;
}

function patterns(owner:string,variants:EnumFields,input:Row,remaining:Set<string>,borrow:boolean){
  const tests:string[]=[];
  let locals:Locals|undefined;
  for(let i=0;i<input.length;){
    if(i&&input[i]!=="|")throw SyntaxError("expected | between patterns");
    if(input[i]==="|")i++;
    if(![owner,"Self"].includes(input[i])||input[i+1]!=="::")throw SyntaxError("unresolved enum pattern");
    const id=input[i+2],fields=variants.get(id);
    if(!remaining.delete(id))throw SyntaxError("unknown or repeated variant "+id);
    tests.push(owner+"."+id);
    i+=3;
    let bound:Locals=new Map();
    if(fields){
      if(input[i]!=="{")throw SyntaxError("missing enum fields for "+id);
      const end=groupEnd(input,i);
      bound=bindings(input.slice(i+1,end-1),fields,borrow);
      i=end;
    }
    if(locals&&(locals.size!==bound.size||[...locals].some(([name,f])=>{
      const slot=bound.get(name);
      return !slot||slot.field!==f.field||slot.type!==f.type;
    })))throw SyntaxError("inconsistent bindings in enum alternatives");
    locals??=bound;
  }
  if(!locals)throw SyntaxError("missing enum pattern");
  return {tests,locals};
}

function condition(tokens:Row,locals:Locals,imports:Set<string>):string{
  // Keep the original short-circuit order, even across grouped negations.
  let i=0;
  function operand():string{
    const id=tokens[i++];
    if(id==="("){
      const end=groupEnd(tokens,i-1);
      const expr=condition(tokens.slice(i,end-1),locals,imports);
      i=end;
      return "("+expr+")";
    }
    if(id==="!")return "!("+operand()+")";
    if(id==="true"||id==="false")return id;
    const deref=id==="*",key=deref?tokens[i++]:id;
    const f=locals.get(key);
    if(!f)throw SyntaxError("unknown variant binding "+key);
    if(f.type==="bool"&&deref===f.borrow)return key;
    const method=tokens[i+1];
    if(!deref&&/^Option<[^<>]+>$/.test(f.type)&&tokens[i]==="."&&
       (method==="is_some"||method==="is_none")&&tokens[i+2]==="("&&tokens[i+3]===")"){
      i+=4;
      imports.add("None");
      return key+(method==="is_some"?" !== ":" === ")+"None";
    }
    throw SyntaxError("unsupported predicate on "+key);
  }
  let expr=operand();
  while(i<tokens.length){
    const op=tokens[i++];
    if(op!=="||"&&op!=="&&")throw SyntaxError("unsupported boolean operator "+op);
    expr+=" "+op+" "+operand();
  }
  return expr;
}

function predicate(name:string,variants:EnumFields,body:Row,borrow:boolean,imports:Set<string>){
  const remaining=new Set(variants.keys());
  const negated=body[0]==="!";
  const at=Number(negated);
  if(body[at]==="matches"&&body[at+1]==="!"&&body[at+2]==="("&&groupEnd(body,at+2)===body.length){
    const args=parts(body.slice(at+3,-1),true);
    if(args.length!==2||args[0].join("")!=="self")throw SyntaxError("expected matches! on self");
    const {tests,locals}=patterns(name,variants,args[1],remaining,borrow);
    if(locals.size)throw SyntaxError("unsupported binding in matches!");
    return "return "+(negated?"!":"")+"this.matches("+tests.join(", ")+")";
  }
  const arms=body[1]==="self"&&matchRows(body,2);
  if(!arms||!arms.length)throw SyntaxError("expected match self");
  const lines=["const self = this.value;","switch (self.tag) {"];
  let tail="";
  for(const {pattern,expr} of arms){
    if(!remaining.size)throw SyntaxError("unreachable enum pattern");
    const fallback=pattern.length===1&&pattern[0]==="_";
    const {tests,locals}=fallback?{tests:[],locals:new Map<string,Local>()}:patterns(name,variants,pattern,remaining,borrow);
    if(fallback)remaining.clear();
    const result=condition(expr,locals,imports);
    if(fallback)lines.push("    default:");
    for(const test of tests)lines.push("    case "+test+":");
    const last=lines.length-1;
    if(!locals.size){
      // Branded numeric discriminants are not exhaustive to TypeScript.
      // A closed final group with no bindings can return after the switch.
      if(!remaining.size&&!fallback){
        lines[last]+=" break;";
        tail="return "+result;
      }else lines[last]+=" return "+result+";";
      continue;
    }
    const fields=[...locals].map(([id,f])=>f.field===id?id:f.field+": "+id);
    lines[last]+=" {";
    lines.push("        const { "+fields.join(", ")+" } = self;","        return "+result,"    }");
  }
  if(remaining.size)throw SyntaxError("missing enum alternatives "+[...remaining].join(", "));
  lines.push("}");
  if(tail)lines.push(tail);
  else if(arms.at(-1)!.pattern[0]!=="_")lines.push("throw Error()");
  return lines.join("\n");
}

export function enumPredicates(owner:string,variants:EnumFields,tokens:Row,imports:Set<string>){
  typeName(owner);
  for(const [id,fields] of variants){
    memberName(id);
    if(fields)for(const key of fields.keys())memberName(key);
  }
  const methods=new Set<string>(),lines:string[]=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){lines.push("    "+tokens[i++]);continue;}
    const {attrs,end}=attributes(tokens,i);
    const vis=visibility(tokens,end);
    const fn=functionHeader(tokens,vis.end);
    if(!fn||attrs.some(a=>!metadataAttribute(a))||fn.generics.length||fn.predicates.length||fn.result.join("")!=="bool"||
       tokens[fn.body]!=="{"||fn.params.length!==1||!["self","&self"].includes(fn.params[0].join("")))
      throw SyntaxError("unsupported enum predicate signature");
    const id=typeName(fn.name);
    if(["constructor","value","matches"].includes(id)||methods.has(id))throw SyntaxError("conflicting enum predicate "+id);
    methods.add(id);
    const next=groupEnd(tokens,fn.body),body:Row=[];
    for(const word of tokens.slice(fn.body+1,next-1)){
      if(word.startsWith("//"))lines.push("    "+word);
      else body.push(word);
    }
    const code=predicate(owner,variants,body,fn.params[0][0]==="&",imports);
    lines.push("    "+(vis.scope?"public ":"")+id+"(): bool {",indent(indent(code)),"    }","");
    i=next;
  }
  if(!methods.size)throw SyntaxError("no enum predicates");
  const ts=["export class "+owner+"Value extends Enum<typeof "+owner+"> {",...lines.slice(0,-1),"}"].join("\n");
  return {methods,ts};
}
