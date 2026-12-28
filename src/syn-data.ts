import type {Entry} from "./associated-impl-syntax";
import {parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {identifierToken} from "./rust";
import {need} from "./traversal-model";

// A handler can keep private state in local records and choose its mode
// with a local unit enum. These names belong to this translation alone.
export class SynData {
  records=new Map<string,Map<string,string>>();
  enums=new Map<string,Set<string>>();
  code=new Map<number,string>();
  constructor(entries:Entry[],use:(name:string)=>void){
    for(const {d,at,kind} of entries){
      if(kind==="fn")continue;
      const [type,name,left,...body]=d.row;
      need(type===kind&&identifierToken(name)&&typeName(name)===name&&left==="{"&&body.pop()==="}"&&
        !d.attrs.length&&!d.vis&&!this.has(name),"unsupported syntax data item");
      const fields=parts(body);
      if(kind==="enum"){
        const options=new Set<string>();
        for(const r of fields){
          need(r.length===1&&identifierToken(r[0])&&typeName(r[0])===r[0]&&!options.has(r[0]),"expected a unit variant");
          options.add(r[0]);
        }
        need(options.size,"empty mode");
        this.enums.set(name,options);
        this.code.set(at,"enum "+name+" { "+[...options].join(", ")+" }");
      }else{
        const props=new Map<string,string>(),lines:Row=[];
        for(const [id,colon,...type] of fields){
          need(identifierToken(id)&&typeName(id)===id&&colon===":"&&!props.has(id),"invalid derive field");
          const t=type.join("");
          need(t==="Option<Ident>"||t==="bool","unsupported state property");
          if(t!=="bool")use("Ident");
          props.set(id,t==="bool"?"bool":"MaybeIdent");
          lines.push("    "+id+": "+(t==="bool"?"boolean":"Ident | null")+",");
        }
        need(props.size,"empty state");
        this.records.set(name,props);
        this.code.set(at,"type "+name+" = {\n"+lines.join("\n")+"\n};");
      }
    }
  }
  has(name:string){return this.records.has(name)||this.enums.has(name);}
}
