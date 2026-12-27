// Structural Debug methods are trait implementations, separate from the
// records they format. Preserve write!, each capture, and the calls to
// other implementations on nested values.
import {FormatInputs,stdFormat,type DebugInput,type Payload} from "./body-format-inputs";
import {ensure} from "./body-inputs";
import type {bodyItems,Item} from "./body-module";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {sameBinding} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {members,method,region,types} from "./receiver-types";
import {groupEnd} from "./rust";
import {decodeRustString} from "./unescape";

function expression(list:Statement[]){
  const [s,extra]=list;
  ensure(!extra&&s?.kind==="expr"&&!s.attrs.length&&!s.semi,"expected a single tail expression");
  return s.value;
}
function fmtImpl(d:Item,ctx:RecordIndex,ns:string,module:Row,views?:FormatInputs){
  const {row,start}=d,s=ctx.scope,g=parametersAt(row,start+1);
  ensure(!d.vis&&row[start]==="impl"&&row.slice(g.end,g.end+4).join("")==="fmt::Debugfor","expected a Debug impl");
  const p=pathAt(row,g.end+4),args=parametersAt(row,p.end),b=s.find(p.path);
  ensure(p.path.length===2&&p.path[0]===ns&&b?.owner.local&&b.owner!==s&&b.name===p.path[1]&&
    sameBinding(s.find([...module,b.name]),b)&&row[args.end]==="{"&&groupEnd(row,args.end)===row.length,
    "unresolved Debug receiver");
  views??=new FormatInputs(b.owner,ns);
  const v=views.add(b);
  ensure(v.params.length===g.params.length&&args.params.length===g.params.length,"invalid impl arity");
  const params=g.params.map((r,i)=>{
    const a=args.params[i];
    ensure(a.length===(r[0]==="'"?2:1)&&a.join("")===r.slice(0,a.length).join("")&&
      (r[0]==="'")===v.params[i].startsWith("$"),"wrong Debug type argument");
    if(r[0]==="'"){ensure(r.length===2,"lifetime bound");return region(r);}
    ensure(r.slice(1).join("")===":fmt::Debug"&&r.length===5,"expected a Debug bound");
    return typeName(r[0])+" extends fmt.Debug";
  });
  const [part,next]=members(row,args.end);
  ensure(part&&!next&&!part.attrs.length&&!part.vis&&part.row[part.start]==="fn","expected one method");
  const f=method(part);
  ensure(f?.body&&f.name==="fmt"&&f.receiver==="shared"&&!f.predicates.length&&!f.generics.length&&
    f.params.length===1&&f.params[0].type.join("")==="&mutfmt::Formatter<'_>"&&
    f.result.join("")==="fmt::Result","invalid Debug signature");
  const out=typeName(f.params[0].name);
  ensure(!["self","fmt","match","write",ns].includes(out),"formatter shadowing");
  return {v,views,out,params,args:args.params.map(region),expr:expression(new BodyReader(f.body).read()),notes:d.notes};
}

function writer(x:Expr,views:FormatInputs,out:string,values:Map<string,Payload>){
  if(x.kind==="block"){
    ensure(!x.modifier&&!x.label,"unsupported writer block");
    x=expression(x.statements);
  }
  ensure(x.kind==="macro"&&!x.path.qualifier&&x.path.segments.join("")==="write"&&x.path.args.every(a=>!a.length),
    "expected write!");
  const [target,pattern,...args]=parts(x.input);
  ensure(target?.length===1&&target[0]===out&&pattern?.length===1&&pattern[0].startsWith('"'),"invalid format arguments");
  const text=decodeRustString(pattern[0].slice(1,-1)),bindings:Row=[];
  let next=0;
  const remainder=text.replace(/\{([\p{ID_Start}_][\p{ID_Continue}_]*)?:\?\}/gu,(_,key:string|undefined)=>{
    const path=key?[key]:args[next++];
    ensure(path&&(path.length===1||path.length===3&&path[0]==="self"&&path[1]==="."),"unsupported format argument");
    const name=path.join(""),arg=values.get(name);
    ensure(arg,"unbound format value "+name);
    if(arg.binding){
      const receiver=views.types.get(arg.binding.name);
      ensure(receiver,"missing Debug implementation");
      bindings.push("new "+receiver.className+"("+name+")");
    }else bindings.push(name);
    return "";
  });
  ensure(!/[{}]/.test(remainder)&&next===args.length,"unsupported Debug fields");
  return "write("+[out,JSON.stringify(text),...bindings].join(", ")+")";
}

