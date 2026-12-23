import type {CountIntrinsics} from "./host-word-control";
import {parts,type Row} from "./item-syntax";
import {wordLiteral} from "./host-word-expr";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {Groups} from "./source-groups";

const wide=/^[ui](64|128)$/;
const block=(lines:Row)=>"{\n"+indent(lines.join("\n"))+"\n}";

function returned(row:Row){
  const value=wordLiteral(row);
  if(value?.literal===undefined||value.type&&value.type!=="i32"||BigInt.asIntN(32,value.literal)!==value.literal)
    throw SyntaxError("expected an i32 return");
  return "return "+value.code.slice(0,-1)+";";
}

// A suffix or explicit annotation fixes the width before a pattern is
// interpreted. Keep every value in BigInt space, including small keys.
function literal(row:Row,expected?:string){
  const value=wordLiteral(row),type=expected||value?.type;
  if(!type||!wide.test(type)||value?.literal===undefined||value.type&&value.type!==type)
    throw SyntaxError("expected a wide integer literal");
  const signed=type.startsWith("i"),fit=signed?BigInt.asIntN:BigInt.asUintN;
  if(!signed&&value.negative||fit(Number(type.slice(1)),value.literal)!==value.literal)
    throw SyntaxError("out of range for "+type);
  const code=value.code+(value.type?" as "+type:"");
  return {type,code,value:value.literal};
}

function select(g:Groups,name:string,type:string,group:string){
  const lines:Row=[],seen=new Set<bigint>();
  let fallback=false;
  for(const arm of parts(g.body(group),true)){
    let i=0;
    while(arm[i]?.startsWith("//"))lines.push(arm[i++]);
    if(!arm.length)throw SyntaxError("missing integer arm");
    if(i===arm.length)continue;
    const arrow=arm.indexOf("=>",i);
    if(fallback||arrow<=i)throw SyntaxError("unverified integer pattern");
    let label:string;
    fallback=arrow===i+1&&arm[i]==="_";
    if(fallback)label="default";
    else{
      const key=literal(arm.slice(i,arrow),type);
      if(seen.has(key.value))throw SyntaxError("duplicate integer pattern");
      seen.add(key.value);
      label="case "+key.code;
    }
    const armBody=arm.slice(arrow+1);
    if(armBody[0]==="return")lines.push(label+": "+returned(armBody.slice(1)));
    else if(armBody.length===1&&armBody[0].startsWith("(")&&!g.body(armBody[0]).length)
      lines.push(label+": break;");
    else throw SyntaxError("unsupported integer match arm");
  }
  if(!fallback)throw SyntaxError("expected a final wildcard");
  return "switch ("+name+") "+block(lines);
}

export function wideMatches(g:Groups,row:Row,reserved:ReadonlySet<string>,types:Set<string>,intrinsics:CountIntrinsics){
  if(!row.includes("match")||!g.flat(row).some(t=>wide.test(t)||/^\d[\da-fA-F_xob]*[ui](64|128)$/.test(t)))return;
  const bindings=new Map<string,{type:string;constant:boolean}>();
  function input(values:Row,constant:boolean,expected?:string):{code:string;type:string}{
    if(values.length===1){
      const local=bindings.get(values[0]);
      if(local){
        if(expected&&local.type!==expected||constant&&!local.constant)throw SyntaxError("invalid wide integer source");
        return {code:values[0],type:local.type};
      }
    }
    if(!constant&&values.length===2&&values[1].startsWith("(")){
      const name=typeName(values[0]);
      if(reserved.has(name)||bindings.has(name))throw SyntaxError("shadowed intrinsic");
      intrinsics.box(name);
      const x=input(g.body(values[1]),false,expected);
      return {type:x.type,code:name+"("+x.code+")"};
    }
    return literal(values,expected);
  }
  function statements(start:number):string{
    const lines:Row=[];
    for(let i=start;i<row.length;){
      const key=row[i];
      if(key.startsWith("//")){lines.push(key);i++;continue;}
      if(key==="match"&&row[i+2]?.startsWith("{")){
        const name=typeName(row[i+1]),local=bindings.get(name);
        if(!local)throw SyntaxError("unknown integer scrutinee");
        lines.push(select(g,name,local.type,row[i+2]));
        i+=3;
        if(row[i]===";")i++;
      }else if(key==="let"||key==="const"){
        const name=typeName(row[i+1]),constant=key==="const",typed=row[i+2]===":";
        const expected=typed?row[i+3]:undefined,eq=i+(typed?4:2),end=row.indexOf(";",eq);
        if(reserved.has(name)||intrinsics.isBox(name)||constant&&!typed||row[eq]!=="="||end<0||wide.test(name))
          throw SyntaxError("invalid wide integer binding");
        const rhs=row.slice(eq+1,end),previous=bindings.get(name);
        if(previous){
          // A fresh lexical block keeps a shadowed let local to the
          // remaining statements. A self-reference would hit JS's TDZ.
          if(constant||previous.constant||g.flat(rhs).includes(name))
            throw SyntaxError("unsupported integer shadow");
          bindings.delete(name);
          lines.push(statements(i));
          return block(lines);
        }
        const value=input(rhs,constant,expected);
        types.add(value.type);
        bindings.set(name,{type:value.type,constant});
        lines.push(key+" "+name+(typed?": "+value.type:"")+" = "+value.code+";");
        i=end+1;
      }else{
        lines.push(returned(row.slice(i)));
        return block(lines);
      }
    }
    throw SyntaxError("missing integer result");
  }
  return statements(0);
}
