// Test clients of integer interval collections. Resolve range syntax
// before dropping suffixes, and preserve the distinction between open,
// half-open and inclusive bounds, even when the end is zero.
import {implementationItems} from "./associated-impl-syntax";
import {distinct} from "./expansion-bridge";
import {parts,top} from "./fragment";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {rangeProvider} from "./range-set";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Vars=Map<string,string>;
type Expr={type:string;code:string;bounds?:Row};
const expr=(type:string,code:string):Expr=>({type,code});
function as(e:Expr,type:string){
  need(e.type===type,"expected "+type+", got "+e.type);
  return e.code;
}

export function rangeCases(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["test","assert_eq","RangeBounds","..","collect","super"].every(k=>tokens.includes(k)))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||!plan.items.every(({d})=>!d.vis&&d.attrs.length===1&&shape(d.attrs[0],"test")))return;
  const uses=plan.groups.flat();
  if(uses.length!==1||!uses[0].glob||uses[0].path.join("::")!=="super")return;
  const ctx=resolve.recordIndex(),s=ctx.scope,parent=s.parent?.();
  const candidates=plan.items.flatMap(({d})=>d.row.filter((n,i)=>d.row[i+1]==="::"&&s.find([n])?.kind==="struct"&&
    s.find([n])?.owner===parent));
  const name=candidates[0],b=name&&s.find([name]);
  if(!b||!parent||!sameBinding(s.find(["super",name]),b)||!b.owner.source().items.get(name)?.row.includes("SmallVec"))return;
  need(s.primitive("usize")&&s.primitive("u32")&&resolve.standardPrelude?.([],
    ["Vec","Option","Some","None","Clone","IntoIterator","test","assert","assert_eq"],uses)&&
    s.find(["RangeBounds"])?.external==="core::ops::range::RangeBounds"&&
    s.find(["std","fmt","Debug"])?.external==="core::fmt::Debug","range test prelude");
  const {path,api,ops:o,field}=rangeProvider(ctx,b);
  const imports=["RangeBounds","Option","range","inclusive","assert","assert_eq","Some","None"];
  const names=[name,...imports,"undefined","number"];
  const tests:Row=[],ts:Row=[];
  function read(row:Row,v:Vars):Expr{
    const bound=top(row,"..");
    if(bound<row.length){
      let closed=row[bound+1]==="=",right=bound+1+Number(closed);
      const lo=bound?as(read(row.slice(0,bound),v),"num"):"undefined";
      const hi=right<row.length?as(read(row.slice(right),v),"num"):"undefined";
      need(!closed||right<row.length,"inclusive limit");
      need(!v.has(closed?"inclusive":"range"),"shadowed range constructor");
      const code=(closed?"inclusive":"range")+"("+lo+", "+hi+")";
      return {code,type:"range",bounds:[lo,hi,closed?"<=":"<"]};
    }
    if(row[0]==="!")return expr("bool","!"+as(read(row.slice(1),v),"bool"));
    if(row[0]==="&")return read(row.slice(1),v);
    const sub=top(row,"-");
    if(sub<row.length){
      const a=as(read(row.slice(0,sub),v),"num"),b=as(read(row.slice(sub+1),v),"num");
      need(Number.isSafeInteger(Number(a))&&Number.isSafeInteger(Number(b))&&Number(a)>=Number(b),"unsigned subtraction");
      return expr("num",a+" - "+b);
    }
    const c=new MethodSyntax(row),id=c.take();
    if(/^(?:0|[1-9]\d*)(?:usize|u32)?$/.test(id)){
      const value=id.replace(/(?:usize|u32)$/,"");
      need(Number(value)<0xffff_ffff,"index literal");c.done();return expr("num",value);
    }
    if(id==="["){
      const a=new MethodSyntax(row),values=parts(a.group("[")).map(p=>read(p,v));a.done();
      const type=values[0]?.type??"num";
      need(type==="num"||type==="interval","range list");
      return expr(type+"[]","["+values.map(e=>as(e,type)).join(", ")+"]");
    }
    if(id==="("){
      const a=new MethodSyntax(row),inner=read(a.group("("),v);a.need(".","into","(",")");a.done();
      need(inner.bounds?.[2]==="<=","inclusive conversion");return expr("interval",inner.code+".into()");
    }
    if(id===name){
      c.need("::");
      let ty="";
      if(c.accept("<")){ty=c.take();need(ty==="usize"||ty==="u32","index scalar");c.need(">","::");}
      c.need(o.make);const size=as(read(c.group("("),v),"num");c.done();
      return expr("set",id+"."+o.make+(ty?"<number>":"")+"("+size+")");
    }
    if(id==="None"){c.done();return expr("opt","None");}
    if(id==="Some"){const x=as(read(c.group("("),v),"num");c.done();return expr("opt","Some("+x+")");}
    const kind=v.get(id);need(kind,"unknown test name "+id);
    if(kind.startsWith("fn:")){
      const [,ret,...params]=kind.split(":"),args=parts(c.group("("));c.done();
      need(params.length===args.length,"range call arity");
      return expr(ret,id+"("+args.map((r,i)=>as(read(r,v),params[i])).join(", ")+")");
    }
    if(!c.peek())return expr(kind,id);
    c.need(".");const op=c.take(),receiver=id+"."+op;
    if(kind==="set"&&op===field){c.done();return expr("map",receiver);}
    const args=c.group("(");
    if(kind==="set"&&(op===o.iter||op===o.intervals)){
      need(!args.length,"range iterator");
      if(c.peek())c.need(".","collect","::","<","Vec","<","_",">",">","(",")");
      c.done();return expr(op===o.iter?"num[]":"interval[]",receiver+"().collect()");
    }
    c.done();
    if(kind==="range"&&op==="clone"&&!args.length)return expr("range",receiver+"()");
    if(kind==="range"&&op==="contains"||kind==="set"&&(op===o.add||op===o.has))
      return expr("bool",receiver+"("+as(read(args,v),"num")+")");
    need(kind==="set"&&(op===o.push_range||op===o.last_in),"range operation "+op);
    return expr(op===o.push_range?"bool":"opt",receiver+"("+as(read(args,v),"range")+")");
  }

  function block(row:Row,env:Vars,ret="unit"):string{
    const c=new MethodSyntax(row),out:Row=[],v=new Map(env),bindings=new Set<string>();
    function until(k:string){
      const a=c.rest(),stop=top(a,k);need(stop<a.length,"range block delimiter "+k);
      for(let i=0;i<stop;i++)c.take();return a.slice(0,stop);
    }
    function local(id:string,type:string){
      distinct([id,...names]);need(!bindings.has(id),"duplicate range binding");
      v.set(id,type);bindings.add(id);
    }
    while(c.peek()){
      if(c.accept("let","mut")){
        const id=typeName(c.take());c.need("=");
        const value=read(until(";"),v);c.need(";");
        need(["opt","set"].includes(value.type),"range variable");
        let decl="";
        if(bindings.has(id))need(value.type==="set"&&v.get(id)==="set","type-changing shadow");
        else{local(id,value.type);decl="let ";}
        out.push(decl+id+(value.type==="opt"?": Option<number>":"")+" = "+value.code+";");
      }else if(c.accept("for")){
        const id=typeName(c.take());c.need("in");const e=read(until("{"),v);
        const nested=new Map(v);distinct([id,...names]);nested.set(id,"num");
        need(e.type==="num[]"||e.type==="range","range for");
        let head="let "+id+" of "+e.code+(e.type==="range"?".values()":"");
        if(e.bounds){
          const [lo,hi,op]=e.bounds;
          need(lo!=="undefined"&&hi!=="undefined"&&lo!==id&&hi!==id,"finite iteration");
          head="let "+id+" = "+lo+"; "+id+" "+op+" "+hi+"; "+id+"++";
        }
        out.push("for ("+head+") {\n"+indent(block(c.group("{"),nested))+"\n}");
      }else if(c.accept("if")){
        const cond=as(read(until("{"),v),"bool");
        out.push("if ("+cond+") {\n"+indent(block(c.group("{"),v))+"\n}");
      }else if(c.peek()==="assert_eq"||c.peek()==="assert"){
        const op=c.take();c.need("!");const values=parts(c.group("("));c.need(";");
        const first=read(values.shift()??[],v),args=[first.code];
        if(op==="assert")as(first,"bool");
        else{
          need(["num","num[]","interval[]","opt","bool"].includes(first.type),"range assertion comparison");
          args.push(as(read(values.shift()??[],v),first.type));
        }
        if(values.length){
          const fmt=values.shift()!;
          need(fmt.length===1&&/^"[^"\\]*"$/.test(fmt[0])&&
            (fmt[0].match(/\{(?::\?)?\}/g)??[]).length===values.length,"range assertion string");
          args.push(fmt[0],...values.map(r=>read(r,v).code));
        }
        out.push(op+"("+args.join(", ")+");");
      }else if(c.peek()==="fn"||c.peek()==="#"){
        c.accept("#","[","track_caller","]");c.need("fn");
        const id=typeName(c.take()),head=until("{");
        const subset=new Map([...v].filter(([,kind])=>kind.startsWith("fn:")));
        const check=shape(head,`<@R>(@r:@R) where @R:RangeBounds<usize>+Clone+IntoIterator<Item=usize>+std::fmt::Debug,`);
        let args:string,output="unit",sig="";
        if(check){
          distinct([check.r,...names.filter(n=>n!=="range")]);subset.set(check.r,"range");
          args=check.r+": RangeBounds";
          local(id,"fn:unit:range");
        }else{
          const base="(@s:&"+name+"<usize>,@r:impl RangeBounds<usize>";
          const scan=shape(head,base+")->Option<usize>");
          const params=scan??shape(head,base+"+Clone+std::fmt::Debug)");
          need(params,"range helper signature");
          distinct([params.s,params.r,...names]);subset.set(params.s,"set");subset.set(params.r,"range");
          args=params.s+": "+name+"<number>, "+params.r+": RangeBounds";
          if(scan){output="opt";sig=": Option<number>";}
          local(id,"fn:"+output+":set:range");
        }
        out.push("function "+id+"("+args+")"+sig+" {\n"+indent(block(c.group("{"),subset,output))+"\n}");
      }else if(c.rest().length===1&&ret!=="unit"){
        out.push("return "+as(read(c.rest(),v),ret));c.take();ret="unit";
      }else{
        const stmt=until(";");c.need(";");
        if(stmt[1]==="="){
          need(v.get(stmt[0])==="opt","mutable option");
          out.push(stmt[0]+" = "+as(read(stmt.slice(2),v),"opt")+";");
        }else out.push(read(stmt,v).code+";");
      }
    }
    need(ret==="unit","range helper result");
    return out.join("\n");
  }
  for(const {d,at} of plan.items){
    const c=new MethodSyntax(d.row.slice(d.start));c.need("fn");
    const id=typeName(c.take());c.need("(",")");
    tests.push(id);
    ts.push(...plan.notes(at+d.row.length),"export function "+id+"() {",indent(block(c.group("{"),new Map())),"}","");
    c.done();
  }
  distinct([...tests,...names]);
  return ['import { '+name+' } from '+JSON.stringify(path), 'import { '+imports.join(", ")+' } from '+JSON.stringify(api),"",...ts,
    ...plan.notes(Infinity),"if (import.meta.main) {",...tests.map(t=>"    "+t+"();"),"}",""].join("\n");
}
