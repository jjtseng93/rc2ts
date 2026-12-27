import {findAttribute} from "./trait-find";
import {tryPair,unpackTryPair} from "./trait-try";
import {emitRecord} from "./trait-emission";
import {guard,spanEffect} from "./trait-guard";
import {thinVector} from "./trait-constants";
import {symbolChoice,symbolPattern} from "./trait-vector";
// Control flow for verified associated functions. A test, a loop, or
// let-else evaluates its input once. Each nested block owns its names.
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {groupEnd} from "./rust";
import {equal,ty,type Type} from "./receiver-types";
import {inputType,parameters} from "./input-shapes";
import {optionDiscriminant} from "./trait-option";
import {copied} from "./input-traits";
import type {Values} from "./trait-values";
import {borrowedMatch,type Value} from "./trait-match";

export type Context={
  unit?:boolean;iterable?:boolean;vectors?:Map<string,{lines:Row;at:number;thin:boolean}>;v:Values;locals:Map<string,Type>;aliases:Map<string,string>;cells:Set<string>;
  cursor?:(row:Row)=>Value;value:(row:Row)=>Value;builtin:(key:string)=>void;
  condition?:(row:Row,lines:Row)=>number|undefined;
};
function before(body:Row,start:number,stop:string,optional=false){
  let i=start;
  while(i<body.length&&body[i]!==stop)i=["(","[","{"].includes(body[i])?groupEnd(body,i):i+1;
  if(i===body.length&&!optional)throw SyntaxError("missing "+stop+" in block");
  return i;
}
export function scope<T>(ctx:Context,run:()=>T){
  const {locals,aliases,cells}=ctx;
  const names=new Map(locals),old=new Map(aliases),refs=new Set(cells);
  const vectors=ctx.vectors;
  ctx.vectors=new Map(vectors);
  const out=run();
  for(const [id,vector] of ctx.vectors)if(!vectors?.has(id)&&!vector.lines[vector.at])
    throw SyntaxError("unknown vector element");
  ctx.vectors=vectors;
  locals.clear();aliases.clear();cells.clear();
  for(const [k,v] of names)locals.set(k,v);
  for(const [k,v] of old)aliases.set(k,v);
  for(const k of refs)cells.add(k);
  return out;
}
export function bind(ctx:Context,name:string,type:Type,target=name){
  if(name==="_"||ctx.cells.has(name)||target===name&&ctx.locals.has(name))
    throw SyntaxError("shadowed method binding "+name);
  ctx.locals.set(name,type);
  if(target!==name)ctx.aliases.set(name,target);
}
function effect(r:Row,ctx:Context){
  if(r[1]==="."&&r[3]==="("&&r[4]===")"&&r[5]==="."&&r[7]==="("&&r[9]==="::"&&r[11]==="{")return emitRecord(ctx,r);
  if(ctx.unit&&r[1]==="."&&r[3]==="."&&r[4]==="get_or_insert"&&r[5]==="("&&groupEnd(r,5)===r.length){
    const field=ctx.value(r.slice(0,3)),arg=ctx.value(r.slice(6,-1));
    if(ctx.locals.get(r[0])?.name!=="$state"||field.type.name!=="Option"||field.type.binding||
      !equal(field.type.args[0],arg.type)||!copied(arg.type)||r.length!==10||r[7]!==".")
      throw SyntaxError("unexpected optional insertion");
    // Rust evaluates the argument eagerly. Restrict ??= to a field
    // read of an already supplied Copy value without a call or indexing.
    return field.text+" ??= "+arg.text+";";
  }
  if(r[1]==="."&&r[3]==="("&&r[5]==="{")return spanEffect(ctx,r);
  const x=ctx.value(r);
  if(!x.text.endsWith(")"))throw SyntaxError("expected operation");
  return x.text+";";
}
export function exit(r:Row,ctx:Context,loop:boolean){
  const skip=loop&&(r.join("")==="continue"||r.slice(-2).join("")==="continue;");
  if(skip&&r.length===1)return indent("continue;");
  if(ctx.unit&&["return","return;"].includes(r.join("")))return indent("return;");
  if(ctx.unit&&!skip)throw SyntaxError("invalid callback exit");
  const vector=ctx.iterable&&r.slice(-6).join("")==="returnvec![];";
  if(vector)ctx.builtin("vec");
  if(!skip&&!vector){
    if(r.slice(-3).join(" ")!=="return None ;")throw SyntaxError("expected a diverging block");
    ctx.builtin("None");
  }
  const end=r.length-(skip?2:vector?6:3),lines:Row=[];
  scope(ctx,()=>{
    if(methodStatements(ctx,r.slice(0,end),lines,loop)!==end)throw SyntaxError("unsupported diverging block");
  });
  lines.push(skip?"continue;":ctx.iterable?"return [];":"return null;");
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
  if(ctx.unit&&body.includes("?"))throw SyntaxError("fallible operation in a unit callback");
  let i=0;
  while(i<body.length){
    if(body[i]==="const"){
      const end=before(body,i+1,";"),name=typeName(body[i+1]);
      if(body.slice(i+2,i+8).join(" ")!==": & [ Symbol ] =")throw SyntaxError("unsupported local constant type");
      const init=value(body.slice(i+8,end)),item=init.type.args[0]?.binding;
      const elements=parts(body.slice(i+10,end-1),true);
      if(init.type.name!=="[]"||init.type.borrow!=="shared"||!item?.symbolType||init.type.args[0].borrow||
        body[i+8]!=="&"||body[i+9]!=="["||elements.some(r=>r[1]!=="::"||locals.has(r[0])||v.ctx.scope.find(pathAt(r).path)?.symbolValue===undefined))
        throw SyntaxError("expected constant symbol slice");
      bind(ctx,name,init.type);
      lines.push("const "+name+": readonly "+v.use(item)+"[] = "+init.text+";");
      i=end+1;continue;
    }
    if(body[i]==="if"&&body[i+1]==="let"){
      const used=ctx.condition?.(body.slice(i),lines);
      i=used?i+used:guard(ctx,body,i,lines);
      continue;
    }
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
    if(body[i]!=="let"){
      if(![".","("].includes(body[i+1]))break;
      const end=before(body,i,";",true);
      if(end===body.length)break;
      const op=body.slice(i,end);
      if(op.at(-1)==="?"&&!ctx.unit){
        const call=value(op.slice(0,-1));
        if(call.type.name!=="Option"||call.type.binding||!equal(call.type.args[0],ty("()")))
          throw SyntaxError("expected optional unit call");
        lines.push("if ("+call.text+" === null) return "+(ctx.iterable?"[]":"null")+";");
      }else if(op[1]==="."&&op[2]==="push"&&ctx.vectors?.has(op[0])){
        const id=op[0],vector=ctx.vectors.get(id)!,type=locals.get(id)!;
        if(op[3]!=="("||groupEnd(op,3)!==op.length)throw SyntaxError("push argument");
        const arg=value(op.slice(4,-1)),b=arg.type.binding;
        if(!b||arg.type.borrow||arg.type.args.length||type.args[0]&&!equal(type.args[0],arg.type))throw SyntaxError("inconsistent vector");
        if(!type.args.length){
          const item=v.use(b);
          type.args.push(arg.type);
          vector.lines[vector.at]="let "+id+(vector.thin?" = ThinVec.new<"+item+">();":": "+item+"[] = [];");
        }
        lines.push(id+".push("+arg.text+");");
      }else lines.push(effect(op,ctx));
      i=end+1;continue;
    }
    const end=before(body,i+1,";"),raw=body.slice(i+1,end);
    i=end+1;
    if(raw[0]==="("){
      const end=groupEnd(raw,0);
      if(raw[end]==="="&&raw.at(-1)==="?"){
        const names=parts(raw.slice(1,end-1)),source=value(raw.slice(end+1,-1));
        const t=source.type;
        if(t.name!=="Option"||t.binding||t.borrow||t.args[0]?.name!=="(,)"||names.length!==2||
           names.some(n=>n.length!==1||aliases.has(n[0])||n[0]==="_"))throw SyntaxError("expected optional pair");
        const [first,second]=names.map(n=>typeName(n[0])),temp="$"+first;
        const other=locals.has(second)?"$"+second:second;
        if(first===second||locals.has(first))throw SyntaxError("ambiguous tuple binding");
        bind(ctx,first,t.args[0].args[0]);
        bind(ctx,second,t.args[0].args[1],other);
        lines.push("let "+temp+" = "+source.text+";","if ("+temp+" === null) return "+(ctx.iterable?"[]":"null")+";",
          "let { _0: "+first+", _1: "+other+" } = "+temp+";");
      }else lines.push(...tupleMatch(raw,ctx,loop));
      continue;
    }
    if(raw[0]==="mut"){
      const name=typeName(raw[1]);
      if(raw[2]==="="&&["Vec","ThinVec"].includes(raw[3])&&raw.slice(4).join("")==="::new()"){
        const thin=raw[3]==="ThinVec",scope=v.ctx.scope;
        if(ctx.vectors?.has(name)||thin&&!thinVector(scope.find([raw[3]]))||
          !thin&&(!ctx.iterable||!scope.prelude("Vec")))throw SyntaxError("unverified vector");
        if(thin)v.collection=true;
        bind(ctx,name,ty(raw[3],[]));
        (ctx.vectors??=new Map()).set(name,{lines,at:lines.length,thin});lines.push("");
        continue;
      }
      if(raw.slice(2,4).join("")==="=|"&&raw[5]==="|"){
        const arg=typeName(raw[4]);
        if(arg===name||locals.has(arg)||locals.has(name))throw SyntaxError("duplicate closure binding");
        const input=ty("$inferred");
        const result=scope(ctx,()=>{
          bind(ctx,arg,input);
          return value(raw.slice(6));
        });
        if(!input.binding||input.args.length||input.borrow||!result.text.endsWith(")"))
          throw SyntaxError("closure parameter requires an input type");
        bind(ctx,name,ty("$closure",[input,result.type]));
        lines.push("let "+name+" = ("+arg+": "+v.use(input.binding)+") => "+result.text+";");
        continue;
      }
      if(raw[2]==="="&&raw.at(-1)===")"){
        const input=ctx.cursor?.(raw.slice(3));
        if(!input||input.type.name!=="$iterator")throw SyntaxError("expected a borrowed iterator");
        bind(ctx,name,input.type);
        lines.push("let "+name+" = "+input.text+";");
        continue;
      }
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
    if(raw[1]===":"&&raw[4]==="match"){
      optionDiscriminant(ctx,raw,lines);continue;
    }
    if(raw[1]==="="&&raw[3]==="!"&&raw.includes("any")){findAttribute(ctx,raw,lines);continue;}
    if(raw[1]==="="&&raw[2]==="try"){tryPair(ctx,raw,lines);continue;}
    if(raw[0]==="Some"&&raw[1]==="("&&raw[2]==="("){unpackTryPair(ctx,raw,lines,loop);continue;}
    const unwrap=raw[0]==="Some"&&raw[1]==="(";
    const name=typeName(raw[unwrap?2:0]),id=locals.has(name)?"$"+name:name;
    if(raw[unwrap?4:1]!=="="||aliases.has(name))throw SyntaxError("unexpected method binding");
    if(!unwrap&&raw[2]==="match"){
      if(ctx.iterable||ctx.vectors?.size||symbolPattern(ctx,raw.slice(2)))symbolChoice(ctx,raw.slice(2),name,lines,loop);
      else borrowedMatch(ctx,raw.slice(2),name,lines);
      continue;
    }
    const attempt=!unwrap&&raw.at(-1)==="?",stop=unwrap?before(raw,5,"else"):raw.length-Number(attempt);
    const init=value(raw.slice(unwrap?5:2,stop)),t=init.type;
    if(attempt&&ctx.unit)throw SyntaxError("try in unit callback");
    if(attempt||unwrap){
      if(t.name!=="Option"||t.binding||t.borrow||t.args[0].name==="Option"||!t.args[0].binding)
        throw SyntaxError("unsupported try type");
      let guard=ctx.iterable?"return [];":"return null;";
      if(unwrap){
        builtin("Some");
        if(raw[3]!==")"||raw[stop+1]!=="{"||groupEnd(raw,stop+1)!==raw.length)
          throw SyntaxError("invalid let-else");
        guard="{\n"+exit(raw.slice(stop+2,-1),ctx,loop)+"\n}";
      }
      lines.push("let "+id+" = "+init.text+";","if ("+id+" === null) "+guard);
      bind(ctx,name,t.args[0],id);
    }else{
      if(!t.binding&&t.name==="Option"&&!t.borrow&&t.args[0].name==="string"){
        lines.push("let "+id+" = "+init.text+";");
        bind(ctx,name,t,id);
        continue;
      }
      if(!t.binding||!t.borrow&&!copied(t))throw SyntaxError("expected borrowed or copy initializer");
      lines.push("let "+id+" = "+init.text+";");
      bind(ctx,name,t,id);
    }
  }
  return i;
}
