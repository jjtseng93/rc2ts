import {implementationItems,type Entry} from "./associated-impl-syntax";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {lookupContext,type Lookup} from "./lookup-context";
import {members,method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

const lookup="Option<LangItem>",kind="ty::ClosureKind",mapped="Option<"+kind+">";
function types(m:Method){return m.params.map(p=>p.type.join("")).join(",");}
function result(m:Method){return m.result.join("");}
function annotation(type:string){
  if(type==="bool")return "boolean";
  if(type==="TyCtxt<'_>")return "TyCtxt<unknown>";
  return type.replaceAll("::",".").replace("(","[").replace(")","]").replaceAll(",",", ");
}
function header(m:Method){
  const args=m.params.map(({name,type})=>typeName(name)+": "+annotation(type.join("")));
  return typeName(m.name)+"("+args.join(", ")+"): "+annotation(result(m));
}
function parse({d}:Pick<Entry,"d">,impl:boolean){
  const m=method(d);
  need(m&&m.body&&m.receiver===(impl?"value":undefined)&&d.vis==="pub"&&!d.attrs.length&&
    d.row[d.start]==="fn"&&!m.generics.length&&!m.predicates.length,"plain query method");
  const used=new Set(["name","found","self","item","ty","matches","Some","None","LangItem","PanicStrategy","Asyncness"]);
  for(const {name} of m.params){
    need(!used.has(name),"shadowed query binding "+name);
    used.add(name);
  }
  return {...m,body:m.body};
}

type Query=ReturnType<typeof parse>;
function render(m:Query,all:Map<string,Query>,input:Lookup):Row{
  const args=types(m),out=result(m),body=m.body,[a,b]=m.params.map(p=>p.name);
  function call(name:string,returns:string){
    const q=all.get(name);
    need(q&&types(q)==="DefId"&&result(q)===returns,"unverified query "+name);
    return "this."+name+"("+a+")";
  }
  if(args==="LangItem,Span"&&out==="DefId"){
    need(shape(body,`self.lang_items().get(${a}).unwrap_or_else(|| {
      self.dcx().emit_fatal(crate::diagnostics::RequiresLangItem { span,name:${a}.name() });
    })`)&&b==="span","expected missing item diagnostic");
    return [`const found = this.self.lang_items().get(${a});`,
      "if (found !== None) return found;",`const name = LangItem.name(${a});`,
      `return this.self.dcx().emit_fatal({ span, name, message: ${input.message} });`];
  }
  if(args==="DefId,LangItem"&&out==="bool"){
    need(a!=="id"&&b!=="id"&&shape(body,`self.lang_items().get(${b}) == Some(${a})`),"expected DefId equality");
    return [`const id = this.self.lang_items().get(${b});`,
      `return id?.krate === ${a}.krate && id.index === ${a}.index;`];
  }
  if(args==="DefId"&&out===lookup){
    need(shape(body,`self.lang_items().from_def_id(${a})`),"reverse lookup");
    return [`return this.self.lang_items().from_def_id(${a});`];
  }
  if(args==="DefId"&&out===mapped){
    const h=shape(body.slice(0,9),`match self.@get(${a})? {`);
    need(h&&body.at(-1)==="}","expected optional enum lookup");
    const rows=parts(body.slice(9,-1)),seen=new Set<string>();
    need(shape(rows.pop()??[],"_ => None"),"missing wildcard");
    return [`switch (${call(h.get,lookup)}) {`,...rows.map(row=>{
      const v=shape(row,"LangItem::@x => Some(ty::ClosureKind::@y)");
      need(v&&input.variants.has(v.x)&&!seen.has(v.x)&&input.kinds.has(v.y),"unverified enum mapping");
      seen.add(v.x);
      return `    case LangItem.${v.x}: return Some(ty.ClosureKind.${v.y});`;
    }),"    default: return None;","}"];
  }
  if(args==="DefId"&&out==="Option<(Asyncness,ty::ClosureKind)>"){
    const p=shape(body,`if let Some(@local)=self.@first(${a}) {Some((Asyncness::@x,@local))}
      else if let Some(@local)=self.@second(${a}) {Some((Asyncness::@y,@local))}
      else {return None;}`);
    need(p&&typeName(p.local)!==a&&input.modes.has(p.x)&&input.modes.has(p.y),"expected ordered fallback");
    return [`let ${p.local} = ${call(p.first,mapped)};`,
      `if (${p.local} !== None) return Some([Asyncness.${p.x}, ${p.local}]);`,
      `${p.local} = ${call(p.second,mapped)};`,
      `if (${p.local} !== None) return Some([Asyncness.${p.y}, ${p.local}]);`,"return None;"];
  }
  if(args==="DefId"&&out==="bool"){
    const some=shape(body,`self.@get(${a}).is_some()`);
    if(some)return [`return ${call(some.get,mapped)} !== None;`];
    const prefix=shape(body.slice(0,12),`matches!(self.@get(${a}), Some(`);
    need(prefix&&shape(body.slice(-2),"))"),"expected optional or-pattern");
    const tags=parts(body.slice(12,-2),"|").map(row=>{
      const arm=shape(row,"LangItem::@key");
      need(arm&&input.variants.has(arm.key),"unverified item pattern");
      return "LangItem."+arm.key;
    });
    need(tags.length,"empty pattern");
    return [`const item = ${call(prefix.get,lookup)};`,
      `return item !== None && matches(item, ${tags.join(", ")});`];
  }
  if(args===kind&&out==="Option<DefId>"){
    const p=shape(body.slice(0,12),`let @local = self.lang_items(); match ${a} {`);
    need(p&&typeName(p.local)!==a&&body.at(-1)==="}","expected inverse mapping");
    const unseen=new Set(input.kinds);
    const rows=parts(body.slice(12,-1)).map(row=>{
      const arm=shape(row,`ty::ClosureKind::@key => ${p.local}.@get()`);
      need(arm&&unseen.delete(arm.key)&&input.getters.has(arm.get),"unresolved table getter");
      return `    case ty.ClosureKind.${arm.key}: return ${p.local}.${arm.get}();`;
    });
    need(!unseen.size,"incomplete inverse mapping");
    return [`const ${p.local} = this.self.lang_items();`,`switch (${a}) {`,...rows,"}"];
  }
  throw SyntaxError("unsupported query "+m.name);
}

function policy(f:Query,input:Lookup){
  const [tcx,item]=f.params.map(p=>p.name),body=f.body;
  need(types(f)==="TyCtxt<'_>,LangItem"&&result(f)==="bool"&&
    shape(body.slice(0,9),`match ${tcx}.sess.panic_strategy() {`)&&body.at(-1)==="}","unverified strategy match");
  const unseen=new Set(input.panic.names);
  const cases=parts(body.slice(9,-1)).map(row=>{
    const tag=shape(row.slice(0,4),"PanicStrategy::@id =>"),rhs=row.slice(4);
    need(tag&&unseen.delete(tag.id),"unknown panic strategy");
    const compare=shape(rhs,`${item} != LangItem::@except`);
    need(compare?input.variants.has(compare.except):shape(rhs,"true")||shape(rhs,"false"),"unsupported strategy rule");
    return `        case PanicStrategy.${tag.id}: return ${compare?item+" !== LangItem."+compare.except:rhs[0]};`;
  });
  need(!unseen.size,"incomplete strategy match");
  return [`export function ${header(f)} {`,`    switch (${tcx}.self.sess.panic_strategy()) {`,...cases,"    }","}"];
}

export function lookupPlan(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("lang_items")||!tokens.includes("TyCtxt")||!tokens.includes("ClosureKind")||
    !tokens.includes("panic_strategy"))return;
  const plan=implementationItems(tokens,["impl","fn"]);
  if(!plan)return;
  const {items,groups,notes}=plan,[impl,...functions]=items;
  if(impl.kind!=="impl"||functions.some(f=>f.kind!=="fn"))return;
  const row=impl.d.row,open=row.indexOf("{"),h=shape(row.slice(0,open),"impl<'@life> TyCtxt<'@life>");
  need(h,"expected a context implementation");
  const input=lookupContext(get(),groups.flat()),life=typeName(h.life);
  const preamble=notes(impl.at);
  const methods=new Map<string,Query>(),lines=[
    `export class TyCtxt<${life}> {`,`    constructor(readonly self: Context<${life}>) {}`,
  ];
  for(const d of members(row,open)){
    const m=parse({d},true);
    need(!methods.has(m.name)&&!["self","constructor"].includes(m.name),"duplicate query");
    methods.set(m.name,m);
  }
  let pos=impl.at+open+1;
  for(const m of methods.values()){
    pos+=m.decl.row.length;
    lines.push("",...notes(pos).map(indent),`    public ${header(m)} {`,
      indent(indent(render(m,methods,input).join("\n"))),"    }");
  }
  lines.push("}");
  for(const f of functions)lines.push("",...notes(f.at+f.d.row.length),...policy(parse(f,false),input));
  return {input,preamble,body:[...lines,...notes(Infinity),""].join("\n")};
}

export function lookupMethods(tokens:Row,get:(()=>RecordIndex)|undefined,compat:string){
  const plan=lookupPlan(tokens,get);
  if(!plan)return;
  const input=plan.input.publish();
  return [...plan.preamble,
    `import { LangItem, DefId } from "${input.language}";`,
    `import { Span, Context } from "${input.contract}";`,
    `import { PanicStrategy } from "${input.spec}";`,
    `import * as ty from "${input.closure}";`,
    `import { Asyncness } from "${input.asyncness}";`,
    `import { Option, None, Some, matches } from "${compat}";`,"",plan.body].join("\n");
}
