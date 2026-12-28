// Read one configured Rust data declaration into synstructure's field
// order. The Rust lexer keeps comments out of generic and attribute lists.
import {Attribute,Attributes,Data,DeriveInput,Field,GenericParam,Generics,NestedMeta,Span,Structure,Variant} from "./host-syn";
import {parametersAt,parts,type Row} from "./item-syntax";
import {attributes} from "./record-index";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {need} from "./traversal-model";

function word(t:string|undefined){
  need(identifierToken(t)&&t!=="_","expected derive identifier");
  return t!;
}
function text(row:Row){
  // Join a lifetime to its identifier without touching a literal.
  return row.map((s,i)=>row[i-1]==="'"?s:" "+s).join("").trim();
}
function metadata(item:Row):NestedMeta{
  let at=1,id=word(item[0]);
  while(item[at]==="::"){id+="::"+word(item[at+1]);at+=2;}
  if(at===item.length)return new NestedMeta(id);
  if(item[at]==="("&&groupEnd(item,at)===item.length)
    return new NestedMeta(id,undefined,parts(item.slice(at+1,-1)).map(metadata));
  need(item[at]==="="&&at+1<item.length,"unsupported nested meta");
  return new NestedMeta(id,text(item.slice(at+1)));
}
function attrs(rows:Row[]){
  return new Attributes(rows.map(a=>{
    const id=word(a[0]);
    if(a[1]!=="(")return new Attribute(id);
    need(groupEnd(a,1)===a.length,"invalid nested attribute");
    const list=parts(a.slice(2,-1)).map(metadata);
    return new Attribute(id,list);
  }));
}
function afterPub(row:Row,start:number){
  if(row[start]!=="pub")return start;
  if(row[start+1]==="("&&["crate","self","super","in"].includes(row[start+2]))return groupEnd(row,start+1);
  return start+1;
}
function param(row:Row){
  const kind=row[0]==="'"?"Lifetime":row[0]==="const"?"Const":"Type";
  const id=word(row[kind==="Type"?0:1]);
  let depth=0;
  for(let i=0;i<row.length;i++){
    if(row[i]==="<")depth++;
    if(row[i]===">")depth--;
    if(["(","{","["].includes(row[i]))i=groupEnd(row,i)-1;
    if(!depth&&row[i]==="="){row=row.slice(0,i);break;}
  }
  return new GenericParam(kind,kind==="Lifetime"?"'"+id:id,text(row));
}
export function deriveStructure(source:string){
  const offsets:number[]=[],row=rustTokens(source,false,offsets),start=afterPub(row,attributes(row,0).end);
  need(["struct","enum","union"].includes(row[start]),"expected a single data declaration");
  const kind=row[start]==="enum"?Data.Enum:row[start]==="union"?Data.Union:Data.Struct;
  const name=word(row[start+1]),g=parametersAt(row,start+2);
  const params=g.params.map(param),types=params.filter(p=>p.kind==="Type").map(p=>p.name);
  const span=(start:number,end:number)=>new Span(Buffer.byteLength(source.slice(0,offsets[start])),
    Buffer.byteLength(source.slice(0,offsets[end]+row[end].length)));
  const field=(r:Row,named:boolean,base:number)=>{
    const a=attributes(r,0);
    const i=afterPub(r,a.end),id=named?word(r[i]):"";
    if(named)need(r[i+1]===":","expected field type");
    const ty=r.slice(i+(named?2:0));
    need(ty.length,"missing field type");
    // synstructure visits identifiers in each path segment. A type macro
    // may expand to any generic parameter, unlike the never type by itself.
    const macro=ty.some((x,j)=>x==="!"&&["(","[","{"].includes(ty[j+1]));
    const refs=types.filter(t=>macro||ty.some((x,j)=>x===t&&ty[j-1]!=="'"));
    return new Field(id,refs,attrs(a.attrs),text(ty),span(base+r.length-ty.length,base+r.length-1),
      named?span(base+i,base+i):null);
  };
  const variant=(ident:string,t:Row,base:number)=>{
    if(!t.length||t[0]==="=")return new Variant(ident,"Unit");
    const named=t[0]==="{";
    need((named||t[0]==="(")&&groupEnd(t,0)===t.length,"unsupported variant syntax");
    let offset=base+1;
    return new Variant(ident,named?"Named":"Unnamed",parts(t.slice(1,-1)).map(r=>{
      const x=field(r,named,offset);offset+=r.length+1;
      return x;
    }));
  };
  let body:Row=[],i=g.end,base=i;
  if(row[i]==="("){
    const end=groupEnd(row,i);
    body=row.slice(i,end);i=end;
  }
  const predicates:Row=[];
  if(row[i]==="where"){
    const from=++i;
    while(i<row.length&&row[i]!=="{"&&row[i]!==";")i=row[i]==="("||row[i]==="["?groupEnd(row,i):i+1;
    predicates.push(...parts(row.slice(from,i)).map(text));
  }
  if(row[i]==="{"){
    need(!body.length&&groupEnd(row,i)===row.length,"multiple derive items");
    base=i;body=row.slice(i);
  }else need(row[i]===";"&&i+1===row.length&&kind===Data.Struct,"unexpected data item suffix");
  let offset=base+1;
  const variants=kind===Data.Enum?parts(body.slice(1,-1)).map(r=>{
    const {end}=attributes(r,0);
    const v=variant(word(r[end]),r.slice(end+1),offset+end+1);
    offset+=r.length+1;return v;
  }):[variant(name,body,base)];
  const lo=Buffer.byteLength(source.slice(0,offsets[start]));
  return new Structure(new DeriveInput(name,kind,variants,new Generics(params,predicates),new Span(lo,lo+row[start].length)));
}
