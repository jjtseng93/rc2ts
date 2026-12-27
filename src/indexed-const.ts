// A const generic is carried both as a literal type and as a runtime value.
// Competing inherent and trait methods use concrete borrowed views. The
// visitor still dispatches through the trait supplied by the caller.
import {implementationItems} from "./associated-impl-syntax";
import {IndexContracts} from "./collection-contract";
import {collections} from "./collection-types";
import {indexedBody,type Layout} from "./indexed-build";
import {growableStorage} from "./indexed-schema";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {Declaration,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

type Routine={fn:Method;at:number;mode:string;flag:string;args:Row;trait?:string};
function routine(d:Declaration){
  const f=method(d,false,true);
  need(f?.body&&!d.attrs.length&&!f.predicates.length&&d.row[d.start]==="fn","unsupported method header");
  if(f.name!=="new")typeName(f.name);
  return f;
}
function layoutOf(tokens:Row,scope:RecordScope){
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  need(plan&&["Ord","Iterator","Vec","assert","assert_eq"].every(n=>scope.prelude(n))&&
    scope.primitive("usize")&&scope.primitive("bool"),"missing collection prelude");
  const [first,...rest]=plan.items,{row,start}=first.d,open=row.indexOf("{",start);
  const head=shape(row.slice(start,open),"struct @type<@key:@idx,const @flag:bool=@default>");
  need(head&&first.d.vis==="pub"&&!first.d.attrs.length&&["true","false"].includes(head.default),"expected a bool const and numeric index");
  const type=typeName(head.type),key=typeName(head.key),flag=typeName(head.flag),idx=typeName(head.idx);
  const owner=scope.find([type]),bound=scope.find([idx]);
  need(owner?.owner===scope&&decl(owner).row.join(" ")===row.join(" ")&&bound,"unverified record");
  const fields=new Map<string,string>(),counts=new Set<string>(),args=new Map<string,Row>();
  let vector="";
  for(const f of recordFields(row.slice(open+1,-1)).values()){
    need(!f.vis&&!f.initial,"unsupported field");
    const v=shape(f.type,"@vector<@key,usize>",{key});
    if(v){
      need(!vector||vector===v.vector,"mixed index storage");
      vector=typeName(v.vector);fields.set(f.name,vector+"<"+key+", usize>");
    }else{
      need(shape(f.type,"Vec<@key>",{key}),"unsupported vector element");
      fields.set(f.name,"Vec<"+key+">");
    }
  }
  const store=scope.find([vector]);
  need(vector&&store,"missing indexed storage");
  const supported=growableStorage(store,bound);
  const required=new Set<string>();
  let path:Row|undefined;
  for(const u of plan.groups.flat()){
    const ref=scope.find(u.path);
    need(!u.glob&&!u.selfImport&&ref!==undefined&&sameBinding(scope.find([u.local]),ref)&&!required.has(u.local),"ambiguous collection import");
    if(u.local!==idx&&u.local!==vector){
      const parent=u.path.slice(0,-1);
      need(u.local===ref.name&&(!path||path.join("::")===parent.join("::")),"unrelated trait import");
      path=parent;
    }
    required.add(u.local);
  }
  need(required.delete(idx)&&required.delete(vector)&&path,"missing storage or trait imports");
  const contracts=new IndexContracts(scope,path),routines:Routine[]=[],methods=new Set<string>();
  const layout:Layout={type,key,flag,vector,fields,counts,args};
  function free(f:Method){
    need(!f.decl.vis&&!f.receiver&&!f.result.length&&f.generics.length===1&&
      shape(f.generics[0],"@key:@idx+Ord",{key,idx}),"unknown generic helper");
    const args=f.params.map(p=>{
      need(!p.mutable,"mutable parameter");
      const r=p.type;
      if(r.join("")==="usize")return "usize";
      if(shape(r,"&mut dyn Iterator<Item=@key>",{key}))return "Iterator<"+key+">";
      if(shape(r,"&mut Vec<@key>",{key}))return "Vec<"+key+">";
      need(shape(r,"&mut @vector<@key,usize>",{key,vector}),"unknown builder parameter");
      return vector+"<"+key+", usize>";
    });
    need(!layout.args.has(f.name),"duplicate builder");
    layout.args.set(f.name,args);return args;
  }
  let slot="",supertrait="",base="";
  for(const {kind,d,at} of rest){
    if(kind==="fn"){
      const fn=routine(d);
      routines.push({fn,at,mode:"free",args:free(fn),flag:""});
      continue;
    }
    const {row,start}=d,open=row.indexOf("{",start),h=row.slice(start,open);
    need(kind==="impl"&&!d.vis&&!d.attrs.length,"unknown collection item");
    const spec={idx,key,type,flag};
    const inherent=shape(h,"impl<@key:@idx+Ord,const @flag:bool>@type<@key,@flag>",{...spec})||
      shape(h,"impl<@key:@idx+Ord>@type<@key,@value>",{...spec});
    const trait=shape(h,"impl<@key:@idx,const @flag:bool>@trait for @type<@key,@flag>",{...spec})||
      shape(h,"impl<@key:@idx+Ord,const @flag:bool>@trait for @type<@key,@flag>",{...spec})||
      shape(h,"impl<@key:@idx+Ord>@trait for @type<@key,@value>",{...spec});
    const value=(trait??inherent)?.value??flag;
    need((inherent||trait)&&[flag,"true","false"].includes(value),"invalid const implementation");
    const impl=[...members(row,open)];
    if(trait){
      need(required.delete(trait.trait),"unknown trait binding");
      contracts.add(trait.trait,impl,key);
    }
    let pos=at+open+1;
    for(const member of impl){
      const at=pos;pos+=member.row.length;
      const alias=shape(member.row.slice(member.start),"type @slot=@key;",{key});
      if(alias){
        need(trait&&!slot&&contracts.associated.has(alias.slot),"unexpected associated type");
        slot=alias.slot;supertrait=trait.trait;continue;
      }
      const fn=routine(member),params=fn.params;
      need(!fn.generics.length,"generic method");
      if(!trait){
        need(member.vis==="pub"&&!methods.has(fn.name),"unknown inherent function");methods.add(fn.name);
        if(!fn.receiver){
          need(value===flag&&params.length===2&&!params[0].mutable&&params[0].type.join("")==="usize"&&
            params[1].mutable&&shape(params[1].type,"Vec<(@key,@key)>",{key})&&fn.result.join("")==="Self","unknown factory");
          routines.push({fn,at,mode:"factory",args:["usize","Vec<["+key+", "+key+"]>"],flag});
        }else{
          need(fn.receiver==="shared"&&params.length===1&&params[0].type.join("")===key&&
            shape(fn.result,"&[@key]",{key}),"expected borrowed slice");
          routines.push({fn,at,mode:"slice",flag:value,args:[key]});
        }
      }else if(fn.result.join("")==="usize"){
        need(value===flag&&!params.length,"unknown count function");
        counts.add(fn.name);
        if(trait.trait===supertrait){need(!base,"multiple required parent methods");base=fn.name;}
        routines.push({fn,at,mode:"count",trait:trait.trait,flag,args:[]});
      }else{
        need(slot&&params.length===1&&(params[0].type.join("")===key||shape(params[0].type,"Self::@slot",{slot}))&&
          shape(fn.result,"impl Iterator<Item=Self::@slot>",{slot}),"expected an item iterator");
        routines.push({fn,at,mode:"view",trait:trait.trait,flag:value,args:[key]});
      }
    }
  }
  need(!required.size&&base&&routines.some(r=>r.mode==="factory"),"incomplete collection");
  const symbols=[...contracts.bindings.keys(),key,flag,type,type+"Base",idx,vector,"Cursor","Vec","I","Key","assert","assert_eq","Iterator","usize","bool",...args.keys()];
  need(new Set(symbols).size===symbols.length,"ambiguous generated names");
  return {plan,layout,routines,idx,def:head.default,contracts,base,slot,supported};
}

export function indexedConstModel(tokens:Row,scope:RecordScope){
  return layoutOf(tokens,scope);
}
function emit(tokens:Row,ctx:RecordIndex){
  const {plan,layout,routines,idx,def,contracts,base,slot}=layoutOf(tokens,ctx.scope);
  const {notes}=plan,{type,key,flag,vector,fields}=layout;
  const group=contracts.bindings.values().next().value!.owner;
  const ns=typeName(group.id.split("::").at(-1)![0]);
  const generic="<"+key+" extends "+idx+", const "+flag+" extends bool",params=generic+" = "+def+">";
  const name=type+"<"+key+", "+flag+">",data=[...fields].map(([n,t])=>n+": "+t).join(", ");
  const header=notes(plan.items[0].at),body:Row=[...notes(plan.items[0].at+plan.items[0].d.row.length),
    "abstract class "+type+"Base"+params+" {",
    "    protected constructor(protected self: { "+data+" }, protected "+key+": Key<"+key+">, protected "+flag+": "+flag+") {}"];
  let open="base";
  const countTypes=routines.filter(r=>r.mode==="count").map(r=>ns+"."+r.trait);
  for(const {fn,mode,trait,at,flag:value,args} of routines){
    const before=notes(at+1),self=type+"<"+key+", "+value+">";
    const variables=fn.params.map((p,i)=>typeName(p.name)+": "+args[i]);
    const start=at+fn.decl.row.length-fn.body!.length-1;
    const render=()=>indexedBody({layout,fn,args,flag:value,start,notes});
    const suffix=notes(start);
    if(mode==="factory"||mode==="slice"){
      need(open==="base","non-contiguous inherent impl");
      let sig:string,lead="";
      if(mode==="factory"){
        variables.push(key+": Key<"+key+">",flag+": "+flag);
        sig="static "+fn.name+generic+">("+variables.join(", ")+"): "+name;
      }else{
        variables.unshift("this: "+self);
        sig=fn.name+"("+variables.join(", ")+")";
        lead="const { self } = this;\n";
      }
      body.push(indent([...before,...suffix,sig+" {",indent(lead+render()),"}"].join("\n")));
    }else if(mode==="free"){
      need(open==="base"||!open,"unexpected builder location");
      if(open)body.push("}","");open="";
      body.push(...before,...suffix,"function "+fn.name+"<"+key+" extends "+idx+">(",indent(variables.join(",\n")+","),") {",
        indent(render()),"}","");
    }else if(mode==="count"){
      need(!open||open==="count","non-contiguous count impl");
      if(!open){
        body.push("export class "+type+params+" extends "+type+"Base<"+key+", "+flag+"> implements "+countTypes.join(", ")+" {",
          "    declare "+slot+": "+key+";");
        open="count";
      }
      body.push(indent([...before,...suffix,fn.name+"(): usize {","    const { "+flag+", self } = this;",indent(render()),"}"].join("\n")));
    }else{
      const arg=fn.params[0].name,view=value===flag?"bool":value;
      need(trait&&shape(fn.body!,"self.@name(@arg).iter().cloned()",{name:fn.name,arg})&&
        routines.some(r=>r.mode==="slice"&&r.fn.name===fn.name&&(r.flag===flag||r.flag===value)),"unknown trait delegation");
      if(open)body.push("}","");open="";
      body.push(...before,...suffix,"export class "+trait+"<"+key+" extends "+idx+"> implements "+ns+"."+trait+" {",
        "    declare "+slot+": "+key+";",
        "    constructor(private self: "+type+"<"+key+", "+view+">) {}",
        "    "+base+"() { return this.self."+base+"(); }",
        "    "+fn.name+"("+variables.join(", ")+") {","        return this.self."+fn.name+"("+arg+").iter().cloned();","    }","}","");
    }
  }
  need(!open,"incomplete class layout");
  const src='import type {usize,Iterator} from "'+collections+'";\n'+[...contracts.interfaces.values()].join("\n")+"\n";
  const spec=ctx.inputs(ctx.scope,src);
  const names=[idx==="Idx"?idx:"Idx as "+idx,"Indices as "+vector,"List as Vec","Cursor as Iterator","assert","assert_eq","usize","I","Key","bool"];
  return [...header,"import { "+names.join(", ")+" } from "+JSON.stringify(collections)+";",
    "import type * as "+ns+" from "+JSON.stringify(spec)+";","",...body,...notes(Infinity),""].join("\n").trimEnd()+"\n";
}
export function indexedConst(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("const")||!tokens.includes("dyn")||!tokens.includes("Iterator")||!tokens.includes("Vec"))return;
  try{return emit(tokens,get());}catch(e){if(!(e instanceof SyntaxError))throw e;}
}
