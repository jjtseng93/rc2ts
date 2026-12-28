// Constructors for Diagnostic derives and their enum variants. Keep the
// original payload and spans, including secondary labels and bool guards,
// so the context can defer emission.
import {parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type Declaration} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import {visibility} from "./use";

function template(src:string,types:Map<string,string>,enums:ReadonlyMap<string,string>){
  const pieces:Row=[];
  let i=0;
  for(const m of src.matchAll(/\{(?:\$(\w+)|"([^"]*)")\}/g)){
    const before=src.slice(i,m.index);
    need(!/[{}]/.test(before),"unsupported diagnostic format");
    if(before)pieces.push(JSON.stringify(before));
    if(m[1]){
      const ty=types.get(m[1]);need(ty&&ty!=="Span","unknown message argument "+m[1]);
      const lookup=enums.get(ty);
      if(lookup){pieces.push(lookup+"(payload."+m[1]+")");}
      else pieces.push("payload."+m[1]+(ty==="AttrPath"?".to_string()":ty==="string"?"":".toString()"));
    }else pieces.push(JSON.stringify(m[2]));
    i=m.index!+m[0].length;
  }
  const tail=src.slice(i);need(!/[{}]/.test(tail),"unsupported diagnostic suffix");
  if(tail)pieces.push(JSON.stringify(tail));
  return pieces.join(" + ")||'""';
}
// A single materialized layout prevents a mixed diagnostic sink from
// crossing the native compiler's union-of-object-shapes limit. Keep the
// discriminant and payload type for each individual constructor.
const layout=(extended:boolean)=>`class Notice<K extends string,T> {
    constructor(
        readonly kind: K, readonly diag: string, readonly payload: T,
        readonly help?: string | null, readonly note?: string | null,
        readonly primary_span?: Span, readonly labels?: readonly { span: Span; label: string }[]${extended?`,
        readonly suggestion?: { span: Span; message: string; code: string; applicability: string },
        readonly span_note?: { span: Span; message: string },
        readonly warning?: string | null`:""}
    ) {}
}`;

function build(id:string,attrs:Row[],body:Row|undefined,shared:{extended:boolean}|undefined,enums:ReadonlyMap<string,string>){
  const types=new Map<string,string>(),metadata=attrs.map(a=>({a,field:""}));
  if(body)for(const row of parts(body)){
    const {attrs,end}=attributes(row),pos=visibility(row,end).end,name=typeName(row[pos]);
    const ty=row.slice(pos+2).join("");
    need(row[pos+1]===":"&&!types.has(name)&&(enums.has(ty)||["Span","Symbol","bool","usize","AttrPath","&'staticstr","String"].includes(ty)),"invalid diagnostic field");
    types.set(name,ty==="&'staticstr"||ty==="String"||ty==="Symbol"?"string":ty);
    for(const a of attrs)metadata.push({a,field:name});
  }
  const fields=new Map<string,string>([["kind",JSON.stringify(id)]]),labels:Row=[];
  for(const {a,field} of metadata){
    const key=a[0],ty=field?types.get(field):undefined;
    if(key==="primary_span"){
      need(a.length===1&&ty==="Span"&&!fields.has(key),"duplicate primary span");
      fields.set(key,"payload."+field);continue;
    }
    const s=stringToken(a[2]??"");
    if(key==="suggestion"){
      const code=stringToken(a[6]??""),applicability=stringToken(a[10]??"");
      need(ty==="Span"&&s!==undefined&&shape(a,'suggestion('+a[2]+',code='+a[6]+',applicability='+a[10]+')')&&
        code!==undefined&&applicability!==undefined&&!fields.has(key),"invalid suggestion");
      fields.set(key,"{ span: payload."+field+", message: "+template(s,types,enums)+", code: "+template(code,types,enums)+
        ", applicability: "+JSON.stringify(applicability)+" }");
      continue;
    }
    need(a.length===4&&a[1]==="("&&a[3]===")"&&s!==undefined,"unsupported diagnostic annotation");
    const expr=template(s,types,enums);
    if(key==="label"){
      need(ty==="Span","label requires a span");
      labels.push("{ span: payload."+field+", label: "+expr+" }");continue;
    }
    if(key==="note"&&ty==="Span"){
      need(!fields.has("span_note"),"duplicate note");
      fields.set("span_note","{ span: payload."+field+", message: "+expr+" }");
      continue;
    }
    need(["diag","help","note","warning"].includes(key)&&!fields.has(key)&&(!field||ty==="bool"&&key!=="diag"),"unsupported diagnostic field modifier");
    fields.set(key,field?"payload."+field+" ? "+expr+" : null":expr);
  }
  need(fields.has("diag"),"missing diagnostic annotation");
  if(labels.length)fields.set("labels","["+labels.join(", ")+"]");
  if(body)fields.set("payload","payload");
  const params=["kind","diag","payload","help","note","primary_span","labels","suggestion","span_note","warning"];
  while(!fields.has(params.at(-1)!)&&params.length>3)params.pop();
  if(shared&&params.length>7)shared.extended=true;
  const expression=shared?"new Notice("+params.map(id=>fields.get(id)??"undefined").join(", ")+")":
    "{\n"+indent([...fields].map(([k,v])=>k===v?k:k+": "+v).join(",\n"))+"\n} as const";
  if(!body)return expression;
  const fieldsType=[...types].map(([name,t])=>name+": "+t).join("; ");
  return "(payload: { "+fieldsType+" }) => ("+expression+")";
}

export function choiceDiagnostics(items:Map<string,Declaration>,names:Row,enums:ReadonlyMap<string,string>=new Map()){
  const shared=names.length>1?{extended:false}:undefined,lines:Row=[],events:Row=[];
  for(const name of names){
    const d=items.get(typeName(name));
    need(d?.attrs[0]&&(shape(d.attrs[0],"derive(Diagnostic)")||shape(d.attrs[0],"derive(Diagnostic,Clone,Copy)")),"invalid diagnostic derive "+name);
    const r=d.row.slice(d.start),unit=r[2]===";"&&r.length===3;
    need(r[1]===name&&(unit||r[2]==="{"&&groupEnd(r,2)===r.length),"unsupported diagnostic layout");
    if(r[0]==="struct"){
      lines.push("export const "+name+" = "+build(name,d.attrs.slice(1),unit?undefined:r.slice(3,-1),shared,enums)+";");
      events.push(unit?"typeof "+name:"ReturnType<typeof "+name+">");
    }else{
      need(r[0]==="enum"&&!unit&&d.attrs.length===1,"expected enum diagnostic");
      const cases=parts(r.slice(3,-1)).map(entry=>{
        const {attrs,end}=attributes(entry),key=typeName(entry[end]);
        need(entry[end+1]==="{"&&groupEnd(entry,end+1)===entry.length,"expected record case");
        return key+": "+build(name+"::"+key,attrs,entry.slice(end+2,-1),shared,enums);
      });
      lines.push("export const "+name+" = {\n"+indent(cases.join(",\n"))+"\n} as const;\nexport type "+name+
        " = ReturnType<typeof "+name+"[keyof typeof "+name+"]>;");
      events.push(name);
    }
  }
  if(shared)lines.unshift(layout(shared.extended));
  return lines.join("\n\n")+"\n\nexport type Event =\n    | "+events.join("\n    | ")+";\n";
}
