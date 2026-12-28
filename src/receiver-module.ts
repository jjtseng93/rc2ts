import {id} from "./receiver-inputs";
import {shape} from "./record-repetitions";
import {optionalChain} from "./receiver-chain";
import {localUnit} from "./receiver-local";
// Generic trait implementations on records. Keep the class, factory,
// helper functions, receiver calls and branch order of the source.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parametersAt,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {typeName,memberName} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordIndex} from "./record-index";
import {itemEnd,tsName} from "./rust";
import {readDirective,visibility,type Directives} from "./use";
import {contextAccessors} from "./payload-context";
import {ReceiverState} from "./receiver-state";
import {Calls,type FunctionPlan} from "./receiver-calls";
import {ReceiverGraph,argumentsText,boolBody,contract,genericText,signature} from "./receiver-contract";
import {bind,constraints,equal,satisfies,members,method,region,resolve,subst,ty,types,wherePredicates,type Method,type Type} from "./receiver-types";

type Located={d:Declaration;docs:Map<number,Row>};
type Pair={unit:Located;impl:Located};

const debugSpan=(a:Row)=>shape(a,'tracing::instrument(skip(@skipped), level = "debug")');
function parse(input:Row){
  const directives:Directives={uses:[],modules:[]},fns:(Located&{after:boolean})[]=[],header:Row=[];
  const pairs:Pair[]=[],enums:Located[]=[];
  let unit:Located|undefined,impl:Located|undefined,inherent:Located|undefined;
  const tokens:Row=[],comments=new Map<number,Row>();
  for(const t of input){
    if(t.startsWith("//"))comments.set(tokens.length,[...comments.get(tokens.length)??[],t]);
    else tokens.push(t);
  }
  for(let i=0;i<tokens.length;){
    const attrs=attributes(tokens,i),k=visibility(tokens,attrs.end).end;
    if(!attrs.attrs.every(a=>metadataAttribute(a)||tokens[k]==="fn"&&debugSpan(a)||tokens[k]==="enum"&&a[0]==="derive"))return;
    const end=itemEnd(tokens,k);
    if(end<=k)return;
    const d=declaration(tokens.slice(i,end)),docs=new Map<number,Row>();
    for(const [at,values] of comments)if(i<=at&&at<end)docs.set(at-i,values);
    if(attrs.attrs.length)docs.set(0,[...docs.get(0)??[],...attrs.attrs.map(a=>attributeComment(["#","[",...a,"]"]))]);
    if(tokens[k]==="use"&&i===k&&!fns.length&&!unit&&!impl){
      if(readDirective(tokens,i,directives)!==end)return;
      for(const values of docs.values())header.push(...values);
    }else if(tokens[k]==="enum"&&!unit&&!impl&&!fns.length)enums.push({d,docs});
    else if(tokens[k]==="fn"||tokens[k]==="const"&&tokens[k+2]===":")fns.push({d,docs,after:!!impl});
    else if(tokens[k]==="struct"&&[";","{"].includes(tokens[k+2])){
      if(unit){
        if(!impl||inherent||fns.some(f=>f.after))return;
        pairs.push({unit,impl});
        impl=undefined;
      }
      unit={d,docs};
    }
    else if(unit&&!impl&&tokens[k]==="impl"&&tokens[k+1]==="<")impl={d,docs};
    else if(unit&&!impl&&!inherent&&tokens[k]==="impl"&&tokens[k+1]===unit.d.row[unit.d.start+1]&&
      tokens[k+2]==="{"&&!d.vis)inherent={d,docs};
    else return;
    i=end;
  }
  if(!unit||!impl||pairs.length&&inherent||!directives.uses.length||directives.uses.some(v=>v.glob&&(v.path.length!==1||!enums.some(({d})=>d.row[d.start+1]===v.path[0]))||v.vis||v.extern||v.selfImport))return;
  if(tokens.includes("BigInt"))throw SyntaxError("shadowed BigInt binding");
  return {enums,pairs:[...pairs,{unit,impl}],inherent,fns,header,footer:comments.get(tokens.length)??[],uses:directives.uses};
}
type Module=NonNullable<ReturnType<typeof parse>>;

function located(docs:Map<number,Row>,offset:number,fn:Method){
  const before:Row=[],inside=new Map<number,Row>(),end=offset+fn.decl.row.length,start=end-fn.body!.length-1;
  for(const [k,lines] of docs){
    if(k<offset||k>=end)continue;
    if(k<start)before.push(...lines);
    else inside.set(k-start,lines);
  }
  return {before,inside};
}

