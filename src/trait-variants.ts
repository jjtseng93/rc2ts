// Payloads of enum constructors used by an associated constant. Never infer
// a tag from the requested subset: use the full configured declaration.
import {metadataAttribute} from "./item-attributes";
import {close,parts,type Row} from "./item-syntax";
import {memberName,recordFields,typeName} from "./record-fields";
import {attributes,type RecordBinding} from "./record-index";
import {groupEnd} from "./rust";
import {associatedType,type AssociatedType} from "./trait-constants";

export type Choice={name:string;tag:number;row:Row;fields?:string[];args:AssociatedType[]};
export type Choices={binding:RecordBinding;members:Map<string,Choice>;source:string;layout:"unit"|"object"|"tagged"|"external"};

export function choices(binding:RecordBinding,payload?:RecordBinding):Choices{
  const {owner,name}=binding;
  const decl=owner.local&&binding.kind==="enum"&&owner.source().items.get(name);
  if(!decl||decl.attrs.some(a=>a[0]!=="derive"&&!metadataAttribute(a)))
    throw SyntaxError("unverified enum "+name);
  const {row,start}=decl;
  let cursor=start+2,lifetime:string|undefined;
  if(row[cursor]==="<"){
    const end=close(row,cursor);
    if(end!==cursor+3||row[cursor+1]!=="'")throw SyntaxError("unsupported enum parameters "+name);
    lifetime=row[cursor+2];
    cursor=end+1;
  }
  if(row[cursor]!=="{"||groupEnd(row,cursor)!==row.length)throw SyntaxError("expected enum body "+name);
  const members=new Map<string,Choice>(),selected:Row[]=[];
  let units=0,tuples=0,slices=0;
  const entries=parts(row.slice(cursor+1,-1));
  for(const [tag,entry] of entries.entries()){
    const {end,attrs}=attributes(entry),id=memberName(entry[end]);
    const rest=entry.slice(end+1);
    if(rest.length&&(!["(","{"].includes(rest[0])||groupEnd(rest,0)!==rest.length))
      throw SyntaxError("non-ordinal variant "+name+"::"+id);
    if(payload&&rest.length){
      if(rest.length!==3||rest[0]!=="(")continue;
      const type=owner.find([rest[1]]);
      if(!type||type.name!==payload.name||type.owner!==payload.owner)continue;
    }
    if(attrs.some(a=>!metadataAttribute(a,"member")&&a.join("")!=="default")||members.has(id))
      throw SyntaxError("unsupported variant "+id);
    let args:AssociatedType[]=[],fields:string[]|undefined;
    if(rest[0]==="{"){
      const names=recordFields(rest.slice(1,-1));
      fields=[...names.keys()];
      args=[...names.values()].map(f=>{
        if(f.initial||f.vis)throw SyntaxError("unexpected enum field default or visibility");
        return associatedType(owner,f.type);
      });
    }else if(rest[0]==="("){
      const values=parts(rest.slice(1,-1));
      if(values.length!==1)throw SyntaxError("expected a single variant argument "+id);
      args=[associatedType(owner,values[0])];
      if(args[0].name==="&[]"){
        if(!lifetime||lifetime!==args[0].lifetime)throw SyntaxError("mismatched slice lifetime");
        slices++;
      }
      tuples++;
    }else units++;
    selected.push(entry);
    members.set(id,{name:id,tag,row:entry,fields,args});
  }
  if(!members.size)throw SyntaxError("no projected variants "+name);
  const source=payload?[...row.slice(0,cursor+1),...selected.flatMap(x=>[...x,","]),"}"].join(" "):row.join(" ");
  const layout=units===members.size?"unit":payload||units&&tuples&&!slices?"tagged":"object";
  return {binding,members,source,layout};
}

export function objectChoice(c:Choice,type:(t:AssociatedType)=>string){
  if(!c.args.length)return JSON.stringify(c.name);
  const value=c.fields?"{ "+c.fields.map((key,i)=>key+": "+type(c.args[i])).join(", ")+" }":
    "("+type(c.args[0])+")";
  return "{ "+c.name+": "+value+" }";
}

export function taggedChoice(c:Choice,type:(t:AssociatedType)=>string,ctor:string){
  if(!c.args.length)return c.name+": "+c.tag+",";
  const payload=c.fields?"{ "+c.fields.map((key,i)=>key+": "+type(c.args[i])).join(", ")+" }":type(c.args[0]);
  return typeName(c.name)+": "+ctor+"("+c.tag+")<"+payload+">,";
}
