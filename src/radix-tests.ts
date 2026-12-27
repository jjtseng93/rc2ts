// Translate nested test helpers and ranges from the source tree. The
// ordinary build and cfg(test) must agree about the implementation used.
import {ensure} from "./body-inputs";
import {BodyReader,type Expr,type Statement} from "./body-syntax";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {argName,bits,literal,simple} from "./radix-expr";
import {numericTrait} from "./radix-module";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,testProviderTokens,type RecordIndex} from "./record-index";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {readFileSync} from "node:fs";
import type {ResolveUse} from "./use";

type Typed={ts:string;type:string};
type Env=Map<string,string>;
class Checks{
  readonly helpers=new Map<string,string[]>();
  readonly types=new Set<string>();
  readonly classes=new Set<string>();
  constructor(readonly api:ReturnType<typeof numericTrait>,readonly cfg:ReadonlySet<string>){}
  private type(t:string){
    ensure(t==="usize"||this.api.classes.has(t),"expected unsigned value");
    this.types.add(t);return t;
  }
  private value(e:Expr,env:Env,want?:string):Typed{
    if(e.kind==="literal"){
      const t=want??"usize";
      ensure(literal(e.token)&&(t==="usize"||bits(t)&&BigInt(e.token)<1n<<BigInt(bits(t))),"unsigned literal out of range");
      return {ts:e.token+(t==="usize"?"":"n"),type:t};
    }
    if(e.kind==="path"){
      const name=simple(e),type=env.get(name);
      if(type)return {ts:name,type};
      const word=this.type(e.path.segments[0]);
      ensure(bits(word)&&name===word+"::MAX","unexpected numeric path");
      return {ts:word+".MAX",type:word};
    }
    if(e.kind==="binary"&&e.op==="*"&&want&&bits(want)){
      return {ts:this.checked(e.lhs,env,want)+" * "+this.checked(e.rhs,env,want),type:want};
    }
    if(e.kind==="cast"){
      const v=this.value(e.value,env),to=this.type(e.target.join(""));
      ensure(bits(v.type)&&bits(to)>=bits(v.type),"expected widening cast");
      return {ts:v.ts+" as "+to,type:to};
    }
    throw SyntaxError("unsupported test integer");
  }
  private checked(e:Expr,env:Env,want:string){
    const v=this.value(e,env,want);
    ensure(v.type===want,"unexpected test value");return v.ts;
  }
  private assertion(e:Extract<Expr,{kind:"macro"}>,env:Env){
    ensure(e.path.segments.join("")==="assert_eq"&&!e.path.args.some(a=>a.length)&&!e.path.qualifier,"unsupported assertion");
    const pair=parts(e.input).map(r=>{
      const a=new BodyReader(r).read(),s=a[0];
      ensure(a.length===1&&s.kind==="expr"&&!s.attrs.length&&!s.semi,"invalid assertion argument");return s.value;
    });
    const [left,right]=pair;
    ensure(pair.length===2&&left.kind==="call"&&right.kind==="call"&&right.callee.kind==="path"&&simple(left.callee)==="Ok"&&
      left.args.length===1&&right.args.length===2,"expected checked result");
    const t=this.type(right.callee.path.segments[0]);
    ensure(bits(t)&&simple(right.callee)===t+"::from_str_radix","expected integer parser");
    const [borrow,base]=right.args;
    ensure(borrow.kind==="unary"&&borrow.op==="&"&&borrow.value.kind==="call","expected borrowed buffer");
    const {callee,args}=borrow.value;
    ensure(callee.kind==="field"&&!callee.types.length&&args.length===1&&this.api.methods.get(callee.key)?.receiver,
      "unknown conversion");
    const self=this.value(callee.base,env),cls=this.api.classes.get(self.type);
    ensure(cls,"missing implementation");this.classes.add(cls);
    const arg=this.checked(args[0],env,"usize");
    // usize and u32 use the same exact JS number for a validated radix.
    let radix:string;
    if(base.kind==="cast"){
      ensure(base.target.join("")==="u32","wrong radix cast");radix=this.checked(base.value,env,"usize");
    }else{
      ensure(base.kind==="literal","missing u32 conversion");radix=this.checked(base,env,"usize");
    }
    return "assert_eq(Ok("+this.checked(left.args[0],env,t)+"), "+t+".from_str_radix(deref(new "+cls+"("+self.ts+")."+
      callee.key+"("+arg+")), "+radix+"));";
  }
  private block(stmts:Statement[],env:Env,local=false){
    const out:Row=[];
    for(const s of stmts){
      ensure(!s.attrs.length,"unexpected test statement attribute");
      if(s.kind==="item"){
        const r=s.row;
        if(r[0]==="const"){
          const name=typeName(r[1]),type=this.type(r[3]);
          ensure(!env.has(name)&&bits(type)&&r[2]===":"&&r.slice(4,9).join("")==="=ifcfg!("&&r[10]===")"&&
            r[11]==="{"&&r.slice(13,16).join("")==="}else{"&&r.slice(17).join("")==="};"&&literal(r[12])&&literal(r[16]),
            "invalid test constant");
          env.set(name,type);
          out.push("const "+name+": "+type+" = "+this.cfg.has(typeName(r[9]))+" ? "+r[12]+"n : "+r[16]+"n;");
        }else{
          const f=functionHeader(r,0);
          ensure(!local&&f&&r[f.body]==="{"&&groupEnd(r,f.body)===r.length&&!f.generics.length&&!f.predicates.length&&
            !f.result.length&&!this.helpers.has(f.name)&&!env.has(f.name),"unexpected local test helper");
          const sub=new Map<string,string>(),fields=f.params.map(row=>{
            const p=parameter(row);ensure(p&&!p.mutable&&!sub.has(p.name),"invalid helper argument");
            const name=typeName(p.name),type=this.type(argName(p.type));sub.set(name,type);
            return name+": "+type;
          });
          this.helpers.set(typeName(f.name),[...sub.values()]);
          const body=this.block(new BodyReader(r.slice(f.body+1,-1)).read(),sub,true);
          out.push("function "+f.name+"("+fields.join(", ")+") {",indent(body),"}","");
        }
      }else{
        ensure(s.kind==="expr","expected test statement");
        const e=s.value;
        if(e.kind==="loop"){
          const r=e.input,b=e.body;
          ensure(e.op==="for"&&!e.label&&e.pattern&&r?.kind==="range"&&r.op===".."&&r.start&&r.stop&&
            r.start.kind==="literal"&&(r.stop.kind==="path"||r.stop.kind==="literal")&&
            b.kind==="block"&&!b.label&&!b.modifier,"expected finite range");
          const stop=this.value(r.stop,env),i=argName(e.pattern),start=this.checked(r.start,env,stop.type);
          ensure(!env.has(i),"shadowed iteration variable");
          out.push("for (let "+i+" = "+start+"; "+i+" < "+stop.ts+"; "+i+"++) {",
            indent(this.block(b.statements,new Map(env).set(i,stop.type),true)),"}");
        }else if(e.kind==="macro")out.push(this.assertion(e,env));
        else{
          ensure(e.kind==="call"&&s.semi,"expected test invocation");
          const name=simple(e.callee),params=this.helpers.get(name);
          ensure(params&&params.length===e.args.length,"unresolved test helper");
          out.push(name+"("+e.args.map((a,i)=>this.checked(a,env,params[i])).join(", ")+");");
        }
      }
    }
    return out.join("\n");
  }
  emit(r:Row){
    this.helpers.clear();
    return this.block(new BodyReader(r).read(),new Map());
  }
}