function implementation(p:Pair,ctx:RecordIndex){
  const {scope}=ctx,{row,start}=p.impl.d,name=typeName(p.unit.d.row[p.unit.d.start+1]);
  const g=parametersAt(row,start+1),vars=bind(g.params),names=g.params.map(region);
  const trait=parametersAt(row,g.end+1);
  if(row[g.end+1]!=="<"||row[trait.end]!=="for"||row[trait.end+1]!==name||p.impl.d.vis||
      g.params.some(r=>r[0]!=="'"&&r.length!==1)||trait.params.map(region).join(" ")!==names.join(" "))
    throw SyntaxError("expected a generic unit implementation");
  const base=resolve(scope,row.slice(g.end,trait.end),vars);
  if(!base.binding||base.args.some((t,i)=>!equal(t,vars.get(names[i])!)))throw SyntaxError("unexpected impl arguments");
  const api=contract(base.binding),bounds=wherePredicates(row,trait.end+2);
  const implBounds=constraints(scope,bounds.rows,vars,true);
  // The names on the implementation need not match those on the trait.
  // Match the resolved arguments, including their lifetime slots.
  const declared=bind(api.params,base.args);
  if([...api.bounds].some(([key,t])=>{
      const target=implBounds.get(declared.get(key)!.name);
      return !target||!satisfies(target,t,declared);
    }))
    throw SyntaxError("trait and implementation bounds differ");
  return {...p,name,row,g,vars,names,base,api,bounds,implBounds,declared};
}

