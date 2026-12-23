import {setHeader} from "./payload-set-calls";
import type {Row} from "./item-syntax";
import {recordItems,RecordFunctions,signature,type FunctionItem} from "./record-functions";
import {definition,projections,renderImports,type Projection} from "./record-projection";
import {ref,RecordSchema,type Definition,type Ref} from "./record-schema";
import type {RecordIndex,RecordScope,RecordBinding} from "./record-index";
import {stringToken,type Expression} from "./record-code";
import {memberName} from "./record-fields";
import {factory} from "./record-factories";
import {checkSimilarity,similarity} from "./similarity";
import {tsName} from "./rust";
import type {Use} from "./use";
import {updateFactory,type RecordDirectory} from "./record-directory";
import {siblingDispatch} from "./record-dispatch";

type Family={
  schema:RecordSchema;groups:Map<RecordScope,Projection>;full:Map<RecordScope,string>;
  methods:Map<Definition,Map<string,FunctionItem>>;
};
const families=new WeakMap<RecordScope,Map<string,Family>>();

// Project only a connected family of record types. Register dependencies on
// each use, even when the expensive parsing and similarity check are cached.
export function recordFamily(ctx:RecordIndex,b:RecordBinding){
  let cache=families.get(b.owner);
  if(!cache)families.set(b.owner,cache=new Map());
  let result=cache.get(b.name);
  if(!result){
    const schema=new RecordSchema(),root=schema.connect(b);
    const full=new Map<RecordScope,string>(),methods:Family["methods"]=new Map();
    for(const [scope,defs] of schema.modules){
      if(scope===b.owner)continue;
      // A completed flag provider is the canonical class for all users.
      // A projected numeric mask remains valid when no provider exists.
      const def=defs.size===1?[...defs.values()][0]:undefined,header=def&&setHeader(def);
      if(def&&header&&ctx.recordExport?.(scope,def.name,header)){
        def.flagClass=true;
        full.set(scope,scope.id.replaceAll("::","/"));
        continue;
      }
      if(![...defs.values()].every(d=>d.alias?.name==="BTreeMap"))continue;
      const ts=ctx.load(scope);
      if(ts&&[...defs.keys()].every(name=>ts.includes("export type "+name+" = ")&&ts.includes("export const "+name+" = BTreeMap;")))
        full.set(scope,scope.id.replaceAll("::","/"));
    }
    const groups=projections(schema,root,ctx.env,full,methods);
    schema.sealed=true;
    for(const p of groups.values())checkSimilarity(p.spec,p.source,p.ts);
    result={schema,groups,full,methods};
    for(const [name,d] of schema.modules.get(b.owner)!)if(d.fields)cache.set(name,result);
  }
  for(const scope of result.full.keys())if(!ctx.load(scope))throw SyntaxError("missing record provider "+scope.id);
  for(const {directory} of result.groups.values())if(directory){
    for(const {members} of directory.branches.values())for(const member of members.values()){
      if(member.scope===ctx.scope)continue;
      const body=ctx.load(member.scope);
      // During a tree build an empty string denotes a live cycle. The
      // dependency walker checks both ends before publishing either file.
      if(body===undefined||body&&!body.includes("export function "+tsName(member.fn)+"("))
        throw SyntaxError("missing namespace provider "+member.scope.id);
    }
  }
  return result;
}