function render(tokens:Row,ctx:RecordIndex,cfg:ReadonlySet<string>){
  const scope=ctx.scope,parent=scope.parent?.();
  ensure(parent?.local&&scope.local&&scope.prelude("Ok")&&scope.prelude("assert_eq")&&scope.prelude("cfg")&&
    scope.prelude("test"),"unresolved testing environment");
  const api=numericTrait(testProviderTokens(parent),parent);
  ensure(scope.find([api.trait])?.owner===parent,"missing trait glob");
  const ts=ctx.load(parent),strip=(t:string)=>t.split("\n").filter(l=>l.trim()&&!l.trimStart().startsWith("//")).join("\n");
  ensure(ts&&strip(ts)===strip(api.ts),"provider differs in test build");
  checkSimilarity(parent.id,readFileSync(parent.file,"utf8"),ts);
  const rows:Row=[],names:Row=[],tests=new Checks(api,cfg);
  let i=0;
  const comments=()=>{while(tokens[i]?.startsWith("//"))rows.push(tokens[i++]);};
  comments();
  ensure(tokens.slice(i,i+5).join("")==="usesuper::*;","expected parent glob");i+=5;
  const head=rows.splice(0);
  while(i<tokens.length){
    comments();if(i===tokens.length)break;
    const {attrs,end}=attributes(tokens,i),h=functionHeader(tokens,end);
    ensure(h&&!h.params.length&&!h.generics.length&&!h.predicates.length&&!h.result.length&&tokens[h.body]==="{"&&
      attrs.length===1&&attrs[0].join("")==="test"&&!names.includes(h.name),"invalid numeric test");
    names.push(typeName(h.name));i=groupEnd(tokens,h.body);
    rows.push("","function "+h.name+"() {",tests.emit(tokens.slice(h.body+1,i-1)).split("\n").map(s=>s?indent(s):"").join("\n"),"}");
  }
  ensure(names.length&&tests.classes.size,"missing numeric tests");
  const deps=[...tests.classes,"deref"],types=[...tests.types,"Ok","assert_eq"];
  ensure(names.concat(deps,types).length===new Set(names.concat(deps,types)).size,"test name collision");
  return [...head,"import { "+deps.join(", ")+" } from "+JSON.stringify(ctx.relative(parent))+";",
    'import { '+types.join(", ")+' } from "@rc2ts/radix";',...rows,"","if (import.meta.main) {",
    ...names.map(k=>"    "+k+"();"),"}",""].join("\n");
}
export function radixTests(tokens:Row,resolver:ResolveUse){
  if(!tokens.includes("from_str_radix")||!resolver.cfg||!resolver.recordIndex)return;
  try{return render(tokens,resolver.recordIndex(),resolver.cfg);}catch(e){if(!(e instanceof SyntaxError))throw e;}
}
