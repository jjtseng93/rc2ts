import {outside,parts,type Row} from "./item-syntax";
import {OrderedExpr,type Scope,value,numeric} from "./ordered-expr";
import {id,root,show,signature,substitute,ty,unify,type Ty} from "./ordered-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";

export class OrderedBody extends OrderedExpr {
  protected expressionStart=0;
  readonly labels=new Set<string>();
  readonly result=this.type(this.current.fn.result);
  readonly start=this.current.at+this.current.fn.decl.row.length-this.current.fn.body!.length-1;
  private letStmt(r:Row,env:Scope,loop:boolean){
    const mut=r[1]==="mut",i=mut?2:1,eq=outside(r,"=",i),rest=r.slice(eq+1),lhs=r.slice(i,eq);
    need(eq<r.length,"uninitialized local");
    this.expressionStart+=eq+1;
    const option=shape(lhs,"Some(@k)");
    if(option){
      const pos=outside(rest,"else");
      need(!mut&&loop&&rest.slice(pos).join("")==="else{continue}","unsupported refutable binding");
      const x=this.expr(rest.slice(0,pos),env),t=root(x.t);
      need(t.name==="Option","expected option");
      const v=this.bind(option.k,t.args[0],env);
      return "let "+v.code+" = "+x.code+";\nif ("+v.code+" === None) continue;";
    }
    need(lhs.length===1||lhs[1]===":","invalid local binding");
    const declared=lhs.length>1?this.type(lhs.slice(2)):undefined;
    const x=this.expr(rest,env,declared),v=this.bind(lhs[0],x.t,env,mut||!!x.reference&&!!x.mut);
    v.reference=x.reference;
    return "let "+v.code+(declared||x.code==="None"||root(x.t).name==="slice"?this.later(()=>": "+show(declared??x.t)):"")+" = "+x.code+";";
  }
  private statement(r:Row,env:Scope,loop:boolean){
    if(r[0]==="let")return this.letStmt(r,env,loop);
    if(r[0]==="return")return "return "+this.expr(r.slice(1),env,this.result).code+";";
    if(r[0]==="continue"){
      need(loop&&(r.length===1||r.length===3&&r[1]==="'"&&this.labels.has(r[2])),"unknown loop label");
      return r.length===1?"continue;":"continue "+r[2]+";";
    }
    const eq=outside(r,"=");
    if(eq===r.length)return this.expr(r,env).code+";";
    const op=["+","-"].includes(r[eq-1])?r[eq-1]:"",lhs=this.expr(r.slice(0,eq-Number(!!op)),env);
    need(lhs.mut&&(!op||!lhs.write),"invalid assignment");
    const x=this.expr(r.slice(eq+1),env,lhs.t);
    if(lhs.write)return lhs.write(x.code)+";";
    if(op){
      need(numeric(lhs.t)||root(lhs.t).name==="?","non-integer update");
      const checked=()=>root(lhs.t).name==="u32"?"u32":"usize";
      // A field place is evaluated once. Scalar and field updates both
      // perform their overflow check before writing to the destination.
      const place=lhs.code.lastIndexOf(".");
      if(place>=0){
        need(!lhs.code.includes("$target"),"conflicting temporary");
        const key=lhs.code.slice(place),owner=lhs.code.slice(0,place);
        if(owner.includes("("))return "{ const $target = "+owner+"; $target"+key+" = "+this.later(checked)+
          "($target"+key+" "+op+" "+x.code+"); }";
      }
      return lhs.code+" = "+this.later(checked)+"("+lhs.code+" "+op+" "+x.code+");";
    }
    return lhs.code+" = "+x.code+";";
  }
  private test(r:Row,env:Scope,whileLoop:boolean){
    const locals=new Map(env);
    if(r[0]!=="let")return {test:this.expr(r,env,ty("bool")).code,locals,prefix:""};
    const eq=outside(r,"="),left=r.slice(1,eq),right=r.slice(eq+1);
    const ref=left[2]==="&";
    const pattern=shape(left,ref?"Some(&@x)":"Some(@x)");
    need(pattern,"expected optional value");
    const k=pattern.x;
    if(whileLoop){
      const call=shape(right,"@s.@op()"),s=call&&locals.get(call.s),t=s&&root(s.t);
      need(call&&s?.mut&&t&&((call.op==="last_mut"&&t.name==="Stack"&&!ref)||
        (call.op==="last"&&t.name==="Vec"&&ref)),"unknown stack observation");
      const v=this.bind(k,t.args[0],locals,!ref);v.reference=!ref;
      return {test:"!"+s.code+".is_empty()",locals,prefix:"let "+v.code+" = "+s.code+"."+call.op+"();\n"};
    }
    const x=this.expr(right,env),t=root(x.t);
    need(!ref&&t.name==="Option"&&right.length===1,"invalid if let");
    let prefix="";
    if(k===right[0])locals.set(k,value(x.code,t.args[0]));
    else prefix="let "+this.bind(k,t.args[0],locals).code+" = "+x.code+";\n";
    return {test:x.code+" !== None",locals,prefix};
  }
  private forLoop(r:Row,env:Scope){
    const split=outside(r,"in"),pattern=r.slice(0,split),x=this.expr(r.slice(split+1),env);
    const t=root(x.t),[item]=t.args;
    need(["Iterator","stream","copied","mutable","Range","slice"].includes(t.name)&&split<r.length,"invalid for iterator");
    const locals=new Map(env);
    let lhs:string;
    if(root(item).name==="tuple"){
      const fields=root(item).args;
      const pair=shape(pattern,"(@a,@b)")||shape(pattern,"(@a,&@b)")||shape(pattern,"&[@a,@b]");
      need(pair&&fields.length===2,"unsupported tuple pattern");
      const a=this.bind(pair.a,fields[0],locals),b=this.bind(pair.b,fields[1],locals);
      b.reference=t.name!=="copied"&&pattern[0]==="("&&!pattern.includes("&");
      lhs="["+a.code+", "+b.code+"]";
    }else{
      const borrow=pattern[0]==="&";
      need(pattern.length===(borrow?2:1),"unsupported loop pattern");
      const v=this.bind(pattern.at(-1)!,item,locals,t.name==="mutable");
      v.reference=t.name==="mutable";lhs=v.code;
    }
    // A trait method returns an owned Rust iterator. Preserve dynamic
    // next() dispatch and early exit without materializing element arrays.
    if(t.name==="Iterator"){
      const cursor="$iter"+this.labels.size;
      return {locals,head:"for (let "+cursor+" = "+x.code+", "+lhs+" = "+cursor+".next(); "+lhs+
        " !== None; "+lhs+" = "+cursor+".next())"};
    }
    return {locals,head:"for (const "+lhs+" of "+x.code+")"};
  }
  private optionMatch(r:Row,env:Scope,loop:boolean){
    const open=outside(r,"{"),x=this.expr(r.slice(1,open),env),t=root(x.t);
    need(t.name==="Option"&&groupEnd(r,open)===r.length,"unknown option match");
    const [none,some,...more]=parts(r.slice(open+1,-1),true);
    need(!more.length&&none&&some&&none[0]==="None"&&none[1]==="=>"&&some[4]==="=>","unverified option arms");
    const capture=shape(some.slice(0,4),"Some(@k)"),locals=new Map(env);
    need(capture,"invalid payload");
    const k=this.bind(capture.k,t.args[0],locals);
    return ["const $value = "+x.code+";","if ($value === None) {",indent(this.statement(none.slice(2),env,loop)),"} else {",
      "    const "+k.code+" = $value;",indent(this.statement(some.slice(5),locals,loop)),"}"].join("\n");
  }
  private match(r:Row,env:Scope,base:number){
    const open=outside(r,"{"),x=this.expr(r.slice(1,open),env),t=root(x.t),rec=this.c.types.get(t.name);
    need(rec?.variants.size&&groupEnd(r,open)===r.length&&x.code.startsWith("this.self."),"unknown data enum");
    const remaining=new Map(rec.variants),lines:Row=["switch ("+x.code+".kind) {"];
    for(let pos=open+1;pos<r.length-1;){
      const start=base+pos,rhsStart=outside(r,"=>",pos)+1;
      need(rhsStart<r.length-1,"missing arm expression");
      const end=r[rhsStart]==="{"?groupEnd(r,rhsStart):Math.min(r.length-1,outside(r,",",rhsStart));
      const arm=r.slice(pos,end);
      pos=end+Number(r[end]===",");
      const sep=outside(arm,"=>"),k=arm[2],v=remaining.get(k),locals=new Map(env);
      need(v&&arm[0]===t.name&&arm[1]==="::"&&sep<arm.length,"unknown enum variant");
      remaining.delete(k);
      const branch:Row=[];
      if(v.tuple){
        const p=shape(arm.slice(3,sep),"(@k)");
        need(p,"invalid enum payload");
        const local=this.bind(p.k,this.type(v.tuple[0],substitute(rec.vars,t.args)),locals);
        branch.push("const "+local.code+" = "+x.code+".value;");
      }else need(sep===3,"invalid unit pattern");
      const rhs=arm.slice(sep+1);
      if(rhs[0]==="{"&&groupEnd(rhs,0)===rhs.length)branch.push(this.block(rhs.slice(1,-1),locals,start+sep+2,false,true));
      else branch.push("return "+this.expr(rhs,locals,this.result).code+";");
      lines.push("    case "+JSON.stringify(k)+": {",indent(indent(branch.join("\n"))),"    }");

    }
    need(!remaining.size,"non-exhaustive ordered enum");
    return [...lines,"}"].join("\n");
  }
  block(row:Row,env:Scope,base:number,loop:boolean,returns:boolean):string{
    const lines:Row=[];
    let done=false;
    for(let i=0;i<row.length;){
      lines.push(...this.c.notes(base+i+1));
      let label="";
      if(row[i]==="'"){
        need(row[i+2]===":"&&["for","while"].includes(row[i+3]),"invalid loop label");
        label=typeName(row[i+1]);
        need(!this.labels.has(label),"label shadowing");this.labels.add(label);i+=3;
      }
      const op=row[i];
      if(op==="if"||op==="for"||op==="while"){
        const open=outside(row,"{",i+1),end=groupEnd(row,open),alt=row[end]==="else";
        if(alt)need(op==="if"&&row[end+1]==="{","invalid else");
        const after=alt?groupEnd(row,end+1):end;
        const tail=returns&&after===row.length,cond=row.slice(i+1,open);
        let locals:Scope,head:string,prefix="";
        if(op==="for"){
          const branch=this.forLoop(cond,env);
          locals=branch.locals;head=branch.head;
        }else{
          const branch=this.test(cond,env,op==="while");
          locals=branch.locals;head=op+" ("+branch.test+")";prefix=branch.prefix;
        }
        need(!tail||alt,"missing result branch");
        lines.push((label?label+": ":"")+head+" {",
          indent(prefix+this.block(row.slice(open+1,end-1),locals,base+open+1,loop||op!=="if",tail)));
        if(alt)lines.push("} else {",indent(this.block(row.slice(end+2,after-1),new Map(env),base+end+2,loop,tail)));
        lines.push("}");
        if(label)this.labels.delete(label);
        done=tail;i=after;
      }else if(op==="match"){
        lines.push(returns?this.match(row.slice(i),env,base+i):this.optionMatch(row.slice(i),env,loop));done=returns;break;
      }else{
        const end=outside(row,";",i);
        if(end===row.length){
          need(returns,"unexpected trailing expression");
          lines.push("return "+this.expr(row.slice(i),env,this.result).code+";");done=true;break;
        }
        this.expressionStart=base+i;
        lines.push(this.statement(row.slice(i,end),env,loop));
        done=op==="return"&&end+1===row.length;i=end+1;
      }
    }
    need(!returns||done,"missing function result");
    return lines.join("\n");
  }
  render(exported=false){
    const {fn,owner,vars}=this.current,env:Scope=new Map();
    if(owner)env.set("self",value("this.self",ty(owner.name,...vars.values())));
    const args=fn.params.map(p=>{
      const t=this.type(p.type),x=this.bind(p.name,t,env,p.mutable||p.type[0]==="&"&&p.type[1]==="mut");
      x.reference=p.type[0]==="&";
      return x.code+": "+show(t);
    });
    const head=((fn.decl.vis||exported)&&!owner?"export ":"")+(owner?"":"function ")+id(fn.name)+(owner?"":signature(vars,this.c))+
      "("+args.join(", ")+")"+(fn.result.length?": "+show(this.result):"");
    const notes=this.c.notes(this.start);
    const code=this.block(fn.body!,env,this.start,false,!!fn.result.length);
    return this.finish([...notes,head+" {",indent(code),"}"].join("\n"));
  }
}
