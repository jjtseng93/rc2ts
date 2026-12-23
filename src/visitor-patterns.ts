// Decode destructuring and or-patterns from the field declarations. A
// borrow of a record propagates to each matched binding, including the
// tuple slots of an enum reached through a type alias.
import {parametersAt,parts,type Row} from "./item-syntax";
import {decl,formals} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName,variants} from "./record-fields";
import type {VisitorSchema} from "./visitor-schema";
import type {RecordBinding} from "./record-index";
import {matchRows} from "./record-repetitions";
import {groupEnd} from "./rust";
import {outside} from "./visitor-syntax";

export type Value={type:Row;code:string;mutable?:boolean};
export type Locals=Map<string,Value>;
export const plain=(type:Row)=>type[0]!=="&"?type:type.slice(type[1]==="'"?3:1);
export function expectType(v:Value,type:Row){
  if(v.type.join(" ")!==type.join(" "))throw SyntaxError("visitor expected "+type.join("")+", found "+v.type.join(""));
  return v;
}
export function local(env:Locals,name:string,value:Value){
  const id=typeName(name);
  env.set(id,value);
  return id;
}

function fields(b:RecordBinding){
  return decl(b).row.slice(formals(b).end+1,-1);
}

export function layout(choices:ReturnType<typeof variants>){
  // Uniform tuples can use .data, heterogeneous payloads benefit from
  // separate property names for the native compiler's type tracking.
  const widths=new Set([...choices.values()].map(c=>c.tuple?.length));
  return widths.size===1&&!widths.has(undefined)&&!widths.has(1)?"Cases":"NamedCases";
}

