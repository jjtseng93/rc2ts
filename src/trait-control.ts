// Control flow for verified associated functions. A test, a loop, or
// let-else evaluates its input once. Each nested block owns its names.
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {equal,ty,type Type} from "./receiver-types";
import {inputType,parameters} from "./input-shapes";
import type {Values} from "./trait-values";
import {borrowedMatch,type Value} from "./trait-match";

type Context={
  v:Values;locals:Map<string,Type>;aliases:Map<string,string>;cells:Set<string>;
  value:(row:Row)=>Value;builtin:(key:string)=>void;
};
function before(body:Row,start:number,stop:string){
  let i=start;
  while(i<body.length&&body[i]!==stop)i=["(","[","{"].includes(body[i])?groupEnd(body,i):i+1;
  if(i===body.length)throw SyntaxError("missing "+stop+" in block");
  return i;
}
function scope<T>(ctx:Context,run:()=>T){
  const {locals,aliases,cells}=ctx;
  const names=new Map(locals),old=new Map(aliases),refs=new Set(cells);
  const out=run();
  locals.clear();aliases.clear();cells.clear();
  for(const [k,v] of names)locals.set(k,v);
  for(const [k,v] of old)aliases.set(k,v);
  for(const k of refs)cells.add(k);
  return out;
}
function bind(ctx:Context,name:string,type:Type,target=name){
  if(name==="_"||ctx.cells.has(name)||target===name&&ctx.locals.has(name))
    throw SyntaxError("shadowed method binding "+name);
  ctx.locals.set(name,type);
  if(target!==name)ctx.aliases.set(name,target);
}
function effect(r:Row,ctx:Context){
  const x=ctx.value(r);
  if(!x.text.endsWith(")"))throw SyntaxError("expected operation");
  return x.text+";";
}
function exit(r:Row,ctx:Context,loop:boolean){
  const skip=loop&&r.slice(-2).join("")==="continue;";
  if(!skip){
    if(r.slice(-3).join(" ")!=="return None ;")throw SyntaxError("expected a diverging block");
    ctx.builtin("None");
  }
  const end=r.length-(skip?2:3),lines:Row=[];
  for(let i=0;i<end;){
    const at=before(r,i,";");
    lines.push(effect(r.slice(i,at),ctx));i=at+1;
  }
  lines.push(skip?"continue;":"return null;");
  return indent(lines.join("\n"));
}

// A tuple can carry both a matched symbol and a mutable reference.
// Keep it intact until the source destructuring, including on the
// default arm which can leave the loop iteration without a value.
function tupleMatch(row:Row,ctx:Context,loop:boolean){
  const {v,locals,cells,value,builtin,aliases}=ctx;
  const end=groupEnd(row,0),eq=before(row,end,"=");
  if(row[end]!==":"||row[end+1]!=="("||groupEnd(row,end+1)!==eq||row[eq+1]!=="match")
    throw SyntaxError("expected a typed tuple match");
  const names=parts(row.slice(1,end-1)),types=parts(row.slice(end+2,eq-1));
  if(names.length!==2||types.length!==2||names.some(n=>n.length!==1||locals.has(n[0])))
    throw SyntaxError("expected two fresh tuple names");
  const [key,slot]=names.map(n=>typeName(n[0]));
  if(key===slot)throw SyntaxError("duplicate tuple binding");
  const [symbol,ref]=types.map(t=>inputType(v.ctx.scope,t,parameters([])));
  if(!symbol.binding?.symbolType||symbol.borrow||ref.name!=="bool"||ref.borrow!=="mut")
    throw SyntaxError("expected a symbol and a mutable boolean");
  const open=before(row,eq+2,"{"),subject=value(row.slice(eq+2,open));
  if(!equal(subject.type,ty("Option",[symbol]))||groupEnd(row,open)!==row.length)
    throw SyntaxError("expected optional symbol");
  const arms:Row=[],seen=new Set<string>(),pair="$"+slot,selected="$"+key;
  let fallback=false;
  for(const arm of parts(row.slice(open+1,-1),true)){
    const arrow=before(arm,0,"=>"),r=arm.slice(arrow+1);
    if(fallback)throw SyntaxError("unreachable match arm");
    if(arrow===1&&arm[0]==="_"&&r[0]==="{"&&groupEnd(r,0)===r.length){
      arms.push("default: {\n"+exit(r.slice(1,-1),ctx,loop)+"\n}");
      fallback=true;continue;
    }
    builtin("Some");
    if(arm[0]!=="Some"||arm[1]!=="("||groupEnd(arm,1)!==arrow||arm[3]!=="@"||
       r[0]!=="("||groupEnd(r,0)!==r.length)throw SyntaxError("expected a bound constant pattern");
    const pat=arm.slice(4,arrow-1),p=pathAt(pat);
    const actual=value(pat);
    if(p.end!==pat.length||v.ctx.scope.find(p.path)?.symbolValue===undefined||
       !equal(actual.type,symbol)||seen.has(actual.text)||locals.has(arm[2]))
      throw SyntaxError("unknown or duplicate symbol");
    seen.add(actual.text);
    const tuple=parts(r.slice(1,-1)),target=tuple[1]?.[2];
    if(tuple.length!==2||tuple[0].length!==1||tuple[0][0]!==typeName(arm[2])||
       tuple[1].length!==3||tuple[1][0]!=="&"||tuple[1][1]!=="mut"||!cells.has(target))
      throw SyntaxError("mismatched reference in tuple");
    arms.push("case "+actual.text+": "+pair+" = ["+selected+", "+target+"]; break;");
  }
  if(!fallback||!seen.size||[...aliases.values()].some(a=>a===pair||a===selected))
    throw SyntaxError("invalid optional match");
  bind(ctx,key,symbol);
  bind(ctx,slot,ref);
  return ["const "+selected+" = "+subject.text+";",
    "let "+pair+": ["+v.use(symbol.binding)+", { value: boolean }];",
    "switch ("+selected+") {\n"+indent(arms.join("\n"))+"\n}",
    "const ["+key+", "+slot+"] = "+pair+";"];
}