class Client extends RecordFunctions{
  private links=new Map<RecordScope,string>();
  private direct=new Set<RecordScope>();
  private references=new Set<string>();
  private projected=new Map<RecordScope,{group:Projection;fn:FunctionItem}>();
  private readonly directory?:RecordDirectory;
  private readonly classAccess:boolean;
  private readonly bound=new Set<string>();
  dispatch?:NonNullable<ReturnType<typeof siblingDispatch>>;
  constructor(readonly ctx:RecordIndex,readonly family:Family,readonly uses:Use[],tokens:Row,
      readonly literalNone=false){
    super(family.schema.fork(),ctx.scope,ctx.env);
    this.methods=family.methods;
    this.directory=[...family.groups.values()].find(g=>g.directory)?.directory;
    const d=this.directory;
    // A Rust module and a local value can share the same name. In JS
    // the let binding is already in scope inside its own initializer.
    for(const [i,token] of tokens.entries()){
      if(token==="let")this.bound.add(tokens[i+(tokens[i+1]==="mut"?2:1)]);
      if(tokens[i+1]===":"||tokens[i-1]==="fn"||tokens[i-1]==="const")this.bound.add(token);
    }
    this.classAccess=!!d&&tokens.some((name,i)=>tokens[i+1]==="::"&&tokens[i+3]==="("&&
      family.methods.get(d.record)?.has(tokens[i+2])&&this.schema.find(this.scope,[name])?.owner===d.owner&&
      this.schema.find(this.scope,[name])?.name===d.record.name);
  }
  builder(def:Definition,local:string){
    if(this.directory?.record===def&&!this.classAccess)return this.name(def,true,local);
    return super.builder(def,local);
  }
  noneValue(){
    return this.literalNone?"null":super.noneValue();
  }
  emitFunction(fn:FunctionItem){
    const d=this.directory,body=fn.body;
    const init=d&&!this.classAccess&&!fn.params.length&&fn.result.def===d.record&&body[0]===fn.result.name
      ?updateFactory(body,d.record):undefined;
    const arrow=!!init&&d?.branches.get(init.branch)?.members.get(init.leaf)?.fn===init.fn;
    return this.emit(fn,false,false,arrow);
  }
  name(def:Definition,value=true,local=def.name){
    const namespace=this.links.get(def.owner);
    if(namespace)return namespace+"."+def.name;
    return super.name(def,value,local);
  }
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    const b=call&&(path.length>1||!this.locals.has(path[0]))?this.schema.find(this.scope,path):undefined;
    if(!b||b.kind!=="fn"||b.owner===this.scope||!b.owner.local)return super.invoke(path,args,call,expected);
    const helper=this.schema.procedures.get(b.owner)?.get(b.name);
    if(helper&&!helper.params.some(p=>p.iterator)&&this.scope.accessible(b.owner,helper.vis)){
      const local=tsName(path.at(-1)!);
      if(path.length>1)this.references.add(path[0]);
      return this.call(helper,this.use(tsName(b.name),true,b.owner,local),args);
    }
    const decl=b.owner.source().items.get(b.name);
    if(!decl||!this.scope.accessible(b.owner,decl.vis))throw SyntaxError("inaccessible function "+b.name);
    const translated=this.ctx.load(b.owner);
    if(translated===undefined&&path.length===1){
      const provider=this.projected.get(b.owner)??factory(this.schema,b,decl,this.env,scope=>{
        const spec=this.family.full.get(scope)??this.family.groups.get(scope)?.spec;
        if(!spec)throw SyntaxError("missing factory dependency "+scope.id);
        return spec;
      },this.directory?.record);
      if(provider?.fn.name===b.name){
        this.projected.set(b.owner,provider);
        return this.call(provider.fn,this.use(tsName(b.name),true,b.owner,tsName(path[0])),args);
      }
    }
    if(!translated?.includes("export function "+tsName(b.name)+"(")&&
       !translated?.includes("export const "+tsName(b.name)+" = (): "))
      throw SyntaxError("untranslated function "+b.owner.id+"::"+b.name);
    for(const [name,item] of b.owner.source().items){
      if(item.row[item.start]==="enum"&&translated.includes("export enum "+name+" {")&&
          this.scope.accessible(b.owner,item.vis))this.schema.unitEnum(b.owner,name);
    }
    const fn=signature(this.schema,b.owner,decl.row,decl.start,decl.vis);
    const dispatch=!args.length&&path.length===3?siblingDispatch(this.ctx,path,b.owner,fn.name):undefined;
    if(dispatch&&(!this.dispatch||this.dispatch.local===dispatch.local)&&
        !this.bound.has(dispatch.local)&&!this.functions.has(dispatch.local)&&!this.locals.has(dispatch.local)){
      this.references.add(path[0]);
      this.dispatch=dispatch;
      return this.call(fn,dispatch.local+"["+JSON.stringify(dispatch.entry.label)+"]."+tsName(fn.name),args);
    }
    const dir=this.directory;
    const member=path.length===3&&dir?.branches.get(path[0])?.members.get(path[1]);
    if(dir&&member&&member.scope===b.owner&&member.fn===b.name&&
        this.uses.some(u=>u.local===path[0]&&u.path.at(-1)===path[0])){
      this.references.add(path[0]);
      const prefix=this.use(path[0],true,dir.owner,path[0]+(this.bound.has(path[0])?"$":""));
      return this.call(fn,prefix+"."+path[1]+"."+tsName(fn.name),args);
    }
    // Preserve explicit named imports. A sibling accessed directly through
    // super may define a function of exactly the same name as its caller.
    if(path.length===1||path[0]==="super"){
      const id=tsName(fn.name),local=path.length===1?tsName(path[0]):"super_"+id;
      const prior=this.imports.get(local);
      if(!this.functions.has(local)&&!this.locals.has(local)&&(!prior||prior.scope===b.owner&&prior.id===id)){
        this.direct.add(b.owner);
        return this.call(fn,this.use(id,true,b.owner,local),args);
      }
      if(path.length===1)throw SyntaxError("conflicting function import "+local);
    }
    const name=tsName(path.at(-2)!);
    if([...this.links].some(([s,n])=>n===name&&s!==b.owner)||this.functions.has(name)||this.locals.has(name))
      throw SyntaxError("module binding collision "+name);
    this.links.set(b.owner,name);
    this.references.add(path[0]);
    return this.call(fn,name+"."+tsName(fn.name),args);
  }
  macro(path:Row,input:Row,expected?:Ref):Expression{
    const value=super.macro(path,input,expected);
    this.references.add(path[0]);
    return value;
  }
  importsForModule(){
    const {ctx,family:f}=this;
    for(const u of this.uses){
      if(this.references.has(u.local))continue;
      const target=this.imports.get(u.local);
      const binding=this.schema.find(this.scope,u.path);
      if(!target||!binding||target.id!==binding.name||target.scope&&target.scope!==binding.owner)
        throw SyntaxError("unverified record import "+u.local);
      if(binding.via!==binding.owner&&f.groups.get(binding.via)?.reexports.has(binding.name))
        target.scope=binding.via;
    }
    if(this.directory&&this.classAccess){
      const {owner,record}=this.directory;
      for(const binding of this.imports.values())
        if(binding.scope===owner&&binding.id===record.name)binding.id+="Class";
    }
    const imports=renderImports(this.imports,s=>{
      const group=this.projected.get(s)?.group??f.groups.get(s);
      const spec=this.direct.has(s)?ctx.link(s):f.full.get(s)??group?.spec;
      if(!spec)throw SyntaxError("missing provider "+s.id);
      if(s.id.split("::")[0]===this.scope.id.split("::")[0]){
        const relative=ctx.relative(s,group?.key,!!group?.directory);
        if(relative.length<spec.length)return relative;
      }
      return spec;
    },this.uses.map(u=>u.local));
    const namespaces:string[]=[];
    for(const [scope,name] of this.links){
      if(this.imports.has(name))throw SyntaxError("duplicate module import "+name);
      const relative=ctx.relative(scope);
      const path=scope.id.split("::")[0]===this.scope.id.split("::")[0]&&relative.length<scope.id.length?
        relative:ctx.link(scope);
      namespaces.push("import * as "+name+" from "+JSON.stringify(path)+";");
    }
    if(this.dispatch){
      const {table,local}=this.dispatch;
      if(this.imports.has(local)||[...this.links.values()].includes(local))throw SyntaxError("duplicate module import "+local);
      ctx.provide(ctx.scope,"members",table.ts,table.spec,true);
      namespaces.push("import * as "+local+" from "+JSON.stringify(ctx.relative(ctx.scope,"members",true))+";");
      imports.unshift(...namespaces);
    }else imports.push(...namespaces);
    for(const scope of f.full.keys())ctx.link(scope);
    for(const g of f.groups.values())ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
    for(const {group:g} of this.projected.values())ctx.provide(g.scope,g.key,g.ts);
    return imports;
  }
}

