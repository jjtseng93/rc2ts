// Unit variants used as values with inherent text accessors. The discriminant
// is a numeric enum, wrapped to preserve the receiver of each method.
import {matchArms,parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {Declaration} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

function text(expr:Row,constants:Set<string>):string{
  if(expr[0]==="{"&&groupEnd(expr,0)===expr.length)return text(expr.slice(1,-1),constants);
  need(expr.length===1,"expected a text arm");
  if(constants.has(expr[0]))return expr[0];
  const s=stringToken(expr[0]);need(s!==undefined,"expected a string literal");
  return JSON.stringify(s);
}
export function choiceText(d:Declaration,block:Declaration){
  const row=d.row.slice(d.start),id=typeName(row[1]),body=block.row.slice(block.start);
  need(d.attrs.length===1&&shape(d.attrs[0],"derive(Copy,Clone)")&&row.slice(0,3).join(" ")==="enum "+id+" {"&&
    !block.attrs.length&&body.slice(0,3).join(" ")==="impl "+id+" {","expected a text enum");
  const values=new Set<string>(),methods=new Set<string>(),ts:Row=["constructor(readonly value: Self) {}"],entries:Row=[];
  for(const v of parts(row.slice(3,-1))){
    need(v.length===1&&!values.has(v[0]),"duplicate text variant");
    const name=memberName(v[0]);values.add(name);
    entries.push(name+": new "+id+"Value(Self."+name+"),");
  }
  for(const m of members(body,2)){
    const r=m.row.slice(m.start),open=top(r,"{");
    const h=shape(r.slice(0,open),"fn @method(self)->&'static str");
    need(!m.attrs.length&&h&&!methods.has(h.method),"unsupported text accessor");
    const method=memberName(h.method),lines:Row=[],constants=new Set<string>();
    methods.add(method);
    let i=open+1;
    while(r[i]==="const"){
      const end=top(r,";",i),c=shape(r.slice(i,i+6),"const @key:&str=");
      need(c&&!constants.has(c.key)&&c.key!==id,"invalid local text constant");
      lines.push("const "+typeName(c.key)+" = "+text(r.slice(i+6,end),constants)+";");
      constants.add(c.key);i=end+1;
    }
    need(r.slice(i,i+3).join(" ")==="match self {"&&groupEnd(r,i+2)===r.length-1,"expected match self");
    const seen=new Set<string>(),branches:Row=[];
    for(const {pattern,value} of matchArms(r.slice(i+3,-2))){
      for(const arm of parts(pattern,"|")){
        const key=shape(arm,"Self::@name")?.name;
        need(key&&values.has(key)&&!seen.has(key),"unexpected unit arm");
        seen.add(key);branches.push("case Self."+key+":");
      }
      branches[branches.length-1]+=" return "+text(value,constants)+";";
    }
    need(seen.size===values.size,"incomplete text choice");
    lines.push("switch (this.value) {\n"+indent(branches.join("\n"))+"\n}");
    ts.push(method+"(): string {\n"+indent(lines.join("\n"))+"\n}");
  }
  return {id,values,methods,ts:"enum Self { "+[...values].join(", ")+" }\nclass "+id+"Value {\n"+indent(ts.join("\n"))+"\n}\nexport type "+id+" = "+id+"Value;\nexport const "+id+" = {\n"+indent(entries.join("\n"))+"\n} as const;\n"};
}