function translate(p:Module,ctx:RecordIndex,checked:boolean){
  const {scope}=ctx,impls=p.pairs.map(pair=>implementation(pair,ctx));
  const {api,implBounds}=impls[0],classes=new Set(impls.map(v=>v.name));
  if(classes.size!==impls.length||impls.some(v=>v.api.b.owner!==api.b.owner||v.api.b.name!==api.b.name))
    throw SyntaxError("unexpected receiver implementations");
  const graph=new ReceiverGraph(ctx,api),functions=new Map<string,FunctionPlan>();
  const local=p.enums.flatMap(({d,docs})=>[...[...docs.values()].flat(),...localUnit(graph,d),""]);
  for(const u of p.uses.filter(u=>u.glob)){
    const b=scope.find(u.path),name=u.path[0];
    if(!b||b.owner!==scope||b.name!==name)throw SyntaxError("expected a local enum glob");
    const tags=graph.factories.enums.tables.get(id(b));
    if(tags?.mode!=="unit")throw SyntaxError("expected unit variants");
    for(const key of tags.cases.keys()){
      const tag=scope.variant([key]);
      if(!tag||tag.owner!==scope||tag.name!==name||tag.variant!==key||graph.localVariants.has(key)||
         memberName(key)!==key||scope.find([key]))throw SyntaxError("shadowed enum glob "+key);
      graph.localVariants.set(key,b);
    }
    local.push("const { "+[...tags.cases.keys()].join(", ")+" } = "+name+";","");
  }
  const state=new ReceiverState(graph,impls[0].unit.d,new Set(api.methods.keys()),checked);
  graph.accessors=contextAccessors(graph,implBounds);
  const text=(t:Type)=>state.type(t);
  const fns=p.fns.map(entry=>{
    if(entry.d.row[entry.d.start]==="const"){
      const constant=state.constant(entry.d);
      return {entry,constant};
    }
    let fn=method(entry.d,false,true);
    if(fn?.generics.some(t=>t[1]===":")){
      const predicates=fn.generics.filter(t=>t[1]===":");
      fn={...fn,generics:fn.generics.map(t=>t[1]===":"?[t[0]]:t),predicates:[...predicates,...fn.predicates]};
    }
    if(!fn||fn.receiver||!fn.body||fn.generics.some(r=>r[0]!=="'"&&r.length!==1)||
       functions.has(fn.name)||classes.has(fn.name))throw SyntaxError("unsupported receiver helper");
    const vars=bind(fn.generics),bounds=constraints(scope,fn.predicates,vars,true);
    const signatureFn={...fn,decl:{...fn.decl,attrs:fn.decl.attrs.filter(a=>!debugSpan(a))}};
    const plan={...signature(scope,signatureFn,vars),fn,vars,bounds};
    if(plan.result.borrow||!["()","bool","Option"].includes(plan.result.name)&&fn.body[0]!=="match"&&plan.result.binding?.kind!=="struct")
      throw SyntaxError("unsupported receiver return type "+plan.result.name);
    functions.set(fn.name,plan);
    return {entry,plan};
  });

  if([...classes].some(name=>state.constants.has(name))||["Mut","MutU32","MutU64"].some(k=>
     state.constants.has(k)||functions.has(k)||classes.has(k)))
    throw SyntaxError("conflicting receiver identifier");
  // A private inherent impl has its own namespace. It can coexist with a
  // free function with the same spelling, and Self:: stays explicit.
  const associated:{plan:FunctionPlan;before:Row;inside:Map<number,Row>}[]=[];
  let end=0;
  if(p.inherent){
    const {d,docs}=p.inherent;
    end=d.start+3;
    for(const item of members(d.row,d.start+2)){
      const fn=method(item);
      if(!fn?.body||item.vis||fn.receiver&&fn.receiver!=="shared"||fn.generics.some(r=>r[0]!=="'"&&r.length!==1)||
         functions.has("Self::"+fn.name)||api.methods.has(fn.name))throw SyntaxError("unsupported associated helper");
      const vars=bind(fn.generics),bounds=constraints(scope,fn.predicates,vars,true);
      const plan={...signature(scope,fn,vars),vars,bounds,associated:true};
      if(fn.receiver?plan.result.name!=="bool"||fn.generics.length||state.fields.has(fn.name):plan.result.name!=="()")throw SyntaxError("expected an associated statement helper");
      functions.set("Self::"+fn.name,plan);
      associated.push({plan,...located(docs,end,fn)});
      end+=item.row.length;
    }
    if(!associated.length)throw SyntaxError("empty inherent impl");
  }

  const body=(plan:FunctionPlan,docs:Map<number,Row>,receiver=state)=>{
    const {fn}=plan;
    if(plan.result.name==="bool"&&fn.body!.length===1){
      if(docs.size)throw SyntaxError("unsupported comments in returned expression");
      return boolBody(fn);
    }
    const calls=new Calls(graph,plan,functions);
    calls.state=receiver;
    return optionalChain(calls,fn.body!,docs)??calls.block(fn.body!,docs);
  };
  // Resolve every helper first, including forward references. Emit a
  // free function on the same side of the implementation as in Rust.
  const lines:Row=local,after:Row=[];
  for(const {entry,plan,constant} of fns){
    if(!plan){
      (entry.after?after:lines).push(...[...entry.docs.values()].flat(),constant!,"");
      continue;
    }
    if(state.constants.has(plan.fn.name)||plan.fn.params.some(p=>state.constants.has(p.name)))
      throw SyntaxError("ambiguous receiver name");
    const {fn}=plan,{before,inside}=located(entry.docs,0,fn);
    const generics=genericText(fn.generics,plan.bounds,text,graph.selfTypes);
    const head=(entry.d.vis?"export ":"")+"function "+typeName(fn.name)+generics;
    const result=plan.result.name==="()"?"":": "+text(plan.result);
    let rendered=body(plan,inside);
    const spans=entry.d.attrs.map(debugSpan).filter(a=>a!==undefined);
    if(spans.length){
      const h=scope.macro(["tracing","instrument"]),names=fn.params.map(p=>p.name);
      const omitted=spans[0].skipped;
      if(spans.length!==1||h?.owner.id!=="tracing_attributes"||h.owner.local||h.name!=="instrument"||
        !names.includes(omitted)||names.includes("_")||names.includes("span")||names.includes("end")||fn.body!.includes("end")||
        functions.has("span")||state.constants.has("span")||scope.find(["span"]))throw SyntaxError("invalid tracing span");
      const fields=names.filter(f=>f!==omitted);
      graph.caller.compat.add("span");
      rendered="{\n    const end = span("+JSON.stringify(fn.name)+", { "+fields.join(", ")+" });\n    try "+
        rendered.replaceAll("\n","\n    ")+" finally { end(); }\n}";
    }
    (entry.after?after:lines).push(...before,head+"("+argumentsText(plan,text)+")"+result+" "+rendered,"");
  }

  for(const [i,item] of impls.entries()){
    const receiver=i?new ReceiverState(graph,item.unit.d,new Set(api.methods.keys()),checked):state;
    if(i){
      lines.push("");
      for(const [k,v] of state.constants)receiver.constants.set(k,v);
    }
    for(const values of item.unit.docs.values())lines.push(...values);
    if(p.inherent&&associated.some(v=>!v.plan.fn.receiver)){
      for(const [k,values] of p.inherent.docs)if(k<p.inherent.d.start+3)lines.push(...values);
      lines.push("const Self = {");
      for(const {plan,before,inside} of associated){
        if(plan.fn.receiver)continue;
        const head=memberName(plan.fn.name)+genericText(plan.fn.generics,plan.bounds,text,graph.selfTypes);
        lines.push(...before.map(indent),indent(head+"("+argumentsText(plan,text)+") "+body(plan,inside)+","));
      }
      lines.push(...(p.inherent.docs.get(end)??[]).map(indent),"};","");
    }
    const {name,row,g,vars,names,base,bounds,implBounds,declared,unit,impl}=item;
    const implemented=text(base),methods=new Set<string>();
    const generics=genericText(g.params,implBounds,text,graph.selfTypes);
    for(const [k,values] of impl.docs)if(k<=bounds.end)lines.push(...values);
    lines.push((unit.d.vis?"export ":"")+"class "+name+generics+" extends "+implemented+" {");
    const ctor=receiver.constructorText();
    if(ctor)lines.push(indent(ctor),"");
    for(const {plan,before,inside} of associated)if(plan.fn.receiver){
      const method="private "+memberName(plan.fn.name)+"("+argumentsText(plan,text)+"): "+text(plan.result);
      lines.push(...before.map(indent),indent(method+" "+body(plan,inside)),"");
    }
    let offset=bounds.end+1;
    const local=new Map(vars);
    local.set("Self",ty("Self"));
    for(const item of members(row,bounds.end)){
      const fn=method(item),parent=fn&&api.methods.get(fn.name);
      if(!fn?.body||item.vis||!parent||methods.has(fn.name)||fn.generics.length||fn.predicates.length||
         fn.receiver!==parent.fn.receiver||fn.name==="constructor"||fn.name==="prototype")
        throw SyntaxError("unexpected trait method");
      const current=signature(scope,fn,local);
      if(current.params.length!==parent.params.length||!equal(subst(parent.result,declared),current.result)||
         parent.params.some((t,i)=>!equal(subst(t,declared),current.params[i])))throw SyntaxError("wrong method signature "+fn.name);
      if(fn.params.some(p=>receiver.constants.has(p.name)))throw SyntaxError("ambiguous method parameter");
      const plan={...current,vars,bounds:implBounds};
      const {before,inside}=located(impl.docs,offset,fn);
      offset+=item.row.length;
      const key=memberName(fn.name);
      const args=argumentsText(plan,text);
      if(fn.receiver){
        const result=plan.result.name==="()"?"":": "+text(plan.result);
        lines.push(...before.map(indent),indent(key+"("+args+")"+result+" "+body(plan,inside,receiver)),"");
      }else{
        if(inside.size&&fn.body[0]!=="let"||fn.params.some(p=>tsName(p.name)===name||receiver.constants.has(p.name)))
          throw SyntaxError("expected unit constructor");
        const init:Row=[];
        let source=fn.body,caller:Calls|undefined;
        if(source[0]==="let"){
          const split=source.lastIndexOf(";")+1;
          if(!split||![name,"Self"].includes(source[split])||source[split+1]!=="{")
            throw SyntaxError("expected a final receiver constructor");
          caller=new Calls(graph,plan,functions);
          caller.state=receiver;
          if([...inside.keys()].some(i=>i>=split))throw SyntaxError("unplaced constructor comment");
          const block=caller.block(source.slice(0,split),inside,0,false,true);
          init.push(block.slice(2,-2));
          source=["Self",...source.slice(split+1)];
        }
        init.push("    return new "+name+types(names)+"("+receiver.initializer(plan,source,caller)+");");
        lines.push(...before.map(indent),indent("static "+key+generics+"("+args+") {\n"+init.join("\n")+"\n}"),"");
      }
      methods.add(fn.name);
    }
    if(lines.at(-1)==="")lines.pop();
    for(const [key,sig] of api.methods)if(!sig.fn.body&&!methods.has(key))throw SyntaxError("missing trait method "+key);
    lines.push(...(impl.docs.get(offset)??[]).map(indent),"}");
  }
  if(after.length)lines.push("",...after.slice(0,-1));
  const stdIterator=graph.caller.compat.has("iter");
  if(stdIterator){
    const uses=p.uses.filter(u=>u.local==="iter");
    if(uses.length!==1||uses[0].path.join("::")!=="std::iter"||scope.find(["std"]))throw SyntaxError("unverified standard iterator");
  }
  const order=p.uses.filter(u=>!u.glob&&(!stdIterator||u.local!=="iter")).map(u=>{
    const b=scope.find(u.path),found=graph.caller.imports.get(u.local)?.binding??graph.caller.nativeUses.get(u.local);
    if(!found||b?.owner!==found.owner||b.name!==found.name)throw SyntaxError("unmatched import "+u.local);
    return u.local;
  });
  // A verified qualified path need not have a separate Rust use item.
  const declared=new Set(order);
  for(const name of graph.caller.qualified)declared.add(name);
  if(new Set(order).size!==order.length||graph.caller.imports.size+graph.caller.nativeUses.size!==declared.size)
    throw SyntaxError("incomplete receiver imports");
  const ts=[...p.header,...graph.caller.header(order),"",...lines,...p.footer].join("\n")+"\n";
  graph.publish();
  return ts;
}

export function receiverModule(tokens:Row,index:()=>RecordIndex,checked=true){
  if(!tokens.includes("struct")||!tokens.includes("impl")||!tokens.includes("for")||
     !tokens.includes("where")||!tokens.includes("self"))return;
  const p=parse(tokens);
  if(p)return translate(p,index(),checked);
}