export function methodStatements(ctx:Context,body:Row,lines:Row,loop=false){
  const {v,locals,value,builtin,aliases,cells}=ctx;
  let i=0;
  while(i<body.length){
    if(body[i]==="if"||body[i]==="for"){
      const iteration=body[i]==="for",open=before(body,i+1,"{"),end=groupEnd(body,open);
      const block=body.slice(open+1,end-1);
      if(iteration){
        const name=typeName(body[i+1]),items=value(body.slice(i+3,open));
        if(body[i+2]!=="in"||items.type.name!=="impl Iterator"||!items.type.args[0].binding)
          throw SyntaxError("expected an input iterator");
        const inner:Row=[];
        scope(ctx,()=>{
          bind(ctx,name,items.type.args[0]);
          if(methodStatements(ctx,block,inner,true)!==block.length)throw SyntaxError("unexpected loop result");
        });
        lines.push("for (const "+name+" of "+items.text+") {\n"+indent(inner.join("\n"))+"\n}");
      }else{
        const cond=value(body.slice(i+1,open));
        if(!equal(cond.type,ty("bool")))throw SyntaxError("expected boolean condition");
        const stmt=block[block.length-2]==="continue"||block[block.length-3]==="return"?
          exit(block,ctx,loop):indent(effect(block.slice(0,-1),ctx));
        if(block.at(-1)!==";")throw SyntaxError("incomplete effect");
        lines.push("if ("+cond.text+") {\n"+stmt+"\n}");
      }
      i=end;continue;
    }
    if(body[i]!=="let")break;
    const end=before(body,i+1,";"),raw=body.slice(i+1,end);
    i=end+1;
    if(raw[0]==="("){
      lines.push(...tupleMatch(raw,ctx,loop));continue;
    }
    if(raw[0]==="mut"){
      const name=typeName(raw[1]);
      if(raw.length!==4||raw[2]!=="="||!["true","false"].includes(raw[3])||!v.ctx.scope.primitive("bool"))
        throw SyntaxError("unsupported mutable initializer");
      bind(ctx,name,ty("bool"));
      cells.add(name);
      lines.push("let "+name+" = { value: "+raw[3]+" };");
      continue;
    }
    if(raw[0]==="_"&&raw[1]==="="){
      lines.push(effect(raw.slice(2),ctx));continue;
    }
    const unwrap=raw[0]==="Some"&&raw[1]==="(";
    const name=typeName(raw[unwrap?2:0]),id=locals.has(name)?"$"+name:name;
    if(raw[unwrap?4:1]!=="="||aliases.has(name))throw SyntaxError("unexpected method binding");
    if(!unwrap&&raw[2]==="match"){
      borrowedMatch(v,raw.slice(2),name,locals,aliases,value,builtin,lines);
      continue;
    }
    const attempt=!unwrap&&raw.at(-1)==="?",stop=unwrap?before(raw,5,"else"):raw.length-Number(attempt);
    const init=value(raw.slice(unwrap?5:2,stop)),t=init.type;
    if(attempt||unwrap){
      if(t.name!=="Option"||t.binding||t.borrow||t.args[0].name==="Option"||!t.args[0].binding)
        throw SyntaxError("unsupported try type");
      let guard="return null;";
      if(unwrap){
        builtin("Some");
        if(raw[3]!==")"||raw[stop+1]!=="{"||groupEnd(raw,stop+1)!==raw.length)
          throw SyntaxError("invalid let-else");
        guard="{\n"+exit(raw.slice(stop+2,-1),ctx,loop)+"\n}";
      }
      lines.push("let "+id+" = "+init.text+";","if ("+id+" === null) "+guard);
      bind(ctx,name,t.args[0],id);
    }else{
      if(t.name==="$None"||!t.binding||!t.borrow)throw SyntaxError("expected borrowed initializer");
      lines.push("let "+id+" = "+init.text+";");
      bind(ctx,name,t,id);
    }
  }
  return i;
}
