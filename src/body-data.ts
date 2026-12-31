// The caller resolves types, visibility, item attributes and methods. Keep
// construction and field layout in sync with BodyExpressions and BodyValues.
import type {Case,EnumItem,Field,Shape,StructItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {ident,parameterId} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {typedIntegerText} from "./package-constants";
import {indent} from "./record-code";
import {unitEnum} from "./unit-enum";

export type DataOptions={
  exported:boolean;
  params:string;
  args:string;
  field:(field:Field)=>string;
  // Checked TS class methods, including 'static' for associated functions.
  // A mixed enum method has an explicit this: Name<T> receiver.
  methods:string[];
  interfaces?:string[];
  parent?:string;
  methodNotes?:(name:string)=>string[];
  discriminant?:(item:Case)=>string;
};
type Slot={name:string;type:string};
type Method={name:string;code:string;associated:boolean;docs:string};

function methodsOf(opts:DataOptions){
  const names=new Set<string>();
  return opts.methods.map(source=>{
    const code=source.trim();
    const m=/^(static\s+(?:get\s+)?)?([\p{ID_Start}_$][\p{ID_Continue}$]*)\s*[(<]/u.exec(code);
    ensure(m,"expected a method declaration");
    const name=m[2],associated=!!m[1];
    ensure(name!=="__proto__"&&!names.has(name),"duplicate or reserved method "+name);
    names.add(name);
    const notes=opts.methodNotes?.(name);
    return {name,code,associated,docs:notes?.length?notes.join("\n")+"\n":""};
  });
}
function slots(s:Shape,opts:DataOptions,methods:Method[],variant=false){
  return s.fields.map((f,i)=>{
    const name=s.form==="tuple"?"_"+i:f.name;
    ensure(!f.default&&f.attrs.every(a=>metadataAttribute(a,"member")),"unsupported field "+f.name);
    ensure(!variant||!f.vis&&name!=="tag","invalid enum field "+f.name);
    ensure(name!=="__proto__"&&!methods.some(m=>!m.associated&&m.name===name),"reserved or shadowed field "+name);
    const type=opts.field(f);
    ensure(type,"missing field type "+f.name);
    return {name,type};
  });
}
const slot=(f:Slot)=>f.name+": "+f.type;
const record=(fields:Slot[])=>fields.length?"{ "+fields.map(slot).join(", ")+" }":"{}";
const block=(head:string,lines:string[])=>head+(lines.length?" {\n"+indent(lines.join("\n"))+"\n}":" {}");

function structure(d:StructItem,opts:DataOptions,methods:Method[],prefix:string,name:string){
  const fields=slots(d,opts,methods);
  const head=name+opts.params;
  if(d.form==="struct"&&!methods.length&&!opts.parent)
    return block(prefix+"type "+head+" =",fields.map(f=>slot(f)+","))+";";
  ensure(methods.every(m=>m.associated?!["prototype","name","length","arguments","caller"].includes(m.name):
    m.name!=="constructor"),"reserved class member of "+name);
  const body:string[]=[];
  if(d.form==="tuple"){
    body.push("constructor("+fields.map(f=>"public "+slot(f)).join(", ")+") {"+(opts.parent?" super(); ":"")+"}");
  }else if(d.form==="struct"){
    ensure(fields.every(f=>f.name!=="constructor"),"reserved constructor field");
    body.push(...fields.map(f=>slot(f)+";"));
    const init=fields.map(f=>"this."+f.name+" = fields."+f.name+";");
    if(opts.parent)init.unshift("super();");
    body.push(block("constructor(fields: "+record(fields)+")",init));
  }
  body.push(...methods.map(m=>m.docs+m.code));
  const traits=opts.interfaces?.length?" implements "+opts.interfaces.join(", "):"";
  return block(prefix+"class "+head+(opts.parent?" extends "+opts.parent:"")+traits,body);
}

function discriminant(c:Case,opts:DataOptions){
  const e=c.discriminant;
  if(!e)return;
  const negative=e.kind==="unary"&&e.op==="-";
  const operand=negative?e.value:e;
  const text=opts.discriminant?opts.discriminant(c):
    operand.kind==="literal"?typedIntegerText(operand.token,"isize",negative):undefined;
  ensure(text!==undefined,"expected an integer discriminant for "+c.name);
  const value=typedIntegerText(text.replace(/^-/,""),"isize",text.startsWith("-"));
  ensure(value!==undefined,"invalid discriminant for "+c.name);
  return value;
}
function numeric(d:EnumItem,opts:DataOptions,methods:Method[],prefix:string,name:string){
  ensure(!d.params.length&&methods.every(m=>m.associated),"unsupported generic or receiver on numeric enum "+name);
  const members=d.cases.map(c=>({name:c.name,value:discriminant(c,opts),docs:[]}));
  // unitEnum also checks implicit increments, duplicate values and exactness.
  const ts=unitEnum(name,members);
  if(!methods.length&&!members.some(m=>m.value?.startsWith("-")))return ts.replace(/^export /,prefix);
  // Bun emits a computed reverse lookup for negative enum values or a
  // merged namespace. Rust only exposes the forward mapping.
  let next=0;
  const values=members.map(m=>{
    if(m.value!==undefined)next=m.value.startsWith("-")?-Number(m.value.slice(1).replaceAll("_","")):Number(m.value.replaceAll("_",""));
    return String(next++);
  });
  const body=members.map((m,i)=>m.name+": "+(m.value??values[i])+",");
  body.push(...associated(methods));
  return prefix+"type "+name+" = "+values.join(" | ")+";\n"+block(prefix+"const "+name+" =",body)+" as const;";
}
function associated(methods:Method[]){
  return methods.filter(m=>m.associated).map(m=>m.docs+m.code.replace(/^static\s+/,"")+",");
}
function mixed(d:EnumItem,opts:DataOptions,methods:Method[],prefix:string,name:string){
  const receivers=methods.filter(m=>!m.associated);
  const target=name+opts.args,base="$"+name;
  const cases:string[]=[],body:string[]=[];
  if(receivers.length){
    ensure(name!=="Object","enum shadows Object.assign");
    for(const m of receivers){
      const code=m.code.replace(/\s/g,""),receiver="(this:"+target.replace(/\s/g,"");
      ensure(!["constructor","tag"].includes(m.name)&&(code.includes(receiver+",")||code.includes(receiver+")")||
        code.includes(receiver+"&")),
        "expected a typed enum receiver on "+m.name);
    }
  }
  for(const c of d.cases){
    ensure(!c.discriminant,"explicit discriminant on payload enum "+name);
    const fields=slots(c,opts,methods,true),unit=c.form==="unit";
    const tag="tag: "+JSON.stringify(c.name);
    cases.push("{ readonly "+[tag,...fields.map(slot)].join(", ")+" }");
    const named=c.form==="struct";
    const keys=fields.map(f=>named?f.name+": fields."+f.name:f.name);
    const literal="{ "+[tag+(receivers.length?" as const":""),...keys].join(", ")+" }";
    let value=literal;
    if(receivers.length){
      // A unit carries no generic payload. never satisfies every parameter
      // bound and the shared value can be used at each concrete instance.
      const args=unit&&d.params.length?"<"+d.params.map(()=>"never").join(", ")+">":opts.args;
      value="Object.assign(new "+base+args+"(), "+literal+")";
    }
    if(unit)body.push(c.name+": "+value+",");
    else {
      const params=named?"fields: "+record(fields):fields.map(slot).join(", ");
      body.push(c.name+opts.params+"("+params+"): "+target+" { return "+value+"; },");
    }
  }
  const union=indent(cases.join("\n| "));
  const lines=[prefix+"type "+name+opts.params+" ="+(receivers.length?" "+base+opts.args+" & (":"")+
    "\n"+union+(receivers.length?"\n)":"")+";"];
  if(receivers.length){
    const traits=opts.interfaces?.length?" implements "+opts.interfaces.join(", "):"";
    lines.push(block("class "+base+opts.params+traits,receivers.map(m=>m.docs+m.code)));
  }
  lines.push(block(prefix+"const "+name+" =",[...body,...associated(methods)])+" as const;");
  return lines.join("\n");
}

export function renderData(d:StructItem|EnumItem,opts:DataOptions):string{
  ensure(d.kind!=="union","union layout "+d.name);
  const prefix=opts.exported?"export ":"",name=ident(d.name);
  const args=d.params.length?"<"+d.params.map(parameterId).join(",")+">":"";
  ensure(opts.args.replace(/\s/g,"")===args&&!!opts.params===!!args,"generic parameters of "+name);
  const methods=methodsOf(opts);
  if(d.kind!=="enum")return structure(d,opts,methods,prefix,name);
  const names=new Set(methods.filter(m=>m.associated).map(m=>m.name));
  for(const c of d.cases){
    ensure(!names.has(c.name)&&c.name!=="__proto__","duplicate or reserved variant "+c.name);
    ensure(c.attrs.every(a=>metadataAttribute(a,"member")||a.length===1&&a[0]==="default"&&methods.some(m=>m.associated&&m.name==="default")&&
      d.attrs.some(attr=>attr[0]==="derive"&&attr.includes("Default"))),"unsupported variant attribute "+c.name);
    names.add(c.name);
  }
  if(!d.cases.length){
    ensure(!methods.length,"methods on an empty enum");
    return prefix+"type "+name+opts.params+" = never;";
  }
  return d.cases.every(c=>c.form==="unit")?numeric(d,opts,methods,prefix,name):mixed(d,opts,methods,prefix,name);
}
