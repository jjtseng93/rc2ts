import type {Entry} from "./associated-impl-syntax";
import {attributeComment} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {recordFields,typeName,variants} from "./record-fields";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

// Materialize a family of unit, unary and named variants. Payload fields
// remain on the source type; only tag numbers and JS member names are
// shared with the constructor layer.
export class UnaryCases {
  readonly values=new Map<string,Map<string,number>>();
  private slots=new Map<string,{tag:number;field?:string;named?:boolean}>();
  readonly records=new Map<string,Map<string,string>>();
  readonly payload=new Map<string,Map<string,string>>();
  constructor(
    private resolve:Pick<ResolveUse,"isDerive">,
    private macros:Set<string>,private locals:Set<string>,
    private aliases:Map<string,string>,private note:(at:number)=>Row,
  ){}
  private type(row:Row){
    const key=row.join("");
    if(row.length===1&&this.locals.has(key))return typeName(key);
    const name=this.aliases.get(key);
    if(name)return name;
    if(row.length===4&&row[0]==="Option"&&row[1]==="<"&&row[3]===">"&&this.locals.has(row[2]))
      return "Option<"+typeName(row[2])+">";
    throw SyntaxError("unsupported adjustment input "+key);
  }
  emit({at,kind,d:{row,attrs,start}}:Entry,borrow:string){
    const docs=this.note(at+1);
    const seen=new Set<string>();
    for(const a of attrs){
      need(a[0]==="derive"&&a[1]==="("&&a.at(-1)===")","data attributes");
      for(const [id,...trail] of parts(a.slice(2,-1))){
        const derive=this.macros.has(id)?this.resolve.isDerive?.(id,[]):["Clone","Debug","Copy","PartialEq","Eq","Hash"].includes(id);
        need(!trail.length&&derive&&!seen.has(id),"data derive "+id);
        seen.add(id);
      }
      docs.push(attributeComment(["#","[",...a,"]"]));
    }
    const name=typeName(row[start+1]),begin=row.indexOf("{"),block=row.slice(begin+1,-1);
    const head=row.slice(0,begin).slice(start-1);
    need(start>0&&row.at(-1)==="}"&&this.locals.has(name),"public data family");
    let pos=begin+1;
    const fields:Row=[];
    const line=(id:string,text:string)=>{
      const i=row.indexOf(id,pos);
      need(i>=pos,"variant source");
      fields.push(...this.note(at+i+1).map(t=>"    "+t),"    "+text+",");
      pos=i+1;
    };
    if(kind==="struct"){
      const lifetime=shape(head,"pub struct "+name+"<'tcx>");
      need(lifetime||shape(head,"pub struct "+name),"record formals");
      const map=new Map<string,string>();
      for(const [id,f] of recordFields(block)){
        need(f.vis==="pub"&&!f.initial,"record visibility");
        const t=this.type(f.type);
        need(!t.includes("$tcx")||lifetime,"record lifetime");
        map.set(id,t);line(id,id+": "+t);
      }
      this.records.set(name,map);
      return [...docs,"export interface "+name+(lifetime?"<$tcx>":"")+" {",...fields,"}"];
    }
    need(kind==="enum"&&shape(head,"pub enum "+name),"enum formals");
    const all=variants(block),tagged=[...all.values()].some(v=>v.tuple||v.fields);
    need(all.size,"inhabited enum");
    const tags=new Map<string,number>(),data=new Map<string,string>();
    for(const [key,v] of all){
      let field:string|undefined,t="void";
      if(v.fields){
        const members:Row=[];
        for(const [id,f] of v.fields){
          need(!f.vis&&!f.initial&&id!=="tag","named field");
          members.push(typeName(id)+":"+this.type(f.type));
        }
        t="{"+members.join(";")+"}";
      }else if(v.tuple){
        need(v.tuple.length===1,"single payload");
        t=this.type(v.tuple[0]);
        field=t===borrow||t==="hir.Mutability"?"mutbl":t==="hir.Safety"?"safety":
          t==="FieldIdx"?"field":key[0].toLowerCase()+key.slice(1);
        need(field!=="tag","payload field");
      }
      const old=this.slots.get(key),tag=tags.size;
      if(tagged){
        need(!old||old.tag===tag&&!(old.named&&field||old.field&&v.fields)&&(!old.field||!field||old.field===field),"unambiguous variant slot");
        this.slots.set(key,{tag,named:!!v.fields||old?.named,field:field??old?.field});
      }
      tags.set(key,tag);data.set(key,t);
      line(key,typeName(key)+(tagged?": "+t:""));
    }
    this.values.set(name,tags);this.payload.set(name,data);
    return [...docs,tagged?"export type "+name+" = Variant<{":"export enum "+name+" {",...fields,tagged?"}>":"}"];
  }
  api(a:Capture){
    const out:Row=[];
    for(const [name,entries] of this.values){
      const data=this.payload.get(name)!;
      if([...data.values()].every(t=>t==="void"))continue;
      const values=[...entries].map(([k,i])=>k+":"+i);
      out.push("export const "+name+"={"+values.join(",")+"} as const");
      if(name===a.mode){
        out.push("function into(this:Mode){return from(this)}","export const Self={",
          "    "+a.no+":{tag:"+name+"."+a.no+",into} as const,",
          "    "+a.yes+"({"+a.flag+"}:"+data.get(a.yes)!+"){return {tag:"+name+"."+a.yes+","+a.flag+",into} as const}",
          "}");
      }
    }
    out.push("type Slots={");
    for(const [key,{tag,field}] of this.slots)
      out.push("    "+key+":["+tag+(field?","+JSON.stringify(field):"")+"]");
    out.push("}",`export type Variant<T>={[K in keyof T]:K extends keyof Slots?{tag:Slots[K][0]}&
  (K extends "${a.yes}"|"${a.no}"?{into():hir.Mutability}:{})&
  (T[K] extends void?{}:Slots[K] extends [number,infer V extends string]?{[P in V]:T[K]}:T[K]):never}[keyof T]`);
    return out.join("\n");
  }
}
