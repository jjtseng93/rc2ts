// Named payloads of Diagnostic / Subdiagnostic. Validate attributes against
// the actual imported derive, including every variant and every field helper.
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import {attributes,type Declaration,type RecordScope} from "./record-index";
import {types} from "./receiver-types";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export type Derive="Diagnostic"|"Subdiagnostic";
export type Rule={name:string;text?:string;code?:string;applicability?:string;style?:string};
export type Field={name:string;type:string;raw:string;inner:string;wrapper?:string;attrs:Rule[]};
export type Payload={name:string;fields:Map<string,Field>;attrs:Rule[]};
export type RecordLayout={
  name:string;kind:"enum"|"struct";derive?:Derive;debug:boolean;params:Row;payloads:Payload[];declaration:string;type:string;
};
const comment=(a:Row)=>attributeComment(["#","[",...a,"]"]);
const names=new Set(["diag","primary_span","subdiagnostic","context","label","note","help",
  "suggestion","suggestion_part","multipart_suggestion"]);
const style=new Map([["normal","ShowCode"],["verbose","ShowAlways"],["short","HideCodeInline"],
  ["hidden","HideCodeAlways"],["tool-only","CompletelyHidden"]]);
const applicability=new Map([["machine-applicable","MachineApplicable"],["maybe-incorrect","MaybeIncorrect"],
  ["has-placeholders","HasPlaceholders"],["unspecified","Unspecified"]]);
function literal(a:Row){
  const text=a.length===1?stringToken(a[0]):undefined;
  need(text!==undefined,"expected a diagnostic string");
  return text;
}
function helper(s:RecordScope,derive:Derive|undefined,row:Row){
  const name=row[0],out:Rule={name};
  need(derive&&names.has(name)&&s.derive?.(derive,name)?.id==="rustc_macros","unresolved diagnostic helper "+name);
  if(["primary_span","subdiagnostic","context"].includes(name)){
    need(row.length===1,"unexpected arguments to "+name);
    return out;
  }
  need(row[1]==="("&&groupEnd(row,1)===row.length,"malformed "+name);
  const p=parts(row.slice(2,-1));
  if(name!=="suggestion_part")out.text=literal(p.shift()??[]);
  const suggestion=name==="suggestion"||name==="multipart_suggestion";
  for(const part of p){
    const [key,eq,v]=part;
    need(eq==="="&&part.length===3&&!Object.hasOwn(out,key),"repeated or malformed diagnostic option");
    if(key==="code"&&name==="diag"){
      need(/^E\d{4}$/.test(v),"invalid diagnostic code");
      out.code=v;
    }else if(key==="code"&&["suggestion","suggestion_part"].includes(name))out.code=literal([v]);
    else if(suggestion&&key==="style"){
      out.style=style.get(literal([v]));
      need(out.style,"unknown suggestion style");
    }else if(suggestion&&key==="applicability"){
      out.applicability=applicability.get(literal([v]));
      need(out.applicability,"unknown applicability");
    }else throw SyntaxError("unsupported helper argument "+key);
  }
  if(name==="suggestion"||name==="suggestion_part")need(out.code!==undefined,"missing suggestion code");
  return out;
}
function generics(r:Row,i:number){
  const g=parametersAt(r,i),ids=g.params.map(p=>{
    if(p.length===2&&p[0]==="'")return "$"+typeName(p[1]);
    need(p.length===1,"unsupported generic diagnostic");
    return typeName(p[0]);
  });
  need(new Set(ids).size===ids.length,"duplicate diagnostic parameter");
  return {end:g.end,ids};
}

