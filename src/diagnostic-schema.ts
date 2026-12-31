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
import {visibility} from "./use";

export type Derive="Diagnostic"|"Subdiagnostic";
export type DiagnosticProjection={type:string;argument:(field:string)=>string};
export type DiagnosticOptions={
  publicPayloads?:boolean;
  privatePayloads?:boolean;
  classPayloads?:boolean;
  project?:(row:Row,params:Row)=>DiagnosticProjection|undefined;
};
export type Rule={name:string;text?:string;code?:string;alternatives?:string[];applicability?:string;style?:string};
export type Field={name:string;type:string;raw:string;inner:string;wrapper?:string;attrs:Rule[]};
export type Payload={name:string;fields:Map<string,Field>;attrs:Rule[]};
export type RecordLayout={
  name:string;kind:"enum"|"struct";derive?:Derive;debug:boolean;params:Row;payloads:Payload[];declaration:string;type:string;
  tagged:boolean;copy:boolean;eq:boolean;tuple:boolean;tupleClass?:string;
};
const comment=(a:Row)=>attributeComment(["#","[",...a,"]"]);
const names=new Set(["diag","primary_span","subdiagnostic","context","label","note","help",
  "suggestion","suggestion_part","multipart_suggestion","applicability"]);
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
  if(["primary_span","subdiagnostic","context","applicability"].includes(name)){
    need(row.length===1,"unexpected arguments to "+name);
    return out;
  }
  need(row[1]==="("&&groupEnd(row,1)===row.length,"malformed "+name);
  const p=parts(row.slice(2,-1));
  if(name!=="suggestion_part")out.text=literal(p.shift()??[]);
  const suggestion=name==="suggestion"||name==="multipart_suggestion";
  for(const part of p){
    const [key,eq,v]=part;
    if(key==="code"&&eq==="("&&name==="suggestion"&&groupEnd(part,1)===part.length){
      need(!Object.hasOwn(out,"code"),"repeated suggestion code");
      const [code,...alternatives]=parts(part.slice(2,-1)).map(literal);
      need(code!==undefined,"missing suggestion alternatives");
      out.code=code;out.alternatives=alternatives;
      continue;
    }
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

function derives(scope:RecordScope,attr:Row|undefined){
  const seen=new Set<string>();
  let derive:Derive|undefined;
  if(attr){
    need(attr[0]==="derive"&&attr[1]==="("&&groupEnd(attr,1)===attr.length,"unexpected diagnostic attributes");
    for(const part of parts(attr.slice(2,-1))){
      const id=part.at(-1)!;
      need(id&&!seen.has(id),"duplicate diagnostic derive");
      seen.add(id);
      if(id==="Diagnostic"||id==="Subdiagnostic"){
        need(!derive&&(part.length===1||part.join("")==="rustc_macros::"+id&&scope.find(part.filter(t=>t!=="::"))?.owner.id==="rustc_macros"),
          "invalid diagnostic derive");
        derive=id;
      }else need(part.length===1&&["Copy","Clone","Debug","Eq","PartialEq"].includes(id)&&
        scope.prelude(id)&&!scope.macro([id])&&!scope.find([id]),"unsupported sibling derive "+id);
    }
    need(seen.size&&seen.has("Copy")===seen.has("Clone")&&seen.has("Eq")===seen.has("PartialEq")&&
      (!seen.has("Eq")||seen.has("Copy")),"unpaired diagnostic derives");
  }
  return {derive,debug:seen.has("Debug"),copy:seen.has("Copy"),eq:seen.has("Eq")};
}
export class DiagnosticSchema{
  readonly records=new Map<string,RecordLayout>();
  readonly used=new Set<string>();
  readonly arguments=new Set<string>();
  primaryList=false;
  readonly privateFields=new Set<string>();
  readonly hidden=new Set<string>();
  readonly projected=new Map<string,DiagnosticProjection>();
  // An eager table of diagnostic call sites cannot read back through a
  // runtime import of the declaring module before it has initialized.
  staticTags=false;
  constructor(readonly scope:RecordScope,rows:Declaration[],private readonly inProvider=false,
      private readonly options:DiagnosticOptions={}){
    for(const d of rows){
      const {row:r,start:i}=d,kind=r[i];
      need(d.vis==="crate"||d.vis==="pub"||d.vis==="super"||!d.vis&&options.privatePayloads,"unexported diagnostic");
      need(kind==="enum"||kind==="struct","unsupported diagnostic item");
      const name=typeName(r[i+1]),{end,ids}=generics(r,i+2);
      const unit=kind==="struct"&&end+1===r.length&&r[end]===";"&&!ids.length;
      const tuple=kind==="struct"&&r[end]==="("&&groupEnd(r,end)===r.length-1&&r.at(-1)===";";
      need(!this.records.has(name)&&(unit||tuple||r[end]==="{"&&groupEnd(r,end)===r.length),"invalid diagnostic "+name);
      const derive=derives(scope,d.attrs[0]);
      if(!d.vis){
        need(kind==="struct"&&!unit&&!tuple&&!ids.length&&derive.derive==="Diagnostic"&&!derive.debug&&!derive.copy,
          "unsupported private diagnostic");
        this.hidden.add(name);
      }
      need(!derive.debug&&!derive.copy||!ids.length&&!tuple,"generic or tuple diagnostic derive");
      const tagged=kind==="enum"&&(!!derive.derive||parts(r.slice(end+1,-1)).some(p=>p.length!==attributes(p).end+1));
      this.records.set(name,{name,kind,tagged,tuple,...derive,params:ids,payloads:[],declaration:"",
        type:name+(tagged?"Value":"")+types(ids)});
    }
    for(const d of rows)this.fill(d);
  }
  private type(row:Row,params:Row):string{
    need(row.length,"empty diagnostic field type");
    const raw=row.join("");
    const projection=this.options.project?.(row,params);
    if(projection){
      this.projected.set(raw,projection);
      return projection.type;
    }
    if(raw==="String"){need(this.scope.prelude("String"),"shadowed String");return "string";}
    if(raw==="()")return "undefined";
    if(/^Cow<'\w+,str>$/.test(raw)){
      this.used.add("Cow");
      return "Cow<"+this.type(["&","'",row[3],"str"],params)+">";
    }
    if(raw==="(char,Span)"||raw==="(Span,Ident)"){
      this.used.add("Pair");
      return "Pair<"+parts(row.slice(1,-1)).map(p=>this.type(p,params)).join(", ")+">";
    }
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
      return id+(local.tagged?"Value":"")+types(g.params.map(p=>this.type(p,params)));
    }
    const generic=["AssertKind","Ty","TyCtxt","DiagSymbolList","Option","Vec"].includes(id);
    const primitive=["bool","u64","usize","u128","i128","u32","char"].includes(id);
    need(id==="RustcPatCtxt"?g.params.length===2&&g.params.every(p=>p[0]==="'"):
      generic?g.params.length===1&&(["Ty","TyCtxt"].includes(id)===(g.params[0][0]==="'")):
      !g.params.length&&(primitive||["Span","Symbol","Ident","DefId","DiagArgValue","MultiSpan","Uncovered",
        "Token","MetaVarKind","Edition","Applicability"].includes(id)),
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
    let asClass=false;
    const add=(name:string,fields:Row,attrs:Row[],tuple=false)=>{
      const values=new Map<string,Field>(),lines:Row=[],members:Row=[];
      for(const row of parts(fields)){
        const {attrs:a,end}=attributes(row),at=visibility(row,end).end;
        const named=tuple?[...row.slice(0,at),"_"+values.size,":",...row.slice(at)]:row;
        const [f]=recordFields(named,()=>true).values();
        need(f&&!f.initial&&!values.has(f.name)&&
          (kind==="enum"?!f.vis:f.vis==="pub"||f.vis==="crate"||!f.vis),"invalid diagnostic field");
        if(!f.vis&&kind==="struct"&&!this.inProvider)this.privateFields.add(name);
        const raw=f.type.join(""),wrap=/^(Vec|Option)<(.+)>$/.exec(raw);
        let type=this.type(f.type,params);
        if(b.debug&&type==="Span"){
          this.used.add("DebugSpan");
          type="DebugSpan";
        }
        values.set(f.name,{name:f.name,type,raw,inner:wrap?.[2]??raw,wrapper:wrap?.[1],
          attrs:a.map(t=>helper(this.scope,derive,t))});
        if(this.options.publicPayloads&&kind==="struct")
          need(!tuple&&(f.vis==="pub"||f.vis==="crate")&&f.name!=="constructor","expected a visible record field");
        if(f.vis&&f.name!=="constructor")members.push(...a.map(comment),"public "+memberName(f.name)+"!: "+type+";");
        lines.push(...a.map(comment),memberName(f.name)+": "+type+",");
      }
      need(!b.payloads.some(p=>p.name===name),"duplicate diagnostic variant");
      b.payloads.push({name,fields:values,attrs:attrs.map(t=>helper(this.scope,derive,t))});
      asClass=Boolean(this.options.classPayloads&&d.vis&&
        kind==="struct"&&!tuple&&lines.length&&members.length===lines.length);
      return lines.length?"{\n"+indent((asClass?members:lines).join("\n"))+"\n}":"{}";
    };
    if(kind==="struct"){
      const unit=!b.tuple&&r.at(-1)===";",fields=add(b.name,b.tuple?r.slice(r.indexOf("(",i+2)+1,-2):unit?[]:body,d.attrs.slice(1),b.tuple);
      const constrained=[...b.payloads[0].fields.values()].some(f=>f.type.startsWith("RustcPatCtxt<"));
      if(constrained)need(!derive&&params.length===2&&params.every(x=>x.startsWith("$")),"unverified context lifetime relation");
      const ids=constrained?[params[0],params[1]+" extends "+params[0]]:params;
      // Named public payloads are structural values. Do not expose a
      // zero-argument constructor that would leave their fields missing.
      head.push((d.vis?"export ":"")+(unit?"class ":asClass?"abstract class ":"interface ")+b.name+types(ids)+" "+fields);
    }else{
      need((!params.length||derive&&params.every(p=>p.startsWith("$")))&&d.attrs.length<=1,"unexpected diagnostic enum header");
      let tupleType:string|undefined;
      const tupleTags:Row=[];
      for(const row of parts(body)){
        const {attrs,end}=attributes(row),name=typeName(row[end]),unit=end+1===row.length;
        need(derive?!!attrs.length||derive==="Subdiagnostic":!attrs.length,"unhandled diagnostic variant "+name);
        const tuple=row[end+1]==="(";
        need(unit||(tuple||row[end+1]==="{")&&groupEnd(row,end+1)===row.length,"expected enum payload");
        const fields=add(name,unit?[]:row.slice(end+2,-1),attrs,tuple);
        tags.push(...attrs.map(comment),name+",");
        if(b.copy&&!unit){
          const values=b.payloads.at(-1)!.fields,ty=values.get("_0")?.type;
          need(tuple&&values.size===1&&ty&&(!tupleType||tupleType===ty),"unverified Copy tuple enum");
          tupleType=ty;
          const tag=b.name+"."+name;
          b.tupleClass=b.name+"Tuple";tupleTags.push(tag);
          slots.push(name+": "+b.tupleClass+"<"+tag+">,");
        }else if(b.tagged)slots.push(name+": "+fields+",");
      }
      need(b.payloads.length,"empty diagnostic enum");
      head.push("export enum "+b.name+" {\n"+indent(tags.join("\n"))+"\n}");
      if(b.tupleClass){
        head.push("export class "+b.tupleClass+"<K extends "+tupleTags.join(" | ")+"> {",
          "    constructor(readonly tag: K, private readonly value: "+tupleType+") {}",
          "    get _0() { return this.value; }","}");
      }
      if(b.tagged){
        this.used.add("Tagged");
        head.push("export type "+b.type+" = Tagged<typeof "+b.name+", {\n"+indent(slots.join("\n"))+"\n}>;");
      }
    }
    b.declaration=head.join("\n");
  }
}