export function recordModule(tokens:Row,index:()=>RecordIndex){
  return renderModule(tokens,index,false);
}

function renderModule(tokens:Row,index:()=>RecordIndex,literalNone:boolean):string|undefined{
  if(!tokens.includes("use")||!tokens.includes("fn")||
      !(tokens.includes("..")||tokens.some((t,i)=>t==="."&&tokens[i+2]==="=")||
        tokens.some((t,i)=>t==="{"&&tokens[i+2]===":")))return;
  const plan=recordItems(tokens);
  if(!plan?.items.length||plan.items.some(item=>!["fn","const","enum"].includes(item.row[item.start])))return;
  const results=plan.items.flatMap(({row,start})=>{
    const arrow=row.indexOf("->",start);
    return row[start]==="fn"&&arrow>=0&&row[arrow+2]==="{"?[row[arrow+1]]:[];
  });
  if(!results.length)return;
  const ctx=index(),scope=ctx.scope;
  const binding=results.reverse().map(name=>scope.find([name])).find(
    b=>b?.kind==="struct"&&b.owner!==scope&&b.owner.local);
  if(!binding)return;
  const f=recordFamily(ctx,binding);
  const code=new Client(ctx,f,plan.uses,tokens,literalNone);
  const enums=new Map<string,string>();
  for(const {row,start,vis,comments} of plan.items)if(row[start]==="enum"){
    const name=row[start+1],def=code.schema.unitEnum(scope,name);
    const source=row.filter(t=>{
      if(!t.startsWith("//"))return true;
      comments.push(t);return false;
    });
    if(enums.has(name)||def.source!==source.join(" "))throw SyntaxError("conflicting enum declaration "+name);
    const ts=definition(code,def).ts;
    enums.set(name,vis&&vis!=="self"?ts:ts.replace(/^export /,""));
  }
  for(const {row,start,vis} of plan.items){
    if(row[start]!=="fn")continue;
    const fn=signature(code.schema,scope,row,start,vis);
    if(code.functions.has(fn.name)||enums.has(fn.name))throw SyntaxError("duplicate function "+fn.name);
    code.functions.set(fn.name,fn);
  }
  const constants=new Map<string,string>();
  for(const {row,start,vis,comments} of plan.items)if(row[start]==="const"){
    const value=row.slice(start,-1).filter(t=>{
      if(!t.startsWith("//"))return true;
      comments.push(t);return false;
    });
    const expose=vis&&vis!=="self";
    if(value.length===11&&value.slice(2,9).join(" ")===": & str = include_str ! ("&&value[10]===")"&&
        scope.prelude("include_str")&&scope.prelude("str")){
      const name=memberName(value[1]),id=tsName(name),path=stringToken(value[9]);
      if(path===undefined||code.constants.has(name)||code.functions.has(name))throw SyntaxError("invalid text constant");
      const spec=ctx.includeText(path);
      code.constants.set(name,{type:ref("str"),code:id});
      constants.set(value[1],"import "+id+" from "+JSON.stringify(spec)+";"+(expose?"\nexport { "+id+" };":""));
    }else constants.set(row[start+1],(expose?"export ":"")+code.constant(value));
  }
  const lines:string[]=[];
  for(const {row,start,comments} of plan.items){
    const name=row[start+1];
    lines.push(...comments,enums.get(name)??constants.get(name)??code.emitFunction(code.functions.get(name)!),"");
  }
  const imports=code.importsForModule();
  const render=(head:string[])=>[...plan.header,...head,"",...lines,...plan.footer].join("\n");
  let ts=render(imports);
  const source=tokens.join("\n");
  if(!code.dispatch&&similarity(source,ts)>=0.6)return ts;
  // Keep all type bindings. Use an implicit type import only if Bun
  // erases it identically, including the complete runtime import graph.
  const named=render(imports.map(line=>line.replace(/^import type \{/,"import {").replaceAll(/([,{] )type /g,"$1")));
  if(named!==ts&&similarity(source,named)>similarity(source,ts)){
    const bun=new Bun.Transpiler({loader:"ts",trimUnusedImports:true});
    if(bun.transformSync(named)===bun.transformSync(ts))ts=named;
  }
  const runtime=[...code.imports.values()].filter(b=>!b.scope);
  // Option<T> uses null for the unit variant. If it is the only runtime
  // dependency, re-emit the resolved expressions using that literal.
  // Never replace a token in source text or remove a call to Some.
  if(!literalNone&&runtime.length===1&&runtime[0].id==="None"){
    const native=renderModule(tokens,()=>ctx,true);
    if(native&&similarity(source,native)>similarity(source,ts))ts=native;
  }
  return ts;
}