export class DiagnosticSchema{
  readonly records=new Map<string,RecordLayout>();
  readonly used=new Set<string>();
  constructor(readonly scope:RecordScope,rows:Declaration[],private readonly inProvider=false){
    for(const d of rows){
      const {row:r,start:i}=d,kind=r[i];
      need(d.vis==="crate"||d.vis==="pub","unexported diagnostic");
      need(kind==="enum"||kind==="struct","unsupported diagnostic item");
      const name=typeName(r[i+1]),{end,ids}=generics(r,i+2);
      const unit=kind==="struct"&&end+1===r.length&&r[end]===";"&&!ids.length;
      need(!this.records.has(name)&&(unit||r[end]==="{"&&groupEnd(r,end)===r.length),"invalid diagnostic "+name);
      const attr=d.attrs[0],derive=attr?.[2],debug=attr?.[4]==="Debug";
      if(debug)need(kind==="struct"&&!ids.length&&scope.prelude("Debug")&&!scope.macro(["Debug"])&&!scope.find(["Debug"]),
        "unsupported Debug derive");
      if(attr)need(attr[0]==="derive"&&attr.join("")==="derive("+derive+(debug?",Debug":"")+")"&&
        (derive==="Diagnostic"||derive==="Subdiagnostic"),"unexpected diagnostic attributes");
      this.records.set(name,{name,kind,debug,derive:derive as Derive|undefined,params:ids,payloads:[],declaration:"",
        type:name+(kind==="enum"&&derive?"Value":"")+types(ids)});
    }
    for(const d of rows)this.fill(d);
  }
  private type(row:Row,params:Row):string{
    need(row.length,"empty diagnostic field type");
    const raw=row.join("");
    if(raw==="String"){need(this.scope.prelude("String"),"shadowed String");return "string";}
    if(raw==="()")return "undefined";
    if(row[0]==="&"&&row[1]==="'"&&row[3]==="RustcPatCtxt"){
      need(row[4]==="<"&&row[5]==="'"&&row[2]===row[6],"invalid context lifetime");
      return this.type(row.slice(3),params);
    }
    if(row[0]==="&"&&row[1]==="'"&&row[3]==="str"&&row.length===4){
      need(this.scope.primitive("str")&&(row[2]==="static"||params.includes("$"+row[2])),"unbound string lifetime");
      this.used.add("str");
      return row[2]==="static"?"str":"str<$"+row[2]+">";
    }
    if(raw==="std::io::Error"){this.used.add("std");return "std.io.Error";}
    if(row.length===2&&row[0]==="'"){
      need(params.includes("$"+row[1]),"unbound lifetime");
      return "$"+row[1];
    }
    const id=typeName(row[0]),g=parametersAt(row,1);
    need(g.end===row.length,"unsupported field type "+raw);
    if(params.includes(id)&&!g.params.length)return id;
    const local=this.records.get(id);
    if(local){
      need(g.params.length===local.params.length&&g.params.every((p,i)=>(p[0]==="'")===local.params[i].startsWith("$")),
        "incorrect type arguments "+raw);
      return id+(local.kind==="enum"&&local.derive?"Value":"")+types(g.params.map(p=>this.type(p,params)));
    }
    const generic=["AssertKind","Ty","TyCtxt","DiagSymbolList","Option","Vec"].includes(id);
    const primitive=["bool","u64","usize","u128","i128"].includes(id);
    need(id==="RustcPatCtxt"?g.params.length===2&&g.params.every(p=>p[0]==="'"):
      generic?g.params.length===1&&(["Ty","TyCtxt"].includes(id)===(g.params[0][0]==="'")):
      !g.params.length&&(primitive||["Span","Symbol","Ident","DefId","DiagArgValue","MultiSpan","Uncovered"].includes(id)),
      "unsupported input "+raw);
    if(id==="Option"||id==="Vec")need(this.scope.prelude(id),"shadowed "+id);
    if(primitive)need(this.scope.primitive(id),"shadowed "+id);
    this.used.add(id);
    return id+types(g.params.map(p=>this.type(p,params)));
  }
  private fill(d:Declaration){
    const {row:r,start:i}=d,b=this.records.get(r[i+1])!,{kind,derive,params}=b;
    const body=r.slice(r.indexOf("{")+1,-1),head=[...d.attrs.map(comment)];
    const tags:Row=[],slots:Row=[];
    const add=(name:string,fields:Row,attrs:Row[])=>{
      const values=new Map<string,Field>(),lines:Row=[];
      for(const row of parts(fields)){
        const [f]=recordFields(row,()=>true).values(),a=attributes(row).attrs;
        need(f&&!f.initial&&!values.has(f.name)&&
          (kind==="enum"?!f.vis:f.vis==="pub"||f.vis==="crate"||this.inProvider&&!f.vis),"invalid diagnostic field");
        const raw=f.type.join(""),wrap=/^(Vec|Option)<(.+)>$/.exec(raw);
        let type=this.type(f.type,params);
        if(b.debug&&type==="Span"){
          this.used.add("DebugSpan");
          type="DebugSpan";
        }
        values.set(f.name,{name:f.name,type,raw,inner:wrap?.[2]??raw,wrapper:wrap?.[1],
          attrs:a.map(t=>helper(this.scope,derive,t))});
        lines.push(...a.map(comment),memberName(f.name)+": "+type+",");
      }
      need(!b.payloads.some(p=>p.name===name),"duplicate diagnostic variant");
      b.payloads.push({name,fields:values,attrs:attrs.map(t=>helper(this.scope,derive,t))});
      return lines.length?"{\n"+indent(lines.join("\n"))+"\n}":"{}";
    };
    if(kind==="struct"){
      const unit=r.at(-1)===";",fields=add(b.name,unit?[]:body,d.attrs.slice(1));
      const constrained=[...b.payloads[0].fields.values()].some(f=>f.type.startsWith("RustcPatCtxt<"));
      if(constrained)need(!derive&&params.length===2&&params.every(x=>x.startsWith("$")),"unverified context lifetime relation");
      const ids=constrained?[params[0],params[1]+" extends "+params[0]]:params;
      head.push("export "+(unit?"class ":"interface ")+b.name+types(ids)+" "+fields);
    }else{
      need((!params.length||derive&&params.every(p=>p.startsWith("$")))&&d.attrs.length<=1,"unexpected diagnostic enum header");
      for(const row of parts(body)){
        const {attrs,end}=attributes(row),name=typeName(row[end]),unit=end+1===row.length;
        need(derive?!!attrs.length:!attrs.length&&unit,"unhandled diagnostic variant "+name);
        need(unit||row[end+1]==="{"&&groupEnd(row,end+1)===row.length,"expected struct variant");
        const fields=add(name,unit?[]:row.slice(end+2,-1),attrs);
        tags.push(...attrs.map(comment),name+",");
        if(derive)slots.push(name+": "+fields+",");
      }
      need(b.payloads.length,"empty diagnostic enum");
      head.push("export enum "+b.name+" {\n"+indent(tags.join("\n"))+"\n}");
      if(derive){
        this.used.add("Tagged");
        head.push("export type "+b.type+" = Tagged<typeof "+b.name+", {\n"+indent(slots.join("\n"))+"\n}>;");
      }
    }
    b.declaration=head.join("\n");
  }
}
