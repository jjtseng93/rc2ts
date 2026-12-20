import {functionHeader,type Row} from "./item-syntax";
import {metadataAttribute} from "./item-attributes";
import {indent,hasDefaults,type Expression} from "./record-code";
import {RecordFunctions,signature,type FunctionItem} from "./record-functions";
import {underlying,type Ref,type Definition} from "./record-schema";

type Item={ts:string;source:string};

// Follow unqualified calls in the actual impl module. Only a completely
// translated call graph can add a method or a helper to a projection.
class Implementation extends RecordFunctions{
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    if(call&&path.length===1&&!this.locals.has(path[0])&&!this.functions.has(path[0])){
      const binding=this.schema.find(this.scope,path);
      if(binding?.kind==="fn"&&binding.owner===this.scope){
        const decl=this.scope.source().items.get(binding.name);
        if(!decl||decl.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("unverified helper "+path[0]);
        const fn=signature(this.schema,this.scope,decl.row,decl.start,decl.vis);
        if(fn.result.name!=="void"||fn.name!==path[0])throw SyntaxError("unsupported record helper "+path[0]);
        this.functions.set(fn.name,fn);
      }
    }
    return super.invoke(path,args,call,expected);
  }
}

export function tableMethods(code:RecordFunctions,def:Definition,helpers:Map<string,Item>){
  if(!hasDefaults(def))return;
  const {schema,methods,scope}=code;
  const lines:string[]=[],sources:string[]=[];
  const sealed=schema.sealed;
  schema.sealed=true;
  try{
    for(const member of schema.members(def)){
      if(member.scope!==scope)continue;
      const {row,start,vis}=member,h=functionHeader(row,start);
      if(!h||h.generics.length||h.predicates.length||!h.params.some(p=>p[2]==="&"&&p[3]==="["))continue;
      const impl=new Implementation(schema,scope,code.env,def);
      impl.imports=new Map(code.imports);
      impl.functions=new Map(schema.procedures.get(scope));
      const added=new Map<string,Item>();
      let fn:FunctionItem,ts:string;
      try{
        fn=signature(schema,scope,row,start,vis,def);
        if(fn.receiver?fn.result.name!=="void":underlying(fn.result).name!=="BTreeMap")continue;
        ts=impl.emit(fn,"class");
        const group=new Implementation(schema,scope,code.env);
        group.imports=impl.imports;
        group.functions=impl.functions;
        // Emitting a helper may discover another helper in the same module.
        for(const [name,helper] of group.functions){
          if(helpers.has(name))continue;
          const body=group.emit(helper);
          const internal=helper.params.some(p=>p.iterator);
          const exported=!internal&&!body.startsWith("export ")?"export ":"";
          added.set(name,{ts:exported+body,source:helper.source.join(" ")});
        }
      }catch(error){
        if(!(error instanceof SyntaxError))throw error;
        // Unsupported unrelated methods cannot block use of the fields.
        (def.unavailable??=new Map()).set(h.name,error);
        continue;
      }
      const set=methods.get(def)??new Map<string,FunctionItem>();
      if(set.has(fn.name)||def.fields?.has(fn.name)||["constructor","with","prototype"].includes(fn.name))
        throw SyntaxError("duplicate record method "+fn.name);
      set.set(fn.name,fn);
      methods.set(def,set);
      for(const [name,item] of added)helpers.set(name,item);
      schema.procedures.set(scope,impl.functions);
      code.imports=impl.imports;
      lines.push(indent(ts));
      sources.push(row.join(" "));
    }
  }finally{schema.sealed=sealed;}
  if(lines.length)return {lines,source:"\nimpl "+def.name+" { "+sources.join(" ")+" }"};
}
