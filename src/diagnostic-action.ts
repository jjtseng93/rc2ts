import type {Captures} from "./choice-head";
import type {DiagnosticSchema,RecordLayout} from "./diagnostic-schema";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {need} from "./traversal-model";

const q=JSON.stringify;
export function text(t:Row){
  const s=t.length===1?stringToken(t[0]):undefined;
  need(s!==undefined,"expected literal diagnostic");
  return s;
}
export const msg=(t:Row)=>"msg("+q(text(t))+")";
export function record(model:DiagnosticSchema,a:Captures,kind:"enum"|"struct"){
  const b=model.records.get(a.name[0]);
  need(b?.kind===kind&&!b.derive,"expected manually implemented "+a.name);
  return b;
}
export function members(b:RecordLayout,a:Captures,expected:Record<string,string>){
  const fields=b.payloads[0].fields,seen=new Set<string>();
  for(const [key,ty] of Object.entries(expected)){
    const name=a[key][0],f=fields.get(name);
    need(!seen.has(name)&&f?.raw===ty,"expected "+b.name+"."+name+": "+ty);
    seen.add(name);
  }
  need(seen.size===fields.size,"unhandled fields of "+b.name);
}
export function implementation(b:RecordLayout,signature:string,lines:Row){
  return "export function "+b.name+"_"+signature+" {\n"+indent(lines.join("\n"))+"\n}";
}
