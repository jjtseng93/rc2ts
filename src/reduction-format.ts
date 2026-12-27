// A formatting closure may destructure a borrowed record and map its
// unit enum to a char. Render placeholders as ordinary TS interpolations
// only after validating their binding and the exact Rust formatting mode.
import {outside,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import type {Inputs} from "./reduction-inputs";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

function format(text:string,bindings:Map<string,string>){
  const source=stringToken(text);
  need(source!==undefined,"dynamic format");
  let result="`";
  for(let i=0;i<source.length;){
    const ch=source[i];
    if(ch==="{"||ch==="}"){
      if(source[i+1]===ch){result+=ch;i+=2;continue;}
      const end=source.indexOf("}",i+1),key=source.slice(i+1,end),code=bindings.get(key);
      need(ch==="{"&&end>i&&code!==undefined,"invalid format placeholder");
      result+="${"+code+"}";i=end+1;
    }else{
      result+=(ch==="`"||ch==="\\"||ch==="$"&&source[i+1]==="{"?"\\":"")+ch;i++;
    }
  }
  return result+"`";
}

export function formatRows(c:Inputs,body:Row,table:string,key:string,arg:string){
  const first=outside(body,";"),open=body.indexOf("{",body.indexOf("|",body.indexOf("|")+1));
  const h=shape(body.slice(0,open),"let @f=|&@type{@n,@op}|");
  need(h&&open>0&&groupEnd(body,open)===first,"unsupported row formatter");
  const rec=c.records.get(h.type);
  need(rec&&rec.fields.size===2&&rec.fields.get(h.n)?.type.join("")===rec.key&&
    rec.fields.get(h.op)?.type.join("")===c.p.op,"incompatible format fields");
  const fn=typeName(h.f),n=typeName(h.n),op=typeName(h.op),split=outside(body,";",open+1);
  const selector=shape(body.slice(open+1,open+6),"let @target=match @op",{op});
  const brace=open+6;
  need(selector&&body[brace]==="{"&&groupEnd(body,brace)===split,"expected enum match");
  const arms=parts(body.slice(brace+1,split-1),true),keys=new Set(c.p.keys);
  const branches=arms.map(r=>{
    const choice=shape(r.slice(0,-1),"@op::@variant=>",{op:c.p.op});
    const literal=r.at(-1)!;
    need(choice&&keys.delete(choice.variant)&&literal.startsWith("'")&&literal.endsWith("'"),"unsupported format arm");
    const ch=decodeRustString(literal.slice(1,-1));
    need([...ch].length===1,"expected one Unicode scalar");
    return {value:c.p.op+"."+choice.variant,char:JSON.stringify(ch)};
  });
  need(!keys.size&&branches.length>=2,"missing enum branch");
  let ternary=branches.at(-1)!.char;
  for(let j=branches.length-2;j>=0;j--)ternary=op+" === "+branches[j].value+" ? "+branches[j].char+" : "+ternary;
  const target=selector.target===op?op+"_":typeName(selector.target);
  need(shape(body.slice(split+1,split+4),"format!(")&&body[split+5]===")"&&split+7===first&&target!==n,"expected format return");
  const item=format(body[split+4],new Map([[selector.target,target],[n+":?",n]]));
  const rest=body.slice(first+1),nested=rest.indexOf("{");
  const map=shape(rest.slice(0,nested),"@arg.@field.indices().map(|@i|",{arg});
  const storage=map&&c.records.get(table)?.fields.get(map.field);
  need(storage&&map&&shape(storage.type,"IndexVec<@k,Vec<@t<@k>>>",{t:h.type,k:c.records.get(table)!.key}),"unknown row vector");
  const end=groupEnd(rest,nested),seq=rest.slice(nested+1,end-1);
  need(shape(rest.slice(end),").collect()"),"incomplete mapping");
  const a=outside(seq,";"),b=outside(seq,";",a+1);
  const copy=shape(seq.slice(0,a),"let mut @rows=@arg.@field[@i].iter().collect::<Vec<_>>()",{arg,field:map.field,i:map.i});
  need(copy&&shape(seq.slice(a+1,b),"@rows.sort_by_key(|@x|@x.@field.index())",{rows:copy.rows,field:h.n}),"unsupported sort projection");
  const tail=seq.slice(b+1),template=tail[3],sep=stringToken(tail.at(-3)??"");
  tail[3]="text";tail[tail.length-3]="sep";
  need(sep!==undefined&&shape(tail,"format!(text,@rows.into_iter().map(@fn).join(sep))",{rows:copy.rows,fn}),"unsupported join");
  const rows=typeName(copy.rows),i=typeName(map.i);
  need(new Set([i,rows,arg,fn]).size===4,"overlapping row bindings");
  const join="join("+rows+", "+fn+", "+JSON.stringify(sep)+")";
  const rendered=format(template,new Map([[i+":?",i],["",join]])),data=arg+"."+map.field;
  return ["let "+fn+" = ({ "+n+", "+op+" }: "+h.type+"<"+key+">) => {",
    indent("let "+target+" = "+ternary+";\nreturn "+item+";"),"};",
    "return "+data+".data.map((_, "+i+") => {",
    indent(["let "+rows+" = "+data+".at("+i+" as "+key+").slice();",
      rows+".sort((a, b) => a."+h.n+" - b."+h.n+");","return "+rendered+";"].join("\n")),"});"].join("\n");
}
