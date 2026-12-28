// Payloads of enum constructors used by an associated constant. Never infer
// a tag from the requested subset: use the full configured declaration.
import {metadataAttribute} from "./item-attributes";
import {close,parts,type Row} from "./item-syntax";
import {memberName,recordFields,typeName} from "./record-fields";
import {attributes,type RecordBinding} from "./record-index";
import {groupEnd} from "./rust";
import {associatedType,thinVector,type AssociatedType} from "./trait-constants";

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
  const explicit=!payload&&entries.every((e,i)=>e.length===3&&e[1]==="="&&e[2]===String(i));
  for(const [tag,entry] of entries.entries()){
    const {end,attrs}=attributes(entry),id=memberName(entry[end]);
    const suffix=entry.slice(end+1);
    const rest=explicit?[]:suffix;
    if(rest.length&&(!["(","{"].includes(rest[0])||groupEnd(rest,0)!==rest.length))
      throw SyntaxError("non-ordinal variant "+name+"::"+id);
    if(payload&&rest.length){
      // Include field records and pairs made of the same payload and
      // interned string type. The original position remains the tag.
      const accepts=(r:Row):boolean=>{
        if(r.length===8&&thinVector(owner.find([r[0]]))&&r[1]==="<"&&r[2]==="("&&
           r[4]===","&&r[6]===")"&&r[7]===">"){
          const arg=owner.find([r[5]]);
          return !!owner.find([r[3]])?.symbolType&&arg?.owner===payload.owner&&arg.name===payload.name;
        }
        if(r.length===8&&r[0]==="Option"&&owner.prelude("Option")&&r[1]==="<"&&r[2]==="("&&
           r[4]===","&&r[6]===")"&&r[7]===">"){
          const elem=owner.find([r[3]]),arg=owner.find([r[5]]);
          return elem?.kind==="enum"&&elem.owner===owner&&accepts([r[3]])&&arg?.owner===payload.owner&&arg.name===payload.name;
        }
        if(r.length===7&&r[0]==="Option"&&r[1]==="<"&&r[2]==="Box"&&r[3]==="<"&&r[5]===">"&&r[6]===">"&&
           owner.prelude("Option")&&owner.prelude("Box")&&owner.find([r[4]])?.kind==="struct")
          return owner.find([r[4]])?.owner===owner||accepts([r[4]]);
        if(r.length===4&&r[0]==="Option"&&r[1]==="<"&&r[3]===">"&&owner.prelude(r[0]))
          return accepts([r[2]]);
        if(r.length===4&&r[1]==="<"&&r[3]===">"&&thinVector(owner.find([r[0]]))){
          const elem=owner.find([r[2]]),d=owner.source().items.get(r[2]);
          if(elem?.symbolType)return true;
          if(elem?.kind==="enum"&&elem.owner===owner&&elem.name!==name&&d?.vis==="pub"&&d.row[d.start+2]==="{")
            return parts(d.row.slice(d.start+3,-1)).every(part=>part.length===1);
          if(elem?.kind!=="struct"||elem.owner!==owner||!d||d.vis!=="pub"||d.row[d.start+2]!=="{")return false;
          const fields=parts(d.row.slice(d.start+3,-1));
          return fields.length>0&&fields.every(f=>f.length===4&&f[0]==="pub"&&f[2]===":"&&accepts(f.slice(3)));
        }
        if(r.length!==1)return false;
        if(r[0]==="bool")return owner.primitive(r[0]);
        const t=owner.find(r);
        if(!t)return false;
        if(t.symbolType||t.name===payload.name&&t.owner===payload.owner)return true;
        if(!t.owner.local||t.name!==r[0])return false;
        const item=t.owner.source().items.get(t.name);
        if(!item||item.vis!=="pub")return false;
        if(t.kind==="enum"&&t.name!==name){
          const {row,start}=item;
          // Unit variants and single, losslessly represented scalar payloads.
          const list=parts(row.slice(start+3,-1));
          if(t.owner!==owner&&list.every((s,i)=>s.length===3&&s[1]==="="&&s[2]===String(i)))return true;
          if(t.owner===owner&&list.some(s=>s.length===1)&&list.every(s=>{
            if(s.length===1)return true;
            if(s[1]!=="{"||s.at(-1)!=="}")return false;
            const data=parts(s.slice(2,-1));
            return data.length>0&&data.length<=2&&data.every(f=>f[1]===":"&&
              (f[2]===payload.name||f[2]==="Option"&&owner.find([f[4]])?.symbolType)&&accepts(f.slice(2)));
          }))return true;
          if(t.owner===owner&&list.some(s=>s.length===1)&&list.every(s=>{
            if(s.length===1)return true;
            if(s.length!==7||s[1]!=="("||s[3]!=="<"||s[5]!==">"||s[6]!==")"||!thinVector(owner.find([s[2]])))return false;
            const field=owner.find([s[4]]);
            return field?.kind==="struct"&&field.owner!==owner&&field.owner.local&&accepts([s[4]]);
          }))return true;
          return row[start+2]==="{"&&list.every(s=>s.length===1||
            s.length===4&&s[1]==="("&&s[3]===")"&&/^[iu](8|16|32)$/.test(s[2])&&t.owner.primitive(s[2]));
        }
        return t.kind==="struct"&&t.owner!==owner&&item.row[item.start+2]==="{"&&
          t.owner.prelude("Clone")&&item.attrs.some(a=>a[0]==="derive"&&parts(a.slice(2,-1)).some(s=>s.join("")==="Clone"));
      };
      const args=parts(rest.slice(1,-1));
      if(!args.length||args.length>2||args.some(field=>rest[0]==="("? !accepts(field):
        field[1]!==":"||!accepts(field.slice(2))))continue;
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
      if(values.length!==1&&!(payload&&values.length===2))throw SyntaxError("expected a single variant argument "+id);
      args=values.map(t=>associatedType(owner,t));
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
  const layout=units===members.size?"unit":payload||units&&tuples&&!slices||!tuples&&units&&[...members.values()].some(v=>v.fields&&v.args.some(t=>t.name==="Option")&&v.args.some(t=>t.name==="Span"))?"tagged":"object";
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
  if(!c.fields&&c.args.length===2)
    return typeName(c.name)+": taggedPair("+c.tag+")<"+c.args.map(type).join(", ")+">,";
  const payload=c.fields?"{ "+c.fields.map((key,i)=>key+": "+type(c.args[i])).join(", ")+" }":type(c.args[0]);
  return typeName(c.name)+": "+ctor+"("+c.tag+")<"+payload+">,";
}