function branch(s:RecordScope,v:DebugInput,views:FormatInputs,out:string,x:Expr){
  if(!v.choices.size)return writer(x,views,out,new Map([...v.fields].map(([k,t])=>["self."+k,t])));
  ensure(x.kind==="match"&&x.value.kind==="path"&&!x.value.path.qualifier&&x.value.path.segments.join("")==="self"&&
    x.value.path.args.every(a=>!a.length),"expected a match on self");
  const seen=new Set<string>(),rows:Row=[];
  for(const {pattern,body,attrs,guard} of x.arms){
    const {path,end}=pathAt(pattern),tag=typeName(path.at(-1)!),data=v.choices.get(tag);
    ensure(!attrs.length&&!guard&&data&&sameBinding(s.find(path.slice(0,-1)),v.b)&&
      pattern[end]==="("&&groupEnd(pattern,end)===pattern.length&&!seen.has(tag),"invalid Debug pattern");
    seen.add(tag);
    const vars=new Map<string,Payload>(),args=parts(pattern.slice(end+1,-1));
    ensure(args.length===data.length,"incorrect variant arity");
    for(const [i,p] of args.entries()){
      const name=typeName(p[0]);
      ensure(p.length===1&&name!==out&&!vars.has(name)&&!["self","write","match"].includes(name)&&
        ![...views.types.values()].some(t=>t.className===name),"invalid tuple binding");
      vars.set(name,data[i]);
    }
    const names=[...vars.keys()];
    rows.push(tag+": "+(names.length===1?names[0]:"("+names.join(", ")+")")+" => "+writer(body,views,out,vars)+",");
  }
  ensure(seen.size===v.choices.size,"missing variant");
  return "match(self, {\n"+indent(rows.join("\n"))+"\n})";
}

export function structuralFormat(ctx:RecordIndex,m:ReturnType<typeof bodyItems>){
  const s=ctx.scope,[fmt,module,extra]=m.uses;
  ensure(!extra&&fmt&&module&&!fmt.glob&&!module.glob&&!fmt.vis&&!module.vis&&fmt.local==="fmt"&&
    /^(?:std|core)::fmt$/.test(fmt.path.join("::"))&&["Debug","Formatter","Result"].every(k=>stdFormat(s,["fmt",k],k))&&
    s.prelude("write"),"unresolved formatting imports");
  const ns=typeName(module.local);
  ensure(module.path.at(-1)===ns,"unsupported module alias");
  let inputs:FormatInputs|undefined;
  const plans=m.items.map(d=>{
    const plan=fmtImpl(d,ctx,ns,module.path,inputs);
    inputs=plan.views;
    return plan;
  });
  const views=plans[0]?.views;
  ensure(views,"missing inputs");
  views.resolve();
  const needMatch=plans.some(p=>p.v.choices.size);
  const output:Row=[];
  for(const {v,expr,out,notes,params,args} of plans){
    const code=branch(s,v,views,out,expr);
    const signature="fmt(self: this[\"Self\"], "+out+": fmt.Formatter<'_'>): fmt.Result";
    output.push("",...notes,"export class "+v.className+types(params)+" extends fmt.For<"+ns+"."+v.name+types(args)+"> {",
      indent(signature+" {\n"+indent("return "+code+";")+"\n}"),"}");
  }
  const spec=ctx.relative(views.owner,"fmt");
  ctx.provide(views.owner,"fmt",views.code());
  return [...m.header,"import { fmt, "+ns+", write"+(needMatch?", match":"")+" } from "+JSON.stringify(spec)+";",
    ...output,...m.footer,""].join("\n");
}
