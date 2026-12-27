import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import {binding} from "./host-project";
import {ProjectValues,value,as} from "./host-project-values";
const braces=(lines:string)=>"{\n"+indent(lines)+"\n}";

function statements(x:Expr){
  ensure(x.kind==="block"&&!x.modifier&&!x.label,"expected a block");
  return x.statements;
}

export class ProjectBody extends ProjectValues{
  private loops=0;
  private pending=new Map<number,Row>();
  render(){
    const op=this.op!;
    for(const [at,notes] of this.p.comments)if(at>=op.offset&&at<=op.offset+op.body.length)
      this.pending.set(at-op.offset,notes);
    if(op.receiver)this.locals.set("self",value(op.owner!,"this",op.receiver==="&mutself"));
    for(const a of op.params){
      this.fresh(a.name);
      this.locals.set(a.name,{...value(a.type,a.name,a.mutable),borrow:a.borrow});
    }
    const body=this.block(new BodyReader(op.body).read(),op.result);
    return [body,...[...this.pending.values()].flat()].join("\n");
  }
  private fresh(key:string){
    ensure(!this.locals.has(key)&&!this.p.ops.has(key)&&!this.p.statics.has(key)&&!this.p.classes.has(key),"shadowed project local "+key);
    this.p.host.binding(binding(key));
    return key;
  }
  private io(x:Extract<Expr,{kind:"match"}>,key?:string){
    const input=this.expr(x.value),[ok,missing,error]=x.arms,p=this.p;
    ensure((key?input.type==="EntriesResult":input.type==="IoResult")&&x.arms.length===3&&
      x.arms.every(a=>!a.attrs.length)&&!ok.guard&&missing.guard&&!error.guard&&p.ctx.scope.prelude("Ok")&&
      p.ctx.scope.prelude("Err")&&p.known.get("io")==="io","unsupported filesystem result");
    const name=this.fresh(error.pattern[2]),guard=this.op!.body.slice(missing.guard.at,missing.guard.end);
    ensure(error.pattern.join("")==="Err("+name+")"&&missing.pattern.join("")===error.pattern.join("")&&
      guard.join("")===name+".kind()==io::ErrorKind::NotFound","expected a NotFound guard");
    this.locals.set(name,value("Error",name));
    const otherwise=error.body.kind==="block"?this.block(statements(error.body),"never"):as(this.expr(error.body),"never")+";";
    this.locals.delete(name);
    const condition=this.p.host.use("not_found")+"("+name+")";
    if(key){
      const found=ok.pattern[2],skip=statements(missing.body);
      ensure(ok.pattern.join("")==="Ok("+found+")"&&ok.body.kind==="path"&&ok.body.path.segments.join("")===found&&
        !ok.body.path.qualifier&&!ok.body.path.args.some(r=>r.length)&&skip.length===1&&skip[0].kind==="expr"&&
        !skip[0].attrs.length&&skip[0].value.kind==="jump"&&skip[0].value.op==="return"&&!skip[0].value.value&&!skip[0].value.label&&
        this.op?.result==="void","expected early return");
      this.locals.set(key,{...input,type:"Entries",code:key});
      return "let "+key+";\ntry { "+key+" = "+input.code+"; } catch ("+name+") "+
        braces("if ("+condition+") return;\n"+otherwise);
    }
    ensure(ok.pattern.join("")==="Ok(())"&&!statements(ok.body).length&&!statements(missing.body).length,"expected ignored success and missing cases");
    return "try { "+input.code+"; } catch ("+name+") { if (!"+condition+") "+otherwise+" }";
  }
  private choice(x:Extract<Expr,{kind:"match"}>){
    ensure(x.arms.length,"missing string match arms");
    const input=as(this.expr(x.value),"str"),seen=new Set<string>(),lines:Row=[];
    for(const [i,arm] of x.arms.entries()){
      const label=arm.pattern[0],fallback=label==="_",literal=stringToken(label);
      ensure(!arm.attrs.length&&!arm.guard&&arm.pattern.length===1&&fallback===(i===x.arms.length-1)&&
        (fallback||literal!==undefined&&!seen.has(literal)),"invalid string match");
      if(literal!==undefined)seen.add(literal);
      lines.push((fallback?"default":"case "+JSON.stringify(literal))+": "+braces(this.block(statements(arm.body))+"\nbreak;"));
    }
    return "switch ("+input+") "+braces(lines.join("\n"));
  }
  private loop(x:Extract<Expr,{kind:"loop"}>){
    ensure(!x.label&&x.op==="for"&&x.input&&x.pattern?.length===1,"invalid directory loop");
    const v=this.expr(x.input),key=this.fresh(x.pattern[0]);
    ensure(v.type==="Entries"&&v.base&&/^[\w$]+$/.test(v.base),"expected directory binding");
    this.loops++;
    this.locals.set(key,{...value("EntryResult",key),base:v.base});
    const body=this.block(statements(x.body));
    this.locals.delete(key);
    this.loops--;
    const entry="let "+key+" = new "+this.p.host.use("DirEntry")+"("+v.base+", $name);";
    return "for (const $name of Array.from("+v.code+", String)) "+braces(entry+"\n"+body);
  }
  private branch(x:Extract<Expr,{kind:"if"}>,expected:string){
    const v=this.expr(x.test),yes=braces(this.block(statements(x.yes),expected));
    if(v.type==="IoFailed"){
      ensure(!x.no&&expected==="void","expected error-only branch");
      return "try { "+v.code+"; } catch "+yes;
    }
    ensure(x.no||expected==="void","missing else");
    return "if ("+as(v,"bool")+") "+yes+(x.no?" else "+braces(this.block(statements(x.no),expected)):"");
  }
  private block(ss:Statement[],expected="void"):string{
    const old=this.locals;
    this.locals=new Map(old);
    const lines:Row=[],guards:Row=[];
    ensure(expected==="void"||ss.length,"missing return value");
    for(const [i,s] of ss.entries()){
      ensure(!s.attrs.length&&s.kind!=="item","unsupported project statement");
      for(const [at,notes] of this.pending)if(at<=s.at){lines.push(...notes);this.pending.delete(at);}
      const tail=i+1===ss.length&&expected!=="void";
      if(tail)ensure(s.kind==="expr"&&!s.semi,"missing return expression");
      if(s.kind==="let"){
        const mut=s.pattern[0]==="mut",key=s.pattern[Number(mut)];
        ensure(!s.annotation&&!s.otherwise&&s.value&&s.pattern.length===1+Number(mut),"invalid binding");
        if(s.value.kind==="match"){
          lines.push(this.io(s.value,this.fresh(key)));continue;
        }
        const v=this.expr(s.value);
        if(key==="_"){
          ensure(v.type==="IoResult","expected discarded IO result");
          lines.push("try { "+v.code+"; } catch {}");continue;
        }
        if(this.locals.has(key)){
          const prior=this.local(key);
          ensure(!mut&&prior.code===v.code&&(prior.type==="AsRef<Path>"&&v.type==="Path"||
            prior.type==="EntryResult"&&v.type==="Entry"),"unsupported shadowing");
          this.locals.set(key,v);continue;
        }
        this.fresh(key);
        ensure(!["void","never","IoResult","Child","Wait","Spawn"].includes(v.type),"unexpected binding type");
        this.locals.set(key,{...v,code:key,mutable:mut});
        lines.push("let "+key+" = "+v.code+";");
        if(this.p.classes.get(v.type)?.drop){
          ensure(s.value.kind==="call"&&!mut,"expected a fresh guard");
          guards.push(key);
          lines.push("try {");
        }
        continue;
      }
      const x=s.value;
      if(x.kind==="loop"){ensure(!tail,"loop returning a value");lines.push(this.loop(x));}
      else if(x.kind==="match"){
        ensure(!tail,"expected statement match");
        lines.push(x.arms.some(a=>a.guard)?this.io(x):this.choice(x));
      }else if(x.kind==="if")lines.push(this.branch(x,tail?expected:"void"));
      else if(x.kind==="jump"&&x.op==="continue"&&!x.value&&!x.label&&this.loops&&!tail)lines.push("continue;");
      else{
        const v=this.expr(x);
        ensure(tail||["Command","void","never"].includes(v.type),"unused "+v.type);
        lines.push((tail&&expected!=="never"?"return ":"")+(tail?as(v,expected):v.code)+(v.code.endsWith("}")?"":";"));
      }
      for(const [at,notes] of this.pending)if(at<s.end){lines.push(...notes);this.pending.delete(at);}
    }
    this.locals=old;
    for(const key of guards.reverse()){
      const i=lines.lastIndexOf("try {"),inner=lines.splice(i+1);
      lines[i]="try "+braces(inner.join("\n"))+" finally { "+key+".drop(); }";
    }
    return lines.join("\n");
  }
}
