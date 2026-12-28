// Unit implementors share default methods and the same borrowed
// context. Match their signatures by Rust identity in each module.
import {type RecordScope,type RecordBinding,type RecordIndex,type Declaration} from "./record-index";
import {typeName} from "./record-fields";
import {bind,decl,equal,formals,members,method,region,resolve,ty,type Method} from "./receiver-types";
import {parametersAt,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {metadata,shape} from "./record-repetitions";
import {moduleSpec} from "./collection-graph";
import {ProjectionImports} from "./projection-imports";
import {byteScan,flowSpecifier} from "./byte-scans";
import {threadString} from "./thread-strings";
import {binding,boolean,shared} from "./flow-bindings";
import {fieldAt} from "./receiver-inputs";
import {conditionalEnum,condition,type EnumRead,type BooleanRead} from "./conditional-enum";
import {contextFactory,type Factory} from "./context-factories";
import {selector} from "./flow-selectors";

export function unitImpl(scope:RecordScope,impl:Declaration,allowSpan=false){
  const {row,start}=impl,g=parametersAt(row,start+1);
  if(impl.vis||!metadata(impl.attrs)||g.params.length!==1||g.params[0][0]!=="'"||g.params[0].length!==2||
      row[g.end]!=="crate"||row[g.end+1]!=="::")throw SyntaxError("unsupported generic implementation");
  const a=parametersAt(row,g.end+3),name=typeName(row[a.end+1]),life=region(g.params[0]);
  if(row[a.end]!=="for"||row[a.end+2]!=="{"||a.params.length!==1||region(a.params[0])!==life)
    throw SyntaxError("unsupported trait arguments");
  const trait=resolve(scope,row.slice(g.end,a.end),bind(g.params)).binding;
  if(!trait||trait.kind!=="trait"||trait.name!==row[g.end+2]||trait.via===trait.owner||!trait.via.local||
     !trait.owner.local)throw SyntaxError("expected a trait imported from the crate root");
  const methods=new Map<string,Method>();
  for(const d of members(row,a.end+2)){
    const fn=method(d,true);
    if(!fn||d.vis||methods.has(fn.name))throw SyntaxError("unverified associated item");
    methods.set(fn.name,fn);
  }
  const [check]=[...methods.values()].filter(m=>m.params.length===1&&m.result.length);
  const [run]=[...methods.values()].filter(m=>m.params.length===2&&!m.result.length);
  if(methods.size!==2||!check||!run)throw SyntaxError("expected a predicate and a mutable visitor");
  shared(check,1);
  // A skipped argument must name an actual parameter. Only callers that
  // emit the corresponding tracing span may accept this attribute.
  let span:string|undefined;
  if(allowSpan&&run.decl.attrs.length===1){
    const attr=shape(run.decl.attrs[0],"@span(skip(self,@input,@body))",{
      input:run.params[0].name,body:run.params[1].name});
    if(attr){
      const m=scope.macro([attr.span]);
      if(!m||m.name!=="instrument"||m.owner.local||m.owner.id!=="tracing_attributes"||
          scope.macro(["tracing","instrument"])?.owner!==m.owner)
        throw SyntaxError("unverified instrument attribute");
      span=typeName(attr.span);
    }
  }
  shared(span?{...run,decl:{...run.decl,attrs:[]}}:run,2);
  const [arg,body]=run.params,vars=bind(g.params);
  const receiver=resolve(scope,arg.type,vars),data=resolve(scope,body.type,vars);
  if(!receiver.binding||receiver.borrow||!data.binding||data.borrow!=="mut"||
      [receiver,data].some(t=>t.args.length!==1||t.args[0].name!==life||t.binding!.name!==t.name)||
      arg.type[0]!==receiver.name||body.type[2]!==data.name||arg.name===body.name||
      check.params[0].type.slice(0,3).join("")!=="&crate::")
    throw SyntaxError("incompatible visitor parameters");
  return {name,trait,check,run,receiver,data,life,span};
}
export type UnitImpl=ReturnType<typeof unitImpl>;

function names(scope:RecordScope,methods:Method[],imports:ProjectionImports){
  const [first,next]=methods;
  if(methods.length!==2||methods.some(fn=>!fn.body||shared(fn,0).result.join(" ")!=="& ' static str")||
     !scope.primitive("str")||!/^(?:core|std)::any::type_name$/.test(scope.find(["std","any","type_name"])?.external??""))
    throw SyntaxError("expected two static name methods");
  const a=shape(first.body!,"const { @f(std::any::type_name::<Self>()) }");
  const b=shape(next.body!,"@f(self.@name())",{name:first.name});
  if(!a||!b)throw SyntaxError("unsupported static name expression");
  const table=threadString(binding(scope,b.f,"fn"),imports);
  const scan=byteScan(binding(scope,a.f,"fn"),imports);
  // The only consumer of type_name removes everything through the
  // last colon. For unit structs the remaining name is the local name.
  if(!scan.stripsModule)throw SyntaxError("the type name requires a qualified path");
  const text="str<'static'>";
  const code=new Map([[first.name,`${first.name}(): ${text} { return ${a.f}(std.any.type_name<this>(this)); }`],
    [next.name,`${next.name}(): ${text} { return ${b.f}(this.${first.name}()); }`]]);
  return {code,first:first.name,short:a.f,parts:[table.storage,table,scan]};
}

// Read-only lints share the upstream name helper with mutable passes.
// A distinct context and body parameter permit more precise borrowed views.
function lintContract(pass:RecordBinding,short:string){
  const s=pass.owner,b=s.find(["MirLint"]);
  if(!b||b.owner!==s||pass.name!=="MirPass"||b.kind!=="trait")return;
  const d=decl(b),m=shape(d.row.slice(d.start),`
    trait @trait<'@l>{
      fn @name(&self)->&'static str{const{@short(std::any::type_name::<Self>())}}
      fn @run(&self,@cx:TyCtxt<'@l>,@body:&Body<'@l>);
    }
  `,{trait:b.name,short});
  if(!m)return;
  return {source:d.row.join(" "),ts:`export abstract class ${b.name}<TyCtxt, Body> {
    ${m.name}(): str<'static'> { return ${m.short}(std.any.type_name<this>(this)); }
    abstract ${m.run}(${m.cx}: TyCtxt, ${m.body}: Body): void;
}`};
}

function contract(ctx:RecordIndex,impl:UnitImpl,imports:ProjectionImports){
  const {trait}=impl,scope=trait.owner,d=decl(trait),{params,end}=formals(trait);
  if(!metadata(d.attrs)||params.length!==1||params[0][0]!=="'"||params[0].length!==2)
    throw SyntaxError("expected a lifetime on the visitor trait");
  const methods:Method[]=[];
  for(const item of members(d.row,end)){
    const m=method(item);
    if(!m||item.vis||methods.some(n=>n.name===m.name)||m.name==="type_name"||m.name==="constructor")
      throw SyntaxError("invalid visitor trait item");
    methods.push(m);
  }
  const check=methods.find(m=>m.name===impl.check.name),run=methods.find(m=>m.name===impl.run.name);
  if(!check||!run||shared(check,1,false).result.length!==1||shared(run,2,false).result.length)
    throw SyntaxError("incorrect visitor signature");
  const titles=names(scope,methods.filter(fn=>fn.result.at(-1)==="str"),imports);
  const policy=binding(scope,check.result[0],"enum"),context=resolve(scope,check.params[0].type,new Map());
  if(policy.owner!==scope||context.binding?.owner!==scope)throw SyntaxError("expected local policy and context");
  const info=conditionalEnum(policy,imports),factory=contextFactory(ctx,context.binding,imports);
  const vars=bind(params,[ty(impl.life)]),[tcx,data]=run.params;
  if(!equal(factory.context.type,context)||!equal(resolve(scope,tcx.type,vars),impl.receiver)||
      !equal(resolve(scope,data.type,vars),impl.data)||impl.receiver.binding?.owner!==factory.receiver.binding?.owner||
      impl.receiver.name!==factory.receiver.name)throw SyntaxError("visitor parameters disagree with the provider");
  const life=region(params[0]),body=imports.path([impl.data.name],impl.data.binding!,{spec:moduleSpec(impl.data.binding!.owner)});
  const checkName=typeName(check.params[0].name);
  const lint=lintContract(trait,titles.short);
  const entries=titles.code;
  entries.set(check.name,`abstract ${check.name}<$sess>(${checkName}: ${context.name}<$sess>): ${info.name};`);
  entries.set(run.name,`abstract ${run.name}(${typeName(tcx.name)}: ${impl.receiver.name}<${life}>, ${typeName(data.name)}: B): void;`);
  for(const fn of methods){
    if(entries.has(fn.name))continue;
    if(shared(fn,0).result.join("")!=="bool"||fn.body!.length!==1||!scope.primitive("bool"))
      throw SyntaxError("unsupported visitor default "+fn.name);
    entries.set(fn.name,fn.name+"(): bool { return "+boolean(fn.body![0])+"; }");
  }
  // Rust has one Body type. Each client here exposes only the operations
  // actually consumed by that pass (immutable visitor, mutable view, patch).
  const head=`export abstract class ${typeName(trait.name)}<${life}, B=${body}<${life}>> {`;
  const lines=[...methods.map(m=>entries.get(m.name)!)];
  const projection={source:d.row.join(" "),ts:head+"\n"+lines.map(indent).join("\n")+"\n}"};
  const select=selector(trait,info,factory.context,check.name,titles.first,imports);
  return {info,factory,select,parts:[...titles.parts,info,projection,...lint?[lint]:[],factory,select]};
}

// A policy comparison and a match on a session field must resolve to the
// same option, even when the session is reached through Deref in one site.
export function matchedOption(scope:RecordScope,impl:UnitImpl,read:EnumRead,field:string){
  const fn=impl.run,tokens=fn.body!,root=fn.params[0].name;
  if(tokens[0]!=="match"||tokens[1]!==root)throw SyntaxError("missing input match");
  const path:Row=[];
  let i=2,t=impl.receiver;
  while(tokens[i]==="."){
    const key=typeName(tokens[i+1]);
    t=fieldAt(t,key,scope);
    path.push(key);
    i+=2;
  }
  if(tokens[i]!=="{"||path[0]!==field||path.slice(1).join(".")!==read.keys.join(".")||!t.binding||
     t.binding.owner.id+"::"+t.binding.name!==read.path.join("::"))
    throw SyntaxError("mismatched policy and input selector");
  return {path:[typeName(root),...path],binding:t.binding};
}

// Discover the inputs in the defining crate, including modules declared
// by macros. Never let the first translated child determine a shared API.
function extraReads(impl:UnitImpl,model:ReturnType<typeof contract>,eligible:(scope:RecordScope,item:UnitImpl)=>void){
  const reads:BooleanRead[]=[];
  for(const scope of impl.trait.via.children()){
    for(const d of scope.source().implementations){
      if(!d.row.includes(impl.trait.name)||!d.row.includes(impl.check.name))continue;
      try{
        const other=unitImpl(scope,d);
        if(other.trait.owner!==impl.trait.owner||other.trait.name!==impl.trait.name||
           other.check.name!==impl.check.name||other.run.name!==impl.run.name||
           other.data.binding?.owner!==impl.data.binding?.owner||other.data.name!==impl.data.name||
           other.receiver.binding?.owner!==impl.receiver.binding?.owner||other.receiver.name!==impl.receiver.name)continue;
        const c=condition(scope,other.check,model.info,model.factory.context);
        if(c.reads.length===1&&c.reads[0].kind==="enum")matchedOption(scope,other,c.reads[0],model.factory.external.field);
        else eligible(scope,other);
        reads.push(...c.reads);
      }catch(e){
        // Other implementations may use arbitrary predicates. Only
        // explicitly checked projections contribute to the contract.
        if(!(e instanceof SyntaxError))throw e;
      }
    }
  }
  return reads;
}

function declarations(ctx:RecordIndex,factory:Factory,path:Row,reads:BooleanRead[]){
  const {session,sessionSpec,get,inputs}=factory.external;
  const fields=new Map<string,string>(),methods=new Set<string>();
  for(const read of reads){
    if(read.kind==="method")methods.add(read.key);
    else if(read.keys.length===path.length&&read.keys.slice(0,-1).join(".")===path.slice(0,-1).join("."))
      fields.set(read.keys.at(-1)!,read.kind==="enum"?
        'import("'+ctx.typeImport(ctx.scope,read.path)+'").'+read.name:"boolean");
    else throw SyntaxError("unsupported input path "+read.keys.join("."));
  }
  fields.set(path.at(-1)!,`import("${flowSpecifier}").Vec<[string, boolean]>`);
  let structure=[...fields].sort().map(([name,t])=>"readonly "+name+": "+t+";").join("\n");
  for(const key of path.slice(0,-1).reverse())structure="readonly "+key+": {\n"+indent(structure)+"\n};";
  const ops=[get+"(): number;",...[...methods].sort().map(name=>name+"(): boolean;")];
  return `export type ${session} = import("${sessionSpec}").${session} & {
${indent(structure)}
${indent(ops.join("\n"))}
};

${inputs}
`;
}

export function flowTrait(ctx:RecordIndex,impl:UnitImpl,eligible:(scope:RecordScope,item:UnitImpl)=>void){
  const {owner:scope,via:root}=impl.trait,imports=new ProjectionImports(ctx,scope);
  const model=contract(ctx,impl,imports),{select,factory,info,parts}=model;
  const policy=condition(ctx.scope,impl.check,info,factory.context);
  const reads=extraReads(impl,model,eligible);
  if(policy.reads.some(r=>!reads.some(other=>JSON.stringify(other)===JSON.stringify(r))))
    throw SyntaxError("predicate is missing from the shared input contract");
  const spec=ctx.inputs(scope,declarations(ctx,factory,select.path,reads));
  imports.path([impl.receiver.name],impl.receiver.binding!,{spec});
  imports.path([factory.external.session],factory.context.base.binding,{spec});
  const {lines,code}=imports.render();
  const source=[...lines,...parts.map(p=>p.source)].join("\n");
  const ts=[code.join("\n"),...parts.map(p=>p.ts)].join("\n\n")+"\n";
  const portions=[{...factory.level,scope:factory.level.b.owner},{scope:root,source,ts,directory:true}];
  return {policy:policy.text,reads:policy.reads,field:factory.external.field,inputs:spec,info,portions};
}
