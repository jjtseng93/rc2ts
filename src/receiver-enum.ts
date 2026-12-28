// Resolve field and tuple variants used by constructors. A unit-only enum
// has ordinal values. Mixed variants retain all payloads, including every
// unnamed slot, even when a particular factory only constructs one variant.
import {enumFactories} from "./receiver-units";
import {type Row,parts} from "./item-syntax";
import {memberName,typeName,variants,type Variant} from "./record-fields";
import {type RecordBinding} from "./record-index";
import {type Portion,type ReceiverGraph} from "./receiver-contract";
import {id} from "./receiver-inputs";
import {decl,formals,resolve,type Type} from "./receiver-types";

export function copied(b:RecordBinding){
  return b.owner.prelude("Copy")&&decl(b).attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
    parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]==="Copy"));
}

export function valueType(b:RecordBinding,row:Row){
  const t=resolve(b.owner,row,new Map());
  if(t.borrow||t.args.length||row.length!==1||t.name!==row[0])throw SyntaxError("expected a simple value type");
  return t;
}
type EnumInfo={unitValues?:boolean;methods?:Map<string,Type>;cases:Map<string,Variant>;mode:"unit"|"named"|"tuple"|"ordinal"};
export class ValueEnums{
  tables=new Map<string,EnumInfo>();
  constructor(readonly graph:ReceiverGraph){}
  field(p:Portion,t:Type):string{
    if(t.binding?.kind==="enum")this.add(t.binding);
    if(t.binding&&!this.graph.roots.has(id(t.binding)))throw SyntaxError("unsupported constructor field "+t.name);
    return this.graph.text(p,t);
  }
  add(b:RecordBinding,ordinal=false){
    const known=this.tables.get(id(b));
    if(known)return known;
    const {row,vis}=decl(b),{end,params}=formals(b);
    if(vis!=="pub"||b.kind!=="enum"||!b.owner.local||params.length||row[end]!=="{"||!copied(b))
      throw SyntaxError("expected a public Copy enum "+b.name);
    const cases=variants(row.slice(end+1,-1)),list=[...cases.values()],hasTuple=list.some(c=>c.tuple);
    const name=typeName(b.name),p=this.graph.section(b.owner);
    if(!cases.size||hasTuple&&list.some(c=>c.fields))throw SyntaxError("unsupported enum payloads");
    const mode=hasTuple?ordinal?"ordinal":"tuple":list.some(c=>c.fields)?"named":"unit";
    const table:EnumInfo={cases,mode};
    this.tables.set(id(b),table);
    if(this.graph.roots.has(id(b)))throw SyntaxError("conflicting constructor type "+name);
    this.graph.roots.set(id(b),b);
    const text=(row:Row)=>this.field(p,valueType(b,row));
    let ts:string;
    if(mode==="unit"){
      ts=["export enum "+name+" {",...list.map(c=>"    "+memberName(c.name)+","),"}"].join("\n");
    }else if(mode==="ordinal"){
      p.compat.add("variant");
      p.compat.add("Variant");
      const arms=list.map((c,i)=>{
        if(c.tuple&&c.tuple.length!==1)throw SyntaxError("expected a single enum field "+c.name);
        const expr=c.tuple?"variant("+i+")<"+text(c.tuple[0])+">":String(i);
        return "    "+memberName(c.name)+": "+expr+",";
      });
      ts=["export const "+name+" = {",...arms,"} as const;","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
    }else if(mode==="named"){
      const arms=list.map(c=>{
        if(!c.fields)return JSON.stringify(c.name);
        const fields=[...c.fields].map(([key,f])=>{
          if(f.initial||f.vis)throw SyntaxError("unsupported variant field");
          return key+": "+text(f.type);
        });
        return "{ "+c.name+": { "+fields.join("; ")+" } }";
      });
      ts="export type "+name+" =\n    | "+arms.join("\n    | ")+";";
    }else{
      p.compat.add("tuple");
      p.compat.add("Variant");
      const arms=list.map(c=>{
        const tag=JSON.stringify(c.name);
        const expr=c.tuple?"tuple("+tag+")<["+c.tuple.map(text).join(", ")+"]>":"["+tag+"] as ["+tag+"]";
        return "    "+c.name+": "+expr+",";
      });
      ts=["export const "+name+" = {",...arms,"};","export type "+name+" = Variant<typeof "+name+">;"].join("\n");
    }
    const helpers=mode==="unit"?enumFactories(this.graph,b,cases):undefined;
    table.methods=helpers?.methods;
    p.add(b,row.join(" ")+(helpers?.source??""),ts+(helpers?.ts??""));
    return table;
  }
}
