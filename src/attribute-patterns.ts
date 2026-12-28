// Disjunctions of tuple patterns and boxed records with optional fields.
// A parsed unit attribute cannot match this subset. Carry all other
// discriminants through the input so an unrelated variant is never a hit.
import {parts,type Row} from "./item-syntax";
import {attributePatterns} from "./lint-find";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function patternTests(scope:RecordScope,record:RecordBinding,args:Row,cx:string,id:string){
  const xs=parts(args);
  need(xs.length===3&&shape(xs[0],cx)&&shape(xs[1],id),"attribute subject");
  const kinds=attributePatterns(scope,"find_attr",args,cx,id,xs[2].join(" "));
  const names=[...kinds.keys()],tags=new Map<string,number>(),fields=new Set<string>();
  const payloads=new Map<number,string>(),tests:Row=[],tested=new Set<string>();
  for(const row of parts(xs[2].map(t=>t==="|"?"," :t))){
    const wildcard=shape(row,"@key(..)"),field=shape(row,"@key(@record { @field:Some(..),.. })");
    const a=wildcard??field;
    need(a&&typeName(a.key)===a.key&&!scope.find([a.key]),"expected attribute variant");
    const tuple=kinds.get(a.key)?.tuple,tag=names.indexOf(a.key);
    need(tuple?.length,"expected a payload");
    tags.set(a.key,tag);
    let test="attr.tag === "+a.key;
    if(field){
      need(field.record===record.name&&tuple.length===1&&shape(tuple[0],"Box<"+field.record+">")&&
        scope.prelude("Some")&&!tags.has(field.record),"unverified boxed attribute");
      const key=typeName(field.field);
      signature(record.owner,"pub "+key+":Option<(Symbol,Span)>,");
      const d=record.owner.source().items.get(field.record)!;
      need(parts(d.row.slice(d.start+3,-1)).some(r=>shape(r,"pub "+key+":Option<(Symbol,Span)>")),"optional symbol field");
      fields.add(key);
      need(!payloads.has(tag)||payloads.get(tag)===record.name,"unreachable record pattern");
      payloads.set(tag,record.name);
      test+=" && attr."+field.key+"."+key+" !== null";
    }else{
      need(!payloads.has(tag),"repeated wildcard");
      const slots=tuple.map(t=>{
        need(t.length===1&&(t[0]==="Span"||t[0]==="Symbol"),"unsupported attribute tuple");
        return t[0]==="Span"?"Span":"string";
      });
      payloads.set(tag,"readonly ["+slots.join(", ")+"]");
    }
    need(!tested.has(test),"duplicate attribute condition");
    tested.add(test);tests.push(test);
  }
  need(fields.size&&tags.size,"expected a record projection");
  const others=names.flatMap((name,i)=>{
    const v=kinds.get(name)!;
    return !payloads.has(i)&&(v.fields||v.tuple)?[i]:[];
  });
  const types=[...payloads].map(([i,p])=>"{ readonly tag: "+i+"; readonly "+names[i]+": "+p+" }");
  if(others.length)types.push("{ readonly tag: "+others.join(" | ")+" }");
  return {tags,condition:tests.join(" ||\n                "),
    contract:[
      "export interface "+record.name+" {",
      ...[...fields].map(key=>"    readonly "+key+": readonly [string, Span] | null;"),
      "}",
      "type Parsed = "+types.join("\n    | ")+";",
      "export type Attribute = { readonly tag: 0; readonly v0: number | Parsed } | { readonly tag: 1 | 2 };",
    ].join("\n")};
}