export function visitorPatterns(schema:VisitorSchema){
  function aggregate(input:Value,kind:string){
    const t=plain(input.type),b=schema.select(t[0],kind);
    if(!b||b.kind!==kind)throw SyntaxError("expected a visitor "+kind+" "+t.join(""));
    return b;
  }
  function field(input:Value,key:string){
    const b=aggregate(input,"struct"),slot=recordFields(fields(b)).get(key);
    if(slot?.vis!=="pub")throw SyntaxError("unknown visitor field "+key);
    return {type:slot.type,code:input.code+"."+typeName(key)};
  }
  function pattern(row:Row,input:Value,env:Locals){
    const b=aggregate(input,"struct"),remaining=recordFields(fields(b));
    if(row[0]!==b.name||row[1]!=="{"||groupEnd(row,1)!==row.length)throw SyntaxError("visitor pattern type");
    const selected:Row=[];
    for(const part of parts(row.slice(2,-1))){
      const [key,sep,id]=part,name=id??key;
      if(!remaining.delete(key)||part.length!==1&&(part.length!==3||sep!==":"))throw SyntaxError("visitor pattern field");
      if(name==="_")continue;
      const {type}=field(input,key);
      const code=typeName(name);
      local(env,name,{code,type:input.type[0]==="&"?["&",...type]:type});
      selected.push(key===code?key:key+": "+code);
    }
    if(remaining.size||!selected.length)throw SyntaxError("incomplete visitor destructuring");
    return "let { "+selected.join(", ")+" } = "+input.code+";";
  }
  function enumData(input:Value){
    const type=plain(input.type),alias=schema.select(type[0]);
    const target=alias?.kind==="type"?decl(alias).row.slice(formals(alias).end+1,-1):type;
    const b=aggregate({type:target,code:input.code},"enum");
    const choices=variants(fields(b)),named=layout(choices)==="NamedCases";
    const args=parametersAt(target,1).params,bindings=new Map(formals(b).params.map((p,i)=>[p[0],args[i]]));
    if(bindings.size!==args.length)throw SyntaxError("enum type parameters");
    const key=named?"kind":"tag",discriminant=input.code+"."+key;
    function arm(row:Row){
      const [id,sep,name,open]=row,v=choices.get(name);
      if(id!==b.name||sep!=="::"||!v||open&&groupEnd(row,3)!==row.length)
        throw SyntaxError("unverified visitor variant "+name);
      const values=new Map<string,Value>(),ids:Row=[],payload=input.code+"."+(named?typeName(name):"data");
      const slots=parts(row.slice(4,-1));
      if(v.fields){
        if(open!=="{"||v.fields.size!==slots.length)throw SyntaxError("partial variant record");
        const keys=new Set(v.fields.keys());
        for(const part of slots)if(part.length!==3||part[1]!==":"||part[2]!=="_"||!keys.delete(part[0]))
          throw SyntaxError("expected an ignored variant field");
      }else if(v.tuple){
        if(open!=="("||slots.length!==v.tuple.length)throw SyntaxError("invalid visitor tuple");
        for(const [i,p] of slots.entries()){
          if(p.length!==1)throw SyntaxError("unsupported nested variant binding");
          if(p[0]==="_"){ids.push("");continue;}
          const id=typeName(p[0]),slot=v.tuple[i],actual=slot.length===1?bindings.get(slot[0])??slot:slot;
          if(values.has(id))throw SyntaxError("duplicate enum binding");
          const type=input.type[0]==="&"?["&",...actual]:actual;
          values.set(id,{type,code:payload+(slots.length===1?"":"["+i+"]")});
          ids.push(id);
        }
      }else if(open)throw SyntaxError("unexpected enum payload");
      return {name,payload,ids,values};
    }
    return {choices,discriminant,arm,named};
  }

  function guard(row:Row,input:Value,env:Locals){
    const e=enumData(input),v=e.arm(row);
    if(!v.values.size)throw SyntaxError("empty variant binding");
    for(const [id,value] of v.values)local(env,id,{type:value.type,code:id});
    const ids=v.ids.length===1?v.ids[0]:"["+v.ids.join(", ")+"]";
    return "if ("+e.discriminant+" !== "+JSON.stringify(v.name)+') throw Error("unexpected variant");\n'+
      "let "+ids+" = "+v.payload+";";
  }

  function match(block:Row,input:Value,env:Locals,emit:(row:Row,env:Locals)=>string){
    const e=enumData(input),seen=new Set<string>(),lines:Row=[];
    const groups=matchRows(["match","{",...block,"}"],1,true);
    if(!groups?.length)throw SyntaxError("empty visitor match");
    // A one-field named variant is also the discriminant. Direct checks
    // let the native compiler follow the payload through a vector which
    // has previously been filtered in place.
    const keys=e.named&&groups.length===e.choices.size&&
      [...e.choices.values()].every(v=>v.tuple?.length===1&&!(v.name in Object.prototype));
    for(const [i,{pattern,expr}] of groups.entries()){
      const cases:ReturnType<typeof e.arm>[]=[],inner=new Map(env),body:Row=[];
      for(let at=0;at<pattern.length;){
        const end=outside(pattern,"|",at),v=e.arm(pattern.slice(at,end));
        if(seen.has(v.name))throw SyntaxError("duplicate visitor arm");
        seen.add(v.name);
        if(!keys)lines.push("case "+JSON.stringify(v.name)+":");
        cases.push(v);
        at=end+1;
      }
      const first=cases[0].values;
      if(cases.some(v=>v.values.size!==first.size))throw SyntaxError("mismatched visitor bindings");
      const head=cases[0];
      const tuple=!e.named&&head.ids.length>1&&first.size&&cases.every(v=>v.ids.join()===head.ids.join());
      for(const [id,value] of first){
        const labels=cases.map(v=>{
          const slot=v.values.get(id);
          if(!slot)throw SyntaxError("missing visitor binding");
          return {name:v.name,code:expectType(slot,value.type).code};
        });
        const distinct=labels.some(({code})=>code!==value.code);
        if(tuple){
          if(input.code===id)throw SyntaxError("shadowed tuple input");
          local(inner,id,{type:value.type,code:id});
        }
        else if(distinct||cases.length===1&&expr.includes("if")){
          const code=labels.map((v,j)=>j===labels.length-1?v.code:e.discriminant+" === "+JSON.stringify(v.name)+" ? "+v.code).join(" : ");
          body.push("let "+id+" = "+code+";");
          local(inner,id,{type:value.type,code:id});
        }else local(inner,id,value);
      }
      if(tuple)body.push("let ["+head.ids.join(", ")+"] = "+head.payload+";");
      const actions=emit(expr,inner);
      if(actions)body.push(actions);
      if(keys){
        lines.push("if ("+JSON.stringify(head.name)+" in "+input.code+") {\n"+indent(body.join("\n"))+"\n}");
        continue;
      }
      if(i!==groups.length-1)body.push("break;");
      const label=lines.pop()!,text=body.join("\n");
      lines.push(label+(text.includes("\n")||text.includes("let ")?" {\n"+indent(text)+"\n}":text?" "+text:" {}"));
    }
    if(seen.size!==e.choices.size)throw SyntaxError("incomplete visitor match");
    if(keys)return lines.join(" else ");
    return "switch ("+e.discriminant+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  return {pattern,guard,field,match};
}
