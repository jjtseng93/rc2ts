// The caller owns the diagnostic context. Its runtime templates are literal
// types, checked against each configured derive, including help/note text.
// Keep the parameter separate so emit_err controls formatting and emission.
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function diagnosticInput(b:RecordBinding){
  const {row,start,attrs}=decl(b),id=typeName(b.name);
  const unit=shape(row.slice(start),"struct "+id+";");
  need(b.kind==="struct"&&shape(attrs[0]??[],"derive(Diagnostic)")&&
    (unit||shape(row.slice(start),"struct "+id+" {pub name:Symbol,}")&&b.owner.find(["Symbol"])?.symbolType),
    "unsupported diagnostic record");
  const fields=['readonly kind: '+JSON.stringify(id)],used=new Set<string>();
  for(const attr of attrs.slice(1)){
    const key=attr[0],message=stringToken(attr[2]??"");
    need(["diag","note","help"].includes(key)&&!used.has(key)&&attr.length===4&&attr[1]==="("&&
      attr[3]===")"&&message!==undefined&&!/[{}]/.test(unit?message:message.replaceAll("{$name}","")),
      "unsupported diagnostic attribute");
    used.add(key);
    fields.push("readonly "+key+": "+JSON.stringify(message));
  }
  need(used.has("diag"),"missing diagnostic message");
  return {unit:!!unit,field:"    readonly "+id+": { "+fields.join("; ")+" };",
    event:'{ template: Diagnostics["'+id+'"]'+(unit?"":"; name: string")+' }'};
}
