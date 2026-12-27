// Local Rust enum values used as typed match inputs. Fieldless numeric
// discriminants are kept verbatim when exactly representable, while payload
// cases retain a distinct tag and their original data.
import {integer,wordLiteral,width,type WordBindings} from "./host-word-expr";
import {metadataAttribute} from "./item-attributes";
import {outside,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,typeName,variants} from "./record-fields";
import {attributes} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";

function literal(token:string){
  const text=stringToken(token);
  if(text===undefined)throw SyntaxError("expected static string");
  return JSON.stringify(text);
}
export function enumBlock(row:Row,env:WordBindings,names:Set<string>){
  const out:Row=[];
  const numbers=new Map<string,Set<string>>(),tags=new Map<string,Map<string,string>>(),functions=new Map<string,string>();
  function value(tokens:Row,type:string):string{
    const [owner,sep,key]=tokens;
    if(owner!==type||sep!=="::")throw SyntaxError("enum constructor mismatch");
    if(numbers.get(owner)?.has(key)&&tokens.length===3)return owner+"."+key;
    const field=tags.get(owner)?.get(key);
    if(field===""&&tokens.length===3)return owner+"."+key;
    if(!field||tokens[3]!=="("||groupEnd(tokens,3)!==tokens.length)throw SyntaxError("invalid enum payload");
    return owner+"."+key+"("+value(tokens.slice(4,-1),field)+")";
  }
  for(let i=0;i<row.length;){
    if(row[i].startsWith("//")){out.push(row[i++]);continue;}
    if(row[i]==="assert_eq"){
      const next=outside(row,";",i);
      if(row[i+1]!=="!"||row[i+2]!=="("||groupEnd(row,i+2)!==next||next===row.length)throw SyntaxError("invalid enum assertion");
      const args=parts(row.slice(i+3,next-1)),[call,result]=args,fn=call?.[0],box=call?.[2];
      const expected=functions.get(fn);
      if(!expected||args.length!==2||result.length!==1||call[1]!=="("||groupEnd(call,1)!==call.length||
        env.imports.get(box)!=="black_box"||call[3]!=="("||groupEnd(call,3)!==call.length-1||call[4]!=="&")
        throw SyntaxError("invalid borrowed enum call");
      const pass=env.use("black_box",box)+"("+value(call.slice(5,-2),expected)+")";
      out.push(env.use("assert_eq")+"("+fn+"("+pass+"), "+literal(result[0])+");");
      i=next+1;
      continue;
    }
    const {attrs,end:start}=attributes(row,i);
    let repr="";
    for(const attr of attrs){
      if(metadataAttribute(attr))continue;
      if(repr||!shape(attr,"repr(@type)")||!integer.test(attr[2])||!env.scope.primitive(attr[2]))throw SyntaxError("unsupported local representation");
      repr=attr[2];
    }
    const open=row.indexOf("{",start),name=typeName(row[start+1]);
    if(open<0||names.has(name)||name==="ReturnType")throw SyntaxError("invalid local declaration");
    names.add(name);
    const end=groupEnd(row,open),body=row.slice(open+1,end-1);
    if(row[start]==="enum"&&open===start+2){
      if(repr){
        const keys=new Set<string>(),values=new Set<bigint>(),entries:Row=[];
        for(const entry of parts(body)){
          const key=memberName(entry[0]),n=wordLiteral(entry.slice(2));
          if(entry[1]!=="="||!n||keys.has(key))throw SyntaxError("invalid enum member");
          const v=width(n,repr).literal!;
          if(values.has(v)||!Number.isSafeInteger(Number(v)))throw SyntaxError("invalid or inexact discriminant");
          keys.add(key);values.add(v);
          entries.push(key+" = "+v);
        }
        if(!keys.size)throw SyntaxError("expected enum members");
        numbers.set(name,keys);
        out.push("enum "+name+" { "+entries.join(", ")+" }");
      }else{
        const fields=new Map<string,string>(),entries:Row=[],types:Row=[];
        for(const [key,v] of variants(body)){
          const field=v.tuple?.[0]?.[0];
          if(v.fields||v.tuple&&(v.tuple.length!==1||v.tuple[0].length!==1||!field||!numbers.has(field)&&!tags.has(field)))
            throw SyntaxError("unsupported enum payload");
          fields.set(key,field??"");
          const obj="({tag:"+JSON.stringify(key)+(field?", value":"")+"} as const)";
          entries.push(key+": "+(field?"(value:"+field+")=>":"")+obj);
          const t="typeof "+name+"."+key;
          types.push(field?"ReturnType<"+t+">":t);
        }
        tags.set(name,fields);
        out.push("const "+name+" = { "+entries.join(", ")+" };","type "+name+" = "+types.join(" | ")+";");
      }
    }else{
      const sig=shape(row.slice(start,open),"fn @fn(@arg:&@type)->&'static str");
      const fields=sig&&tags.get(sig.type);
      if(repr||!sig||!fields||!env.scope.primitive("str")||body[0]!=="match"||body[1]!==sig.arg||body[2]!=="{"||
         groupEnd(body,2)!==body.length)throw SyntaxError("unsupported enum match");
      const missing=new Set(fields.keys()),cases:Row=[];
      for(const arm of parts(body.slice(3,-1))){
        const key=arm[2],pattern=fields.get(key)?"@type::@key(_)=>":"@type::@key=>";
        if(!missing.delete(key)||!shape(arm.slice(0,-1),pattern,{type:sig.type,key}))throw SyntaxError("invalid enum pattern");
        cases.push("case "+JSON.stringify(key)+": return "+literal(arm.at(-1)!)+";");
      }
      if(missing.size)throw SyntaxError("nonexhaustive enum match");
      functions.set(name,sig.type);
      const arg=typeName(sig.arg);
      out.push("function "+name+"("+arg+": "+sig.type+"):string {\n    switch("+arg+".tag){\n"+indent(indent(cases.join("\n")))+"\n    }\n}");
    }
    i=end;
  }
  return out.join("\n");
}
