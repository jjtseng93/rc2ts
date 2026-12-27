// A use can introduce a type, its value namespace, or both. Resolve the
// two sides of a glob separately. In particular, two same-named types
// in different crates keep distinct enum values and distinct TS types.
import {BodyInputs,ensure,readType} from "./body-inputs";
import {sameBinding,type Vars} from "./input-shapes";
import {type Row} from "./item-syntax";
import {typeName,variants} from "./record-fields";
import {recordDeclarations,type Declaration,type RecordBinding,type RecordIndex} from "./record-index";
import {id} from "./receiver-inputs";
import {decl,scalar,ty,type Type} from "./receiver-types";
import {checkSimilarity} from "./similarity";
import {unitEnum} from "./unit-enum";
import type {Use} from "./use";

type EnumView={b:RecordBinding;source:Declaration;ts:string;keys:Set<string>};
type Route={source:Use;b:RecordBinding;alias:string;unit?:EnumView};
function unit(b:RecordBinding):EnumView|undefined{
  if(b.kind!=="enum")return;
  const external=b.owner.registry&&b.owner.packageTokens?.();
  const source=external?recordDeclarations(external).items.get(b.name):b.owner.local?decl(b):undefined;
  if(!source)return;
  const {start,row}=source;
  if(row[start]!=="enum"||row[start+2]!=="{"||row.at(-1)!=="}")return;
  const members=variants(row.slice(start+3,-1));
  if(!members.size||[...members.values()].some(v=>v.tuple||v.fields))return;
  const keys=new Set([...members.keys()].map(typeName));
  const ts=unitEnum(typeName(b.name),[...keys].map(name=>({name,docs:[]})));
  checkSimilarity(id(b),row.join(" "),ts);
  return {b,source,keys,ts};
}

export class FunctionInputs extends BodyInputs {
  private namesByPath=new Map<string,Route>();
  private named=new Map<string,Use>();
  private globs:Use[]=[];
  readonly helpers=new Set<string>();
  constructor(ctx:RecordIndex,readonly sourceUses:Use[]){
    super(ctx,[]);
    for(const u of sourceUses){
      ensure(!u.vis&&!u.extern&&!u.selfImport,"unsupported function import");
      if(u.glob){this.globs.push(u);continue;}
      ensure(!this.named.has(u.local),"overlapping named import");
      this.named.set(u.local,u);
    }
    ensure(this.globs.length<=1,"ambiguous glob");
  }
  private register(key:string,b:RecordBinding){
    const found=this.namesByPath.get(key);
    if(found){ensure(sameBinding(found.b,b),"ambiguous enum or type");return found;}
    const source=this.named.get(key)??this.globs[0];
    ensure(source&&sameBinding(this.scope.find([key]),b)&&sameBinding(this.scope.find(
      source.glob?[...source.path,key]:source.path),b),"unresolved input "+key);
    const e=unit(b);
    const alias=typeName(key);
    const route={source,b,alias,unit:e};
    this.namesByPath.set(key,route);
    if(e){
      const v=this.view(b),spec=this.ctx.relative(this.scope,source.glob?"prelude":"imports");
      ensure(!v.contract&&!v.members.size,"ambiguous enum input");
      v.contract="export type "+v.name+" = import("+JSON.stringify(spec)+")."+b.name+";";
    }else{
      const entry=source.glob?{...source,path:[...source.path,key],glob:false,local:key}:source;
      this.routes.set(key,entry);this.uses.push(entry);
      super.use([key],b);
    }
    return route;
  }
  resolve(row:Row,vars:Vars){
    if(row.length===1&&!vars.types.has(row[0])){
      const b=this.scope.find(row);
      if(b?.kind==="enum"&&b.owner.registry){
        ensure(this.register(row[0],b).unit,"unsupported external enum");
        return ty(b.name,[],b);
      }
    }
    return readType(this.scope,row,vars);
  }
  override use(path:Row,b:RecordBinding){
    ensure(path.length===1,"expected direct type use");
    return this.register(path[0],b).alias;
  }
  override type(row:Row,t:Type):string{
    if(!t.binding&&scalar(t.name)){this.helpers.add(t.name);return t.name;}
    return super.type(row,t);
  }
  variant(path:Row){
    ensure(path.length===2,"expected a qualified variant");
    const b=this.scope.find([path[0]]);
    ensure(b?.kind==="enum","unknown enum "+path[0]);
    const route=this.register(path[0],b);
    ensure(route.unit?.keys.has(path[1]),"unknown unit variant "+path.join("::"));
    return {type:ty(b.name,[],b),ts:route.alias+"."+typeName(path[1])};
  }
  debug(t:Type,text:string){
    const b=t.binding;
    ensure(b?.owner.local&&decl(b).attrs.some(a=>a[0]==="derive"&&a.includes("Debug")),"unknown Debug");
    const route=[...this.namesByPath.values()].find(r=>sameBinding(r.b,b));
    ensure(route,"unbound Debug");
    if(route.unit){this.helpers.add("debug");return "debug("+route.alias+", "+text+")";}
    this.member(b,"fmt",'fmt(f: import("@rc2ts/compat").fmt.Formatter): import("@rc2ts/compat").fmt.Result;');
    this.helpers.add("debug_value");
    return "debug_value("+text+")";
  }
  protected override imports(_names:Row,spec:string){
    const lines:Row=[];
    const routes=[...this.namesByPath.values()];
    ensure(this.sourceUses.every(u=>routes.some(r=>r.source===u)),"unused import");
    for(const glob of [false,true]){
      const slots=glob?routes.filter(r=>r.source.glob):this.sourceUses.filter(u=>!u.glob).map(u=>this.namesByPath.get(u.local)!);
      if(!slots.length)continue;
      const key=glob?"prelude":"imports",defs:Row=[],types:Row=[],items:Row=[],declared=new Set<string>();
      for(const {alias,b,unit} of slots){
        ensure(!declared.has(b.name),"overlapping exported name "+b.name);
        declared.add(b.name);
        const title=b.name===alias?b.name:b.name+" as "+alias;
        if(unit){defs.push(unit.ts);items.push(title);}
        else{
          const src=this.view(b).name;
          types.push(src===b.name?src:src+" as "+b.name);
          items.push("type "+title);
        }
      }
      if(types.length)defs.push("export type { "+types.join(", ")+" } from "+JSON.stringify(spec)+";");
      this.ctx.provide(this.scope,key,defs.join("\n")+"\n");
      lines.push("import { "+items.join(", ")+" } from "+JSON.stringify(this.ctx.relative(this.scope,key))+";");
    }
    if(this.helpers.size)lines.push("import { "+[...this.helpers].map(k=>scalar(k)?"type "+k:k).join(", ")+' } from "@rc2ts/compat";');
    return lines;
  }
}
