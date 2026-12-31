import {BodyExpressions} from "./body-expressions";
import type {MatchArm} from "./body-match";
import {StandardExpressions} from "./body-standard-expressions";
import type {Expr,Path} from "./body-syntax";
import {bool,borrowed,compatible,ident,plain,str,term,unit,value,type Signature,type Term,type Value,type Variables} from "./body-values";
import {atSink,DiagnosticBindings,sink} from "./diagnostic-body-types";
import {checkedCode} from "./diagnostic-derive";
import {featureSymbol} from "./feature-issues";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {identifierName} from "./rust-tokens";
import {need} from "./traversal-model";

const q=JSON.stringify;
const simple=(p:Path)=>!p.qualifier&&p.args.every(g=>!g.length);
const local=(name:string):Path=>({segments:[name],args:[[]]});
const text=borrowed(str,"shared");
const option=(t:Term)=>term("Option",t);
const symbolLiteral=(x:Expr)=>x.kind==="path"&&simple(x.path)&&
  x.path.segments.length===2&&x.path.segments[0]==="sym";

export class DiagnosticExpressions extends StandardExpressions{
  private active?:Extract<Expr,{kind:"call"}>;
  private readonly moved=new Set<Value>();
  constructor(override readonly space:DiagnosticBindings,vars:Variables,result:Term){super(space,vars,result);}
  protected override create(result:Term):BodyExpressions{
    const branch=new DiagnosticExpressions(this.space,this.vars,result);
    for(const value of this.moved)branch.moved.add(value);
    return branch;
  }
  protected override variantClasses(t:Term){
    const item=this.space.itemsByName.get(t.name);
    if(item&&t.def===item)return new Map(item.cases.map(v=>[q(v.name),item.name+"."+v.name]));
  }
  protected override install(arm:MatchArm<Term>){
    // A guarded Option temporary is already a stable immutable binding.
    // Reuse it only if neither a conversion nor a by-reference pattern
    // would be lost. User-defined places still require a fresh binding.
    if(arm.declarations.length===1&&arm.bindings.size===1){
      for(const [name,b] of arm.bindings){
        if(!b.mutable&&!b.node.byRef&&!b.node.pinned&&!b.node.sub&&/^\$\d+$/.test(b.source)&&
            arm.condition===b.source+" !== null"&&arm.declarations[0]==="const "+b.ts+" = "+b.source+";"){
          this.bind(name,value(b.type,b.source));
          return [];
        }
      }
    }
    return super.install(arm);
  }
  private site(){
    const fn=this.space.owners.get(this.vars);
    need(fn&&this.active,"unbound tracked call");
    return this.space.tracked.has(fn)?"$at":this.space.locations.site(fn,this.active);
  }
  protected override witnesses(sig:Signature,concrete:Variables){
    const emitted=super.witnesses(sig,concrete);
    if(this.space.tracked.has(sig.fn))emitted.push(this.site());
    return emitted;
  }
  protected override path(p:Path,want?:Term):Value{
    const {space}=this,s=space.ctx.scope,[id,member]=p.segments;
    const binding=p.segments.length===1?this.locals.get(identifierName(id)):undefined;
    need(!binding||!this.moved.has(binding),"use of moved diagnostic input "+id);
    if(simple(p)&&!this.shadowed(p)&&!this.items?.constants.has(id)&&!space.local.has(id)){
      if(p.segments.length===1){
        if(/^E\d{4}$/.test(id)){
          checkedCode(space.model,id);
          space.codes.add(id);
          space.sessionImports.add(id);
          return value(term("ErrCode"),id);
        }
        const item=s.find([id]);
        if(item?.kind==="static"&&item.owner.id==="rustc_lint_defs::builtin"&&item.name===id){
          space.lints.add(id);
          space.sessionImports.add(id);
          return value(borrowed(term("Lint"),"shared"),id);
        }
      }
      if(p.segments.length===2){
        if(id==="StashKey"){
          space.keys.add(member);
          space.sessionImports.add(id);
          return value(term(id),id+"."+ident(member));
        }
        if(id==="GateIssue"&&member==="Language"){
          space.sessionImports.add(id);
          return value(space.role(id),"GateIssue.Language");
        }
        if(id==="u128"&&member==="MAX"&&s.primitive(id))
          return value(term(id),space.helper(id)+".MAX");
      }
    }
    return super.path(p,want);
  }
  private symbolName(x:Expr,out:Row):string{
    if(!symbolLiteral(x)||x.kind!=="path")
      return this.expr(x,out,this.space.role("Symbol")).ts+".as_str()";
    const [ns,name]=x.path.segments;
    need(!this.shadowed(x.path)&&!this.space.local.has(ns),"shadowed symbol");
    featureSymbol(this.space.ctx.scope,name);
    this.space.featureNames.add(name);
    this.space.sessionImports.add(ns);
    return ns+"."+ident(name);
  }
  private payload(x:Extract<Expr,{kind:"struct"}>,t:Term,out:Row){
    const item=t.def;
    need(item?.kind==="struct"&&item.form==="struct"&&!item.params.length&&
      !x.base&&!x.defaults&&!this.shadowed(x.path)&&item.fields.length===x.fields.length,"incomplete diagnostic payload");
    const fields=new Set(item.fields.map(f=>f.name)),classType=this.space.classes.has(t.name);
    const args=x.fields.map(({attrs,name,value:v},i)=>{
      need(!attrs.length&&fields.delete(name)&&(!classType||item.fields[i].name===name),"invalid diagnostic field "+name);
      const field=this.space.field(t,name).type;
      const found=v?this.expr(v,out,field):this.path(local(name),field);
      compatible(found.type,field);
      need(!found.handle&&!found.lease&&!found.write,"invalid diagnostic field borrow");
      if(classType)return found.ts;
      const key=ident(name);
      return found.ts===key?key:key+": "+found.ts;
    });
    return value(t,classType?"new "+ident(t.name)+"("+args.join(", ")+")":"{ "+args.join(", ")+" }");
  }
  protected override evaluate(x:Expr,out:Row,want?:Term):Value{
    const {space}=this;
    if(x.kind==="binary"&&(x.op==="=="||x.op==="!=")&&(symbolLiteral(x.lhs)||symbolLiteral(x.rhs)))
      return value(bool,this.symbolName(x.lhs,out)+" "+x.op+"= "+this.symbolName(x.rhs,out));
    if(x.kind==="struct"&&simple(x.path)&&x.path.segments.length===1){
      const id=x.path.segments[0],name=id==="Self"?this.vars.get("Self")?.name:id;
      if(name&&(space.model.records.has(name)||space.manual.has(name))){
        const def=space.local.get(name);
        need(def&&def.kind==="struct","unresolved diagnostic payload");
        return this.payload(x,{...term(name),def},out);
      }
    }
    if(x.kind!=="call")return super.evaluate(x,out,want);
    const prior=this.active;
    this.active=x;
    try{return super.evaluate(x,out,want);}
    finally{this.active=prior;}
  }
  protected override macro(x:Extract<Expr,{kind:"macro"}>,out:Row,want?:Term):Value{
    const name=x.path.segments.join("::"),s=this.space.ctx.scope;
    if(simple(x.path)&&x.input.length===1&&(name==="option_env"||name==="format")){
      const spec=stringToken(x.input[0]);
      need(s.prelude(name)&&!s.macro(x.path.segments)&&spec!==undefined,"unverified standard macro");
      if(name==="option_env"){
        need(/^[A-Za-z_][A-Za-z0-9_]*$/.test(spec),"unsupported environment key");
        this.space.env.add(spec);
        this.space.sessionImports.add("$"+spec);
        return value(option(text),"$"+spec);
      }
      const m=/^\{([a-zA-Z_][a-zA-Z0-9_]*)(?::#([box]))?\}$/.exec(spec);
      if(m){
        const input=this.path(local(m[1]));
        need(/^u(8|16|32|64|128)$/.test(input.type.name)&&!input.type.def&&!input.type.binding,"unknown integer format");
        const base=m[2]==="b"?2:m[2]==="o"?8:m[2]==="x"?16:10;
        const prefix=m[2]?q("0"+m[2])+" + ":"";
        return value(term("String"),prefix+input.ts+".toString("+base+")");
      }
    }
    return super.macro(x,out,want);
  }
  protected override call(p:Path,args:Expr[],out:Row,want?:Term):Value{
    const {space}=this,key=p.segments.join("::");
    if(!simple(p)||this.shadowed(p))return super.call(p,args,out,want);
    if(p.segments.length===2){
      const [owner,name]=p.segments;
      const assoc=space.methodsOn.get(owner==="Self"?this.vars.get("Self")?.name??"":owner)?.get(name);
      if(assoc){
        need(!assoc.fn.receiver,"invalid static call");
        const code=this.arguments(assoc,args,out,want);
        return value(code.result,ident(owner)+"."+name+code.args);
      }
    }
    if(key==="Diag::new"){
      need(args.length===3,"Diag::new arity");
      const values=args.map((arg,i)=>this.expr(arg,out,space.role(["DiagCtxtHandle","Level","DiagMessage"][i])).ts);
      space.apiImports.add("Diag");
      space.calls.add(key);
      return value(space.role("Diag"),"Diag.new("+[...values,this.site()].join(", ")+")");
    }
    if(key==="find_feature_issue"&&!this.items?.functions.has(key)&&!space.functions.has(key)){
      need(args.length===2,"issue lookup arity");
      const values=args.map((arg,i)=>this.expr(arg,out,space.role(i?"GateIssue":"Symbol")).ts);
      values[0]+=".as_str()";
      space.sessionImports.add(key);
      return value(option(term("NonZero",term("u32"))),key+"("+values.join(", ")+")");
    }
    return super.call(p,args,out,want);
  }
  private attach(receiver:Value,payload:Value){
    const name=payload.type.name,{space}=this,derived=space.model.records.get(name);
    need(!payload.type.borrow&&!payload.lease&&!payload.handle&&
      (derived?.derive==="Diagnostic"||space.manual.has(name)),"invalid diagnostic creation "+name);
    const caller=this.site();
    space.callbacks.add(name);
    return value(atSink(space.role("Diag"),"EmittingDiag"),
      "create_err."+name+"("+[receiver.ts,payload.ts,caller].join(", ")+")");
  }
  protected override method(input:Value,name:string,args:Expr[],typeArgs:Row[],out:Row,want?:Term):Value{
    const {space}=this,t=input.type,r=input.ts;
    const key=t.name+"."+name;
    const check=(n:number,borrow?:"mut"|"owned")=>{
      need(!typeArgs.length&&args.length===n&&!input.lease&&!input.handle&&!input.write,"unsupported arguments for "+key);
      if(borrow==="mut")need(t.borrow==="mut"||!t.borrow&&input.mutable,"mutable receiver required for "+key);
      if(borrow==="owned"){
        need(!t.borrow,"owned receiver required for "+key);
        const receiver=this.active?.callee;
        if(receiver?.kind==="field"&&receiver.base.kind==="path"){
          const path=receiver.base.path;
          const source=path.segments.length===1?this.locals.get(identifierName(path.segments[0])):undefined;
          if(source){
            need(!this.inside.loop&&!this.moved.has(source),"reused consuming receiver "+key);
            this.moved.add(source);
          }
        }
      }
      space.calls.add(key);
    };
    const call=(result:Term,types:Term[],track=false,borrow?:"mut"|"owned")=>{
      check(types.length,borrow);
      const values=args.map((a,i)=>this.expr(a,out,types[i]).ts);
      if(track)values.push(this.site());
      return value(result,r+"."+name+"("+values.join(", ")+")");
    };
    if(t.name==="Into"&&name==="into")return call(t.args[0],[],false,"owned");
    if(t.name==="Symbol"&&name==="as_str")return call(text,[]);
    if(t.name==="MultiSpan"&&name==="primary_span"){
      check(0);
      return value(option(term("Site")),"("+r+".primary_spans.at(0) ?? null)");
    }
    if((t.name==="Session"||t.name==="ParseSess")&&name==="dcx")return call(term(t.name+"Context"),[]);
    if(t.name==="SessionContext"||t.name==="ParseSessContext"){
      space.check("DiagCtxtHandle");
      if(name==="create_err"){
        check(1);
        const setup:Row=[],payload=this.expr(args[0],setup);
        need(!setup.length,"nonlocal diagnostic argument");
        return this.attach(input,payload);
      }
      if(t.name==="SessionContext"){
        if(name==="steal_non_err")return call(option(space.role("Diag")),[term("Site"),term("StashKey")]);
        if(name==="struct_span_warn")return call(atSink(space.role("Diag"),"StashedDiag"),[space.role("Span"),text],true);
      }
    }
    if(t.name==="Diag"){
      if(name==="emit_err"){
        need(sink(t)==="EmittingDiag","missing emission sink");
        return call(space.role("ErrorGuaranteed"),[],true,"owned");
      }
      if(name==="cancel")return call(unit,[],false,"owned");
      if(name==="with_span"||name==="with_code")
        return call(t,[name==="with_span"?space.role("MultiSpan"):term("ErrCode")],false,"owned");
      if(name==="note"||name==="warn"){
        check(1,"mut");
        const arg=this.expr(args[0],out);
        need(["String","str","DiagMessage"].includes(arg.type.name)&&!arg.type.def&&!arg.type.binding,"diagnostic message");
        if(name==="note")return value(borrowed(plain(t),"mut"),r+".note("+arg.ts+")");
        space.apiImports.add("Sublevel");
        space.apiImports.add("MultiSpan");
        need(/^[A-Za-z_$]\w*$/.test(r),"warning receiver needs a stable binding");
        return value(borrowed(plain(t),"mut"),"("+r+".sub(Sublevel.Warning, "+arg.ts+", MultiSpan.new()), "+r+")");
      }
      if(name==="is_lint"){
        need(sink(t)==="StashedDiag"&&args.length===3&&args[2].kind==="path"&&args[2].path.segments.join("::")==="None",
          "unsupported lint metadata");
        return call(borrowed(plain(t),"mut"),[term("String"),bool,option(term("RustcVersion"))],false,"mut");
      }
      if(name==="stash"){
        need(sink(t)==="StashedDiag","missing stash sink");
        return call(option(space.role("ErrorGuaranteed")),[space.role("Span"),term("StashKey")],false,"owned");
      }
      if(name==="subdiagnostic"){
        check(1,"mut");
        const arg=this.expr(args[0],out),id=arg.type.name;
        need(/^[A-Za-z_]\w*$/.test(r)&&!arg.type.borrow&&space.model.records.get(id)?.derive==="Subdiagnostic",
          "invalid subdiagnostic");
        space.callbacks.add(id);
        return value(borrowed(plain(t),"mut"),"subdiagnostic."+id+"("+r+", "+arg.ts+")");
      }
    }
    if(t.name==="UnstableFeatures"&&name==="is_nightly_build")return call(bool,[]);
    if(t.name==="Lint"&&name==="name_lower"){
      check(0);
      return value(term("String"),r+".name.toLowerCase()");
    }
    if(t.name==="FutureIncompatibilityReason"&&name==="reference"){
      check(0);
      return value(term("String"),space.reference(r));
    }
    return super.method(input,name,args,typeArgs,out,want);
  }
}
